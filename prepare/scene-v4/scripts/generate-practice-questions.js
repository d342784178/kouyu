/**
 * 练习题生成脚本（V5 第 4 步 ①）
 *
 * 输入：prepare/scene/data/sub-scenes/*.json + prepare/scene-v4/data/language-resources/*.json
 * 输出：prepare/scene-v4/data/practice-questions/{sceneId}.json
 *
 * 分工（这是本脚本最重要的设计）：
 *   LLM 只负责「语义内容」——这道题考什么意图、情境怎么写、可接受表达有哪些；
 *   脚本负责「结构性事实」——speakerText / speakerTextCn / audioUrl 直接从 qa_pair 抄写，
 *   id / order 由脚本编号。这样「speakerText 逐字等于 triggerText」「LISTENING 音频非空」
 *   这两条校验规则永远不可能被模型写坏。
 *
 * 每子场景恰好 4 题：1 LISTENING + 2 CONTROLLED_OUTPUT + 1 FREE_OUTPUT。
 * 三题必须落在不同 qa_pair 上（3 个 qa 各考一次），除非该子场景 qa 不足。
 *
 * 用法：
 *   node prepare/scene-v4/scripts/generate-practice-questions.js [--scene daily_001] [--limit 5] [--concurrency 4] [--force]
 */

const fs = require('fs')
const path = require('path')

