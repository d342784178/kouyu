#!/usr/bin/env node
/**
 * 场景内容导入：sub_scenes.vocabulary/patterns + practice_questions
 *
 * 为什么与出题脚本分开：生成是"可能失败、可能被人工改"的离线步骤，
 * 导入是"把已校验的文件幂等写库"的确定性步骤。混在一起，一次生成失败会留下半个库。
 *
 * 用法：
 *   node prepare/scene-v4/scripts/import-scene-content.js --scene daily_001
 *   node prepare/scene-v4/scripts/import-scene-content.js            # 导入所有已有文件
 *   node prepare/scene-v4/scripts/import-scene-content.js --dry-run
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

const SUB_SCENE_DIR = path.resolve(__dirname, '../../scene/data/sub-scenes')
const LANG_DIR = path.resolve(__dirname, '../data/language-resources')
const PQ_DIR = path.resolve(__dirname, '../data/practice-questions')

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL 未配置')
    process.exit(1)
  }
  const sql = neon(process.env.DATABASE_URL)
  const branch = await sql`select current_setting('neon.branch_id', true) as b`
  console.log('数据库分支: ' + (branch[0].b || '(unknown)'))

  // 只导场景级文件：V4 遗留的「子场景_题型.json」不属于新模型
  const sceneFiles = new Set(
    fs.existsSync(SUB_SCENE_DIR) ? fs.readdirSync(SUB_SCENE_DIR).filter((f) => f.endsWith('.json')) : []
  )
  const pqFiles = fs.existsSync(PQ_DIR)
    ? fs.readdirSync(PQ_DIR).filter((f) => f.endsWith('.json') && sceneFiles.has(f)).filter((f) => !sceneFilter || f === sceneFilter + '.json').sort()
    : []
  if (!pqFiles.length) { console.error('没有可导入的练习题文件'); process.exit(1) }

  let langApplied = 0, qDeleted = 0, qInserted = 0
  for (const file of pqFiles) {
    const sceneId = file.replace(/\.json$/, '')
    const pq = JSON.parse(fs.readFileSync(path.join(PQ_DIR, file), 'utf-8'))
    const langPath = path.join(LANG_DIR, file)

    // 1) 语言资源 → sub_scenes
    let langCount = 0
    if (fs.existsSync(langPath)) {
      const lang = JSON.parse(fs.readFileSync(langPath, 'utf-8'))
      langCount = lang.subScenes.length
      for (const s of lang.subScenes) {
        const vocab = JSON.stringify(s.vocabulary || [])
        const pats = JSON.stringify(s.patterns || [])
        if (dryRun) { langApplied++; continue }
        const rows = await sql`
          update sub_scenes set vocabulary = ${vocab}::jsonb, patterns = ${pats}::jsonb, updated_at = now()
          where id = ${s.subSceneId} returning id`
        if (rows.length) langApplied++
        else console.warn('  子场景不存在，跳过语言资源: ' + s.subSceneId)
      }
    } else {
      console.warn('  缺语言资源文件: ' + file)
    }

    // 2) 练习题 → practice_questions（整场景替换，避免旧题残留）
    const subSceneIds = pq.subScenes.map((s) => s.subSceneId)
    if (!dryRun) {
      const del = await sql`delete from practice_questions where sub_scene_id = any(${subSceneIds}::text[]) returning id`
      qDeleted += del.length
    }
    for (const s of pq.subScenes) {
      for (const q of s.questions) {
        const content = JSON.stringify(q.content)
        if (dryRun) { qInserted++; continue }
        await sql`
          insert into practice_questions (id, sub_scene_id, type, qa_id, "order", level, content, created_at, updated_at)
          values (${q.id}, ${q.subSceneId}, ${q.type}, ${q.qaId}, ${q.order}, ${q.level}, ${content}::jsonb, now(), now())
          on conflict (id) do update set type = excluded.type, qa_id = excluded.qa_id, "order" = excluded."order",
            level = excluded.level, content = excluded.content, updated_at = now()`
        qInserted++
      }
    }
    console.log('  ' + sceneId + '：语言资源 ' + langCount + ' 子场景，题目 ' + pq.subScenes.reduce((n, s) => n + s.questions.length, 0) + ' 道')
  }

  console.log('\n完成' + (dryRun ? '（dry-run，未写库）' : '') + '：语言资源更新 ' + langApplied + ' 子场景，删除旧题 ' + qDeleted + '，写入题目 ' + qInserted)
}

main().catch((e) => { console.error(e); process.exit(1) })
