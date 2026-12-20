#!/usr/bin/env node
/**
 * 场景内容导入：sub_scenes + qa_pairs（逐句 vocabulary / alternatives / follow_ups）+ practice_questions
 *
 * 为什么与生成脚本分开：生成是"可能失败、可能被人工改"的离线步骤，
 * 导入是"把已校验的文件幂等写库"的确定性步骤。混在一起，一次生成失败会留下半个库。
 *
 * 输入（regenerate-sub-scene-content-v5.cjs 的产物）：
 *   data/sub-scenes/{sceneId}.json         subScenes[].qaPairs[]（qa 内联 vocabulary / alternatives / followUps）
 *   data/practice-questions/{sceneId}.json questions[]（新格式）或 subScenes[].questions[]（兼容旧分组格式）
 *   sub_scenes 不再有 vocabulary / patterns 列；旧 data/language-resources/ 不再参与导入。
 *
 * 幂等策略：按 scene 整体先删后插（同一事务）：
 *   删 practice_questions（引用 qa）→ 删 qa_pairs → 删 sub_scenes(scene_id) → 插 sub_scenes → 插 qa_pairs → 插 practice_questions。
 *   任何一步失败事务回滚，不会留下半个场景。
 *
 * 用法：
 *   node prepare/scene-v4/scripts/import-scene-content.js --scene food.restaurant.1
 *   node prepare/scene-v4/scripts/import-scene-content.js            # 导入 data/sub-scenes/ 下所有产物
 *   node prepare/scene-v4/scripts/import-scene-content.js --dry-run
 *   可用环境变量 V5_DATA_DIR 指向另一份 data 目录。
 */
const fs = require('fs')
const path = require('path')
const { neon } = require('@neondatabase/serverless')