const ENV_PATH = path.resolve(__dirname, '../../../.env.local')
if (fs.existsSync(ENV_PATH)) {
  for (const line of fs.readFileSync(ENV_PATH, 'utf-8').split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const i = t.indexOf('=')
    if (i < 0) continue
    const k = t.slice(0, i).trim()
    const v = t.slice(i + 1).trim().replace(/^["']|["']$/g, '')
    if (!process.env[k]) process.env[k] = v
  }
}

const API_URL = 'https://integrate.api.nvidia.com/v1/chat/completions'
const MODEL = process.env.PRACTICE_MODEL || 'nvidia/nemotron-3-ultra-550b-a55b'
const SUB_SCENE_DIR = path.resolve(__dirname, '../../scene/data/sub-scenes')
const LANG_DIR = path.resolve(__dirname, '../data/language-resources')
const OUT_DIR = path.resolve(__dirname, '../data/practice-questions')

const argv = process.argv.slice(2)
const argOf = (name, dflt) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt)
const sceneFilter = argOf('--scene', null)
const limit = parseInt(argOf('--limit', '0'), 10) || 0
const concurrency = parseInt(argOf('--concurrency', '4'), 10) || 4
const force = argv.includes('--force')

const LEVELS = ['basic', 'natural', 'polite']
const TYPES = ['LISTENING', 'CONTROLLED_OUTPUT', 'FREE_OUTPUT']

function buildPrompt(scene, sub, res) {
  const qa = sub.qaPairs
    .map((q) => {
      const ups = (q.followUps || []).map((f) => f.text).join(' | ')
      return '- qaId=' + q.id + '（' + (q.dialogueMode === 'user_asks' ? '学习者先问' : '对方先问') + '）' +
        '\n  对方: ' + q.triggerText +
        '\n  学习者可用表达: ' + ups
    })
    .join('\n')

  const pats = (res && res.patterns ? res.patterns : [])
    .map((p) => '- [' + p.level + '] ' + p.template + '  slots=' + JSON.stringify(p.slots))
    .join('\n')
  const vocab = (res && res.vocabulary ? res.vocabulary : []).map((v) => v.word).join(', ')

  return [
    '你是英语口语练习题目设计专家。为一个学习环节设计 4 道题，覆盖「听懂」和「说出」两种能力。',
    '',
    '场景：' + scene.sceneName,
    '环节：' + sub.name,
    '环节说明：' + sub.description,
    '',
    '该环节的 3 段对话（题目必须关联其中之一，用 qaId 指定）：',
    qa,
    '',
    '该环节的语言资源（句型与词汇，出题时优先复用）：',
    pats || '(无)',
    '核心词: ' + (vocab || '(无)'),
    '',
    '请产出 4 道题，严格按以下构成：',
    '1) 1 道 LISTENING：考「听懂对方在说什么」。选项是**意图**（他在问什么/要求什么），不是回应。4 个选项恰好 1 个正确，其余 3 个必须是**不同的意图**，不能是正确答案的同义改写。',
    '2) 2 道 CONTROLLED_OUTPUT：考「用给定句型说出来」。必须给 scaffold.template（从上面的句型里挑，换成 {slot} 占位）与 hint（一句中文提示）。requiredSlots 必须与 template 的占位完全一致。slotTruth 是场景真值（例如姓名、房型、时间），acceptedResponses 给 2–3 个符合真值的不同说法且必须包含每个真值。scaffold.slots[].candidates 必须包含 slotTruth 对应的值，并且不要放入与该真值冲突的选项——学习者会把候选词当成 App 认可的说法，选了却被判错。',
    '3) 1 道 FREE_OUTPUT：考「自由表达」。无 scaffold、无 hint，只给 situation（中文情境）、intent（中文交际意图）、requiredSlots（2–3 个，太少起不到综合作用）、slotTruth、acceptedResponses（2–3 个，必须包含每个真值）。FREE_OUTPUT 的 qaId 不要复用同子场景听力题的那一句，否则对话时间线会倒退。',
    '',
    '硬性要求：',
    '- 4 道题必须落在不同的 qaId 上（3 个 qa 都用上，其中 2 个各出 2 道）',
    '- level 只能是 basic / natural / polite；四题尽量覆盖两档以上',
    '- 所有“对方的话”由脚本从 qa_pair 抄写，你不要写 speakerText / speakerTextCn / audioUrl',
    '- 只输出 JSON，不要解释文字',
    '',
    '输出格式：',
    '{"questions":[' +
      '{"type":"LISTENING","qaId":"","level":"basic","content":{"intentOptions":[{"intentCn":"","isCorrect":true},{"intentCn":"","isCorrect":false},{"intentCn":"","isCorrect":false},{"intentCn":"","isCorrect":false}],"explanation":""}},' +
      '{"type":"CONTROLLED_OUTPUT","qaId":"","level":"basic","content":{"situation":"","scaffold":{"template":"","slots":[{"name":"","candidates":[""]}]},"hint":"","intent":"","requiredSlots":[""],"slotTruth":{"":""},"acceptedResponses":[""]}},' +
      '{"type":"FREE_OUTPUT","qaId":"","level":"natural","content":{"situation":"","intent":"","requiredSlots":[""],"slotTruth":{"":""},"acceptedResponses":[""]}}' +
      ']}',
  ].join('\n')
}

async function callLLM(messages) {
  const apiKey = process.env.NVIDIA_API_KEY
  if (!apiKey) throw new Error('NVIDIA_API_KEY 未配置')
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
    body: JSON.stringify({ model: MODEL, messages, temperature: 0.2, max_tokens: 4000, response_format: { type: 'json_object' } }),
  })
  if (!res.ok) throw new Error('API ' + res.status + ' ' + (await res.text()).slice(0, 200))
  const data = await res.json()
  return data.choices?.[0]?.message?.content || ''
}

function parseJSON(text) {
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) throw new Error('返回中没有 JSON')
  return JSON.parse(m[0])
}

function templateSlots(t) {
  return [...String(t || '').matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1])
}

