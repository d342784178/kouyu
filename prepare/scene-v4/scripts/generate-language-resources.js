/**
 * 语言资源生成脚本（V5 第 1 步）
 *
 * 为什么单独一步、且在出题之前：CONTROLLED_OUTPUT 的 scaffold.template 取自 patterns，
 * FREE_OUTPUT 的 acceptedResponses 取自 followUps。语言资源是出题的原料，
 * 先生成资源再出题，题目里的答案才不是猜的。
 *
 * 输入：prepare/scene/data/sub-scenes/*.json（旧 V9 数据，只读）
 * 输出：prepare/scene-v4/data/language-resources/{sceneId}.json
 *
 * 校验（不通过就重试，重试仍失败记入 failures，不写脏数据）：
 *  1. vocabulary 3–5 条，word / meaning 非空，level ∈ basic|natural|polite
 *  2. 每个 word 必须在本环节 qa_pair 文本里逐字出现（大小写不敏感，词边界匹配）
 *  3. patterns ≥ 3 条，每档（basic/natural/polite）至少 1 条
 *  4. 每条 template 必须含 {slot} 占位，且 {…} 集合 === slots[].name 集合
 *  5. 每条 slots[].candidates 非空
 *
 * 用法：
 *   node prepare/scene-v4/scripts/generate-language-resources.js [--scene daily_001] [--force] [--limit 5] [--concurrency 4]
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
const MODEL = process.env.LANG_RES_MODEL || 'nvidia/nemotron-3-ultra-550b-a55b'
const SUB_SCENE_DIR = path.resolve(__dirname, '../../scene/data/sub-scenes')
const OUT_DIR = path.resolve(__dirname, '../data/language-resources')

const argv = process.argv.slice(2)
const argOf = (name, dflt) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt)
const sceneFilter = argOf('--scene', null)
const limit = parseInt(argOf('--limit', '0'), 10) || 0
const concurrency = parseInt(argOf('--concurrency', '4'), 10) || 4
const force = argv.includes('--force')

const LEVELS = ['basic', 'natural', 'polite']

function buildPrompt(sceneName, sub) {
  const qaBlocks = sub.qaPairs
    .map((q, i) => {
      const ups = (q.followUps || [])
        .map((f, j) => '   ' + (j + 1) + '. ' + f.text + '  —— ' + (f.text_cn || ''))
        .join('\n')
      return [
        'Q' + (i + 1) + '【' + (q.dialogueMode === 'user_asks' ? '学习者先问' : '对方先问') + '】',
        '  对方/触发: ' + q.triggerText + '  —— ' + q.triggerTextCn,
        '  学习者可回应:',
        ups,
        q.scenarioHintCn ? '  情境: ' + q.scenarioHintCn : '',
      ]
        .filter(Boolean)
        .join('\n')
    })
    .join('\n\n')

  return [
    '你是英语口语教学内容设计专家。下面是一个真实口语场景中的一个环节，以及该环节学习者会遇到的 3 段对话。',
    '',
    '场景：' + sceneName,
    '环节：' + sub.name,
    '环节说明：' + sub.description,
    '',
    qaBlocks,
    '',
    '请为这个环节产出两类语言资源：',
    '',
    '【vocabulary】3–5 个本环节最值得掌握的词或短语。硬性要求：',
    '- word 必须在上面出现的英文里逐字出现过（大小写不限），不要生造、不要改写形态',
    '- 优先名词/动词/固定搭配，不要选 the / please / I 这类无教学价值的词',
    '- meaning 是中文释义，结合本环节语境写，不要照抄字典义项',
    '- level 三档含义：basic = 必须会（不会就说不出这句话）；natural = 母语者常用（说出来更自然）；polite = 服务/陌生人场合的礼貌表达',
    '',
    '【patterns】3–5 个可直接套用的句型模板，basic / natural / polite 三档各至少 1 条。硬性要求：',
    '- template 是完整可说的英文句子，用 {slot} 表示需要替换的部分，例如 "I’d like to {action}, please."',
    '- slots 里每个对象 {name, candidates}：name 与 template 里的 {…} 同名，candidates 是 2–3 个符合本环节情境的候选值',
    '- template 里除了 {slot} 之外不要再出现其它花括号',
    '- 三档必须是同一交际意图的不同表达强度，不是三个无关句子',
    '',
    '只输出 JSON，不要任何解释文字，格式：',
    '{"vocabulary":[{"word":"","meaning":"","level":"basic"}],"patterns":[{"template":"","slots":[{"name":"","candidates":[""]}],"level":"basic"}]}',
  ].join('\n')
}

async function callLLM(messages) {
  const apiKey = process.env.NVIDIA_API_KEY
  if (!apiKey) throw new Error('NVIDIA_API_KEY 未配置')
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
    // response_format 让模型走 JSON 模式：缺它时偶发未转义的换行会把整条输出废掉
    body: JSON.stringify({ model: MODEL, messages, temperature: 0.2, max_tokens: 3000, response_format: { type: 'json_object' } }),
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

function subSceneText(sub) {
  const parts = []
  for (const q of sub.qaPairs || []) {
    parts.push(q.triggerText || '')
    // 学习者的回应用的是同一批词，也算「本环节文本」
    parts.push(q.responseText || '')
    for (const f of q.followUps || []) parts.push(f.text || '')
  }
  return parts.join(' \n ').toLowerCase()
}

function wordPresent(word, haystack) {
  const w = String(word || '').trim().toLowerCase()
  if (!w) return false
  const esc = w.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&')
  const re = new RegExp('(^|[^a-z])' + esc + '([^a-z]|$)', 'i')
  return re.test(haystack)
}

function templateSlots(template) {
  return [...String(template || '').matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1])
}

function validate(sub, parsed) {
  const errs = []
  const vocab = Array.isArray(parsed.vocabulary) ? parsed.vocabulary : []
  const pats = Array.isArray(parsed.patterns) ? parsed.patterns : []
  const text = subSceneText(sub)

  if (vocab.length < 3 || vocab.length > 5) errs.push('vocabulary 数量须 3–5，实际 ' + vocab.length)
  for (const v of vocab) {
    if (!v || !String(v.word || '').trim()) errs.push('vocabulary 有空 word')
    else if (!wordPresent(v.word, text)) errs.push('词不在本环节文本中: ' + v.word)
    if (!v || !String(v.meaning || '').trim()) errs.push('vocabulary 有空 meaning: ' + (v && v.word))
    if (!v || !LEVELS.includes(v.level)) errs.push('vocabulary 非法 level: ' + (v && v.word))
  }

  if (pats.length < 3) errs.push('patterns 少于 3 条')
  for (const lv of LEVELS) {
    if (!pats.some((p) => p && p.level === lv)) errs.push('缺少 ' + lv + ' 档句型')
  }
  for (const p of pats) {
    if (!p || !LEVELS.includes(p.level)) errs.push('pattern 非法 level')
    const names = templateSlots(p && p.template)
    if (!names.length) errs.push('pattern 没有 {slot}: ' + (p && p.template))
    const declared = (p && Array.isArray(p.slots) ? p.slots : []).map((s) => s && s.name)
    if (names.length && declared.length) {
      const a = [...names].sort().join(',')
      const b = [...declared].sort().join(',')
      if (a !== b) errs.push('pattern 占位与 slots 不一致: ' + p.template)
    }
    for (const s of p && Array.isArray(p.slots) ? p.slots : []) {
      if (!s || !Array.isArray(s.candidates) || !s.candidates.length) errs.push('slot 缺 candidates: ' + (p && p.template))
    }
  }
  return errs
}

async function generateForSubScene(sceneName, sub) {
  let lastErr = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const raw = await callLLM([
        { role: 'system', content: 'You are a precise English teaching content designer. Output JSON only.' },
        { role: 'user', content: buildPrompt(sceneName, sub) },
      ])
      const parsed = parseJSON(raw)
      const errs = validate(sub, parsed)
      if (!errs.length) {
        return {
          ok: true,
          data: {
            subSceneId: sub.id,
            vocabulary: parsed.vocabulary.map((v) => ({ word: String(v.word).trim(), meaning: String(v.meaning).trim(), level: v.level })),
            patterns: parsed.patterns.map((p) => ({
              template: String(p.template).trim(),
              slots: (p.slots || []).map((s) => ({ name: s.name, candidates: (s.candidates || []).map(String) })),
              level: p.level,
            })),
          },
        }
      }
      lastErr = errs.join('; ')
    } catch (e) {
      lastErr = e.message
    }
  }
  return { ok: false, error: lastErr, subSceneId: sub.id, name: sub.name }
}

function readOut(file) {
  const p = path.join(OUT_DIR, file)
  if (force || !fs.existsSync(p)) return null
  try {
    return JSON.parse(fs.readFileSync(p, 'utf-8'))
  } catch {
    return null
  }
}

async function main() {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true })
  const files = fs
    .readdirSync(SUB_SCENE_DIR)
    .filter((f) => f.endsWith('.json'))
    .filter((f) => !sceneFilter || f === sceneFilter + '.json')
    .sort()

  const sceneData = new Map()
  const tasks = []
  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(path.join(SUB_SCENE_DIR, file), 'utf-8'))
    sceneData.set(file, data)
    const existing = readOut(file)
    const doneIds = new Set(existing ? existing.subScenes.map((s) => s.subSceneId) : [])
    for (const sub of data.subScenes) {
      if (doneIds.has(sub.id)) continue
      tasks.push({ file, sceneId: data.sceneId, sceneName: data.sceneName, sub })
    }
  }
  const work = limit ? tasks.slice(0, limit) : tasks
  console.log('待生成环节: ' + work.length + '（已完成自动跳过）')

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
      const res = await generateForSubScene(item.sceneName, item.sub)
      if (res.ok) {
        buckets.get(item.file).subScenes.push(res.data)
        ok++
        if (ok % 10 === 0) console.log('  完成 ' + ok + '/' + work.length)
      } else {
        failures.push(res)
        console.error('  ✗ ' + item.sub.id + ' ' + item.sub.name + ' :: ' + res.error)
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
    const failPath = path.resolve(__dirname, '../data/language-resources-failures.json')
    fs.writeFileSync(failPath, JSON.stringify(failures, null, 2), 'utf-8')
    console.log('失败明细: ' + failPath)
    process.exitCode = 1
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