function loadEnv() {
  const envPath = path.resolve(__dirname, '../../../.env.local')
  if (!fs.existsSync(envPath)) return
  for (const line of fs.readFileSync(envPath, 'utf-8').split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const i = t.indexOf('=')
    if (i < 0) continue
    const k = t.slice(0, i).trim()
    const v = t.slice(i + 1).trim().replace(/^["']|["']$/g, '')
    if (!process.env[k]) process.env[k] = v
  }
}
loadEnv()

const args = process.argv.slice(2)
const sceneFilter = args.includes('--scene') ? args[args.indexOf('--scene') + 1] : null
const dryRun = args.includes('--dry-run')

const DATA_DIR = process.env.V5_DATA_DIR ? path.resolve(process.env.V5_DATA_DIR) : path.resolve(__dirname, '../data')
const PRODUCT_DIR = path.join(DATA_DIR, 'sub-scenes')
const PQ_DIR = path.join(DATA_DIR, 'practice-questions')

// 新产物是扁平 questions[]；旧 daily_* 产物是 subScenes[].questions[]，两种都接受。
function normalizeQuestions(pq) {
  if (!pq) return []
  if (Array.isArray(pq.questions)) return pq.questions
  if (Array.isArray(pq.subScenes)) return pq.subScenes.flatMap((s) => (s && Array.isArray(s.questions) ? s.questions : []))
  return []
}

async function main() {
  if (!dryRun && !process.env.DATABASE_URL) {
    console.error('DATABASE_URL 未配置')
    process.exit(1)
  }
  const sql = dryRun ? null : neon(process.env.DATABASE_URL)
  if (sql) {
    const branch = await sql`select current_setting('neon.branch_id', true) as b`
    console.log('数据库分支: ' + (branch[0].b || '(unknown)'))
  }

  // 以 sub-scenes/{sceneId}.json 为场景清单：只有带 qaPairs 的新产物才能写 sub_scenes / qa_pairs。
  const productFiles = fs.existsSync(PRODUCT_DIR)
    ? fs.readdirSync(PRODUCT_DIR).filter((f) => f.endsWith('.json') && !f.endsWith('-failures.json')).filter((f) => !sceneFilter || f === sceneFilter + '.json').sort()
    : []
  if (!productFiles.length) {
    console.error('没有可导入的子场景产物（' + PRODUCT_DIR + '）' + (sceneFilter ? '：' + sceneFilter : ''))
    process.exit(1)
  }

  let sceneCount = 0, subInserted = 0, qaInserted = 0, questionInserted = 0
  for (const file of productFiles) {
    const sceneId = file.replace(/\.json$/, '')
    const product = JSON.parse(fs.readFileSync(path.join(PRODUCT_DIR, file), 'utf-8'))
    const subScenes = Array.isArray(product.subScenes) ? product.subScenes : []
    if (!subScenes.length) { console.warn('  跳过空产物: ' + file); continue }
    const effectiveSceneId = product.sceneId || sceneId
    const pqPath = path.join(PQ_DIR, file)
    const questions = fs.existsSync(pqPath) ? normalizeQuestions(JSON.parse(fs.readFileSync(pqPath, 'utf-8'))) : []
    if (!fs.existsSync(pqPath)) console.warn('  ' + sceneId + ' 没有练习题文件，只导入子场景与 qa_pairs')

    // 新契约硬校验：qa 必须内联逐句资源，避免把空数组写进库。
    for (const s of subScenes) {
      if (!Array.isArray(s.qaPairs) || !s.qaPairs.length) throw new Error(s.id + ' 缺 qaPairs，请先用 --validate-only 校验新产物')
      for (const q of s.qaPairs) {
        if (!Array.isArray(q.vocabulary) || !q.vocabulary.length) throw new Error(q.id + ' 缺 vocabulary，请先用 --validate-only 校验新产物')
        if (!Array.isArray(q.alternatives) || !q.alternatives.length) throw new Error(q.id + ' 缺 alternatives，请先用 --validate-only 校验新产物')
        if (!Array.isArray(q.followUps) || !q.followUps.length) throw new Error(q.id + ' 缺 followUps')
      }
    }

    const qaCount = subScenes.reduce((n, s) => n + s.qaPairs.length, 0)
    if (dryRun) {
      sceneCount++; subInserted += subScenes.length; qaInserted += qaCount; questionInserted += questions.length
      console.log('  ' + sceneId + '：sub_scenes ' + subScenes.length + '，qa_pairs ' + qaCount + '，题目 ' + questions.length + '（dry-run 不写库）')
      continue
    }

    const queries = []
    // 1) 先删：practice_questions → qa_pairs → sub_scenes（按 scene，覆盖旧产物里已不存在的子场景）
    queries.push(sql`delete from practice_questions where sub_scene_id in (select id from sub_scenes where scene_id = ${effectiveSceneId})`)
    queries.push(sql`delete from qa_pairs where sub_scene_id in (select id from sub_scenes where scene_id = ${effectiveSceneId})`)
    queries.push(sql`delete from sub_scenes where scene_id = ${effectiveSceneId}`)
    // 2) 插 sub_scenes（不含已删除的 vocabulary / patterns）
    for (const s of subScenes) {
      queries.push(sql`
        insert into sub_scenes (id, scene_id, name, description, "order", estimated_minutes, created_at, updated_at)
        values (${s.id}, ${effectiveSceneId}, ${s.name}, ${s.description}, ${s.order}, ${s.estimatedMinutes ?? 5}, now(), now())`)
    }
    // 3) 插 qa_pairs（逐句资源内联；user_responds 的 follow_ups 已是对方听到回答后的反应）
    for (const s of subScenes) {
      for (const q of s.qaPairs) {
        queries.push(sql`
          insert into qa_pairs (id, sub_scene_id, dialogue_mode, trigger_text, trigger_text_cn, trigger_speaker_role,
            scenario_hint, scenario_hint_cn, follow_ups, vocabulary, alternatives, usage_note, audio_url, "order", created_at, updated_at)
          values (${q.id}, ${s.id}, ${q.dialogueMode}, ${q.triggerText}, ${q.triggerTextCn}, ${q.triggerSpeakerRole},
            ${q.scenarioHint ?? null}, ${q.scenarioHintCn ?? null}, ${JSON.stringify(q.followUps)}::jsonb,
            ${JSON.stringify(q.vocabulary)}::jsonb, ${JSON.stringify(q.alternatives)}::jsonb,
            ${q.usageNote ?? null}, ${q.audioUrl ?? null}, ${q.order}, now(), now())`)
      }
    }
    // 4) 插 practice_questions（整场景替换，避免旧题残留；物化产物已无 targets）
    for (const q of questions) {
      queries.push(sql`
        insert into practice_questions (id, sub_scene_id, type, qa_id, "order", level, content, created_at, updated_at)
        values (${q.id}, ${q.subSceneId}, ${q.type}, ${q.qaId}, ${q.order}, ${q.level}, ${JSON.stringify(q.content)}::jsonb, now(), now())`)
    }
    await sql.transaction(queries)

    sceneCount++; subInserted += subScenes.length; qaInserted += qaCount; questionInserted += questions.length
    console.log('  ' + sceneId + '：sub_scenes ' + subScenes.length + '，qa_pairs ' + qaCount + '，题目 ' + questions.length)
  }

  console.log('\n完成' + (dryRun ? '（dry-run，未写库）' : '') + '：场景 ' + sceneCount + '，写入 sub_scenes ' + subInserted + '，qa_pairs ' + qaInserted + '，题目 ' + questionInserted)
}

if (require.main === module) {
  main().catch((e) => { console.error(e); process.exit(1) })
}

module.exports = { normalizeQuestions }