/** 把 LLM 的语义内容 + qa_pair 的结构性事实拼成最终题目 */
function materialize(sub, raw) {
  const qaById = new Map(sub.qaPairs.map((q) => [q.id, q]))
  const out = []
  const counters = {}
  const errors = []

  const list = Array.isArray(raw.questions) ? raw.questions : []
  for (const r of list) {
    const type = r.type
    if (!TYPES.includes(type)) {
      errors.push('非法题型 ' + type)
      continue
    }
    const qa = qaById.get(r.qaId)
    if (!qa) {
      errors.push('qaId 不在本环节: ' + r.qaId)
      continue
    }
    if (!LEVELS.includes(r.level)) {
      errors.push('非法 level: ' + r.level)
      continue
    }
    const c = r.content || {}
    const base = {
      type,
      qaId: qa.id,
      level: r.level,
      // 结构性事实一律从 qa_pair 抄，不给模型改写的机会
      speakerText: qa.triggerText,
      speakerTextCn: qa.triggerTextCn,
      audioUrl: qa.audioUrl || null,
    }
    let content = null

    if (type === 'LISTENING') {
      const opts = Array.isArray(c.intentOptions) ? c.intentOptions : []
      if (opts.length !== 4) {
        errors.push(qa.id + ' LISTENING 选项数 ' + opts.length)
        continue
      }
      const correct = opts.filter((o) => o.isCorrect)
      if (correct.length !== 1) {
        errors.push(qa.id + ' LISTENING 正确项 ' + correct.length)
        continue
      }
      const texts = opts.map((o) => String(o.intentCn || '').trim())
      if (texts.some((t) => !t) || new Set(texts).size !== 4) {
        errors.push(qa.id + ' LISTENING 选项为空或重复')
        continue
      }
      content = {
        audioUrl: qa.audioUrl,
        speakerText: qa.triggerText,
        speakerTextCn: qa.triggerTextCn,
        intentOptions: opts.map((o, i) => ({ id: 'opt_' + (i + 1), intentCn: texts[i], isCorrect: !!o.isCorrect })),
        explanation: String(c.explanation || '').trim(),
      }
    } else if (type === 'CONTROLLED_OUTPUT') {
      const sc = c.scaffold || {}
      const template = String(sc.template || '').trim()
      const slots = Array.isArray(sc.slots) ? sc.slots : []
      const names = templateSlots(template).sort().join(',')
      const declared = slots.map((s) => s && s.name).sort().join(',')
      if (!template || !names) {
        errors.push(qa.id + ' CONTROLLED template 缺占位')
        continue
      }
      if (names !== declared) {
        errors.push(qa.id + ' CONTROLLED 占位与 slots 不一致: ' + template)
        continue
      }
      const required = Array.isArray(c.requiredSlots) ? c.requiredSlots : []
      const truth = c.slotTruth || {}
      if (required.some((s) => !(s in truth))) {
        errors.push(qa.id + ' requiredSlots 未覆盖于 slotTruth')
        continue
      }
      const accepted = Array.isArray(c.acceptedResponses) ? c.acceptedResponses.map(String).filter(Boolean) : []
      if (!accepted.length) {
        errors.push(qa.id + ' CONTROLLED 缺 acceptedResponses')
        continue
      }
      content = {
        situation: String(c.situation || '').trim(),
        audioUrl: qa.audioUrl || null,
        speakerText: qa.triggerText,
        speakerTextCn: qa.triggerTextCn,
        scaffold: { template, slots: slots.map((s) => ({ name: s.name, candidates: (s.candidates || []).map(String) })) },
        hint: String(c.hint || '').trim(),
        intent: String(c.intent || '').trim(),
        requiredSlots: required,
        slotTruth: truth,
        acceptedResponses: accepted,
      }
    } else {
      const required = Array.isArray(c.requiredSlots) ? c.requiredSlots : []
      const truth = c.slotTruth || {}
      if (required.some((s) => !(s in truth))) {
        errors.push(qa.id + ' FREE requiredSlots 未覆盖于 slotTruth')
        continue
      }
      const accepted = Array.isArray(c.acceptedResponses) ? c.acceptedResponses.map(String).filter(Boolean) : []
      if (!accepted.length) {
        errors.push(qa.id + ' FREE 缺 acceptedResponses')
        continue
      }
      content = {
        situation: String(c.situation || '').trim(),
        audioUrl: qa.audioUrl || null,
        speakerText: qa.triggerText,
        speakerTextCn: qa.triggerTextCn,
        intent: String(c.intent || '').trim(),
        requiredSlots: required,
        slotTruth: truth,
        acceptedResponses: accepted,
      }
    }

    counters[type] = (counters[type] || 0) + 1
    out.push({
      id: sub.id + '_' + type + '_' + counters[type],
      subSceneId: sub.id,
      type,
      qaId: qa.id,
      order: 0,
      level: r.level,
      content,
      _base: base,
    })
  }
  return { questions: out, errors }
}

/** 结构性下限：每子场景 ≥1 LISTENING + 2 CONTROLLED_OUTPUT + 1 FREE_OUTPUT */
function checkQuotas(qs) {
  const need = { LISTENING: 1, CONTROLLED_OUTPUT: 2, FREE_OUTPUT: 1 }
  const errs = []
  for (const [t, n] of Object.entries(need)) {
    const have = qs.filter((q) => q.type === t).length
    if (have < n) errs.push(t + ' 需 ' + n + ' 道，实际 ' + have)
  }
  return errs
}

async function generateForSubScene(scene, sub, res) {
  let lastErr = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const raw = parseJSON(await callLLM([
        { role: 'system', content: 'You design English speaking practice questions. Output JSON only.' },
        { role: 'user', content: buildPrompt(scene, sub, res) },
      ]))
      const { questions, errors } = materialize(sub, raw)
      const quotaErrs = checkQuotas(questions)
      const all = [...errors, ...quotaErrs]
      if (!all.length) {
        questions.forEach((q, i) => { q.order = i + 1 })
        return { ok: true, questions }
      }
      lastErr = all.join('; ')
    } catch (e) {
      lastErr = e.message
    }
  }
  return { ok: false, error: lastErr, subSceneId: sub.id, name: sub.name }
}

function readOut(file) {
  const p = path.join(OUT_DIR, file)
  if (force || !fs.existsSync(p)) return null
  try { return JSON.parse(fs.readFileSync(p, 'utf-8')) } catch { return null }
}

async function main() {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true })
  const files = fs.readdirSync(SUB_SCENE_DIR).filter((f) => f.endsWith('.json')).filter((f) => !sceneFilter || f === sceneFilter + '.json').sort()

  const sceneData = new Map()
  const tasks = []
  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(path.join(SUB_SCENE_DIR, file), 'utf-8'))
    sceneData.set(file, data)
    const existing = readOut(file)
    const doneIds = new Set(existing ? existing.subScenes.map((s) => s.subSceneId) : [])
    const langPath = path.join(LANG_DIR, file)
    const lang = fs.existsSync(langPath) ? JSON.parse(fs.readFileSync(langPath, 'utf-8')) : null
    for (const sub of data.subScenes) {
      if (doneIds.has(sub.id)) continue
      const res = lang ? lang.subScenes.find((s) => s.subSceneId === sub.id) : null
      tasks.push({ file, scene: data, sub, res })
    }
  }
  const work = limit ? tasks.slice(0, limit) : tasks
  console.log('待出题环节: ' + work.length + '（已完成自动跳过）')

  const buckets = new Map()
  for (const file of files) {
    const existing = readOut(file)
    const d = sceneData.get(file)
    buckets.set(file, {
      sceneId: d.sceneId,
      sceneName: d.sceneName,
      generatedAt: existing ? existing.generatedAt : null,
      model: MODEL,
      subScenes: existing ? existing.subScenes : [],
    })
  }

  let ok = 0
  const failures = []
  let idx = 0
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, work.length || 1)) }, async () => {
    while (idx < work.length) {
      const item = work[idx++]
      const r = await generateForSubScene(item.scene, item.sub, item.res)
      if (r.ok) {
        buckets.get(item.file).subScenes.push({ subSceneId: item.sub.id, questions: r.questions })
        ok++
        if (ok % 10 === 0) console.log('  完成 ' + ok + '/' + work.length)
      } else {
        failures.push(r)
        console.error('  ✗ ' + item.sub.id + ' ' + item.sub.name + ' :: ' + r.error)
      }
    }
  })
  await Promise.all(workers)

  for (const file of files) {
    const b = buckets.get(file)
    if (!b.subScenes.length) continue
    b.generatedAt = new Date().toISOString()
    const order = sceneData.get(file).subScenes.map((s) => s.id)
    b.subScenes.sort((a, c) => order.indexOf(a.subSceneId) - order.indexOf(c.subSceneId))
    fs.writeFileSync(path.join(OUT_DIR, file), JSON.stringify(b, null, 2), 'utf-8')
  }

  console.log('完成 ' + ok + '，失败 ' + failures.length)
  if (failures.length) {
    fs.writeFileSync(path.resolve(__dirname, '../data/practice-questions-failures.json'), JSON.stringify(failures, null, 2), 'utf-8')
    process.exitCode = 1
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
