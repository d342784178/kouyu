#!/usr/bin/env node
/**
 * 练习题 / 语言资源校验
 *
 * 出题是离线一次性动作，错了要整批重生成，成本高。所以校验必须发生在导入之前：
 * 这里能查 9 条结构事实，就不必等学习者答错题才发现。
 *
 * 用法：
 *   node prepare/scene-v4/scripts/validate-practice-questions.js            # 校验全部已有文件
 *   node prepare/scene-v4/scripts/validate-practice-questions.js --scene daily_001
 */
const fs = require('fs')
const path = require('path')

const SUB_SCENE_DIR = path.resolve(__dirname, '../../scene/data/sub-scenes')
const LANG_DIR = path.resolve(__dirname, '../data/language-resources')
const PQ_DIR = path.resolve(__dirname, '../data/practice-questions')

const LEVELS = ['basic', 'natural', 'polite']
const TYPES = ['LISTENING', 'CONTROLLED_OUTPUT', 'FREE_OUTPUT']
const NEED = { LISTENING: 1, CONTROLLED_OUTPUT: 2, FREE_OUTPUT: 1 }

const args = process.argv.slice(2)
const sceneFilter = args.includes('--scene') ? args[args.indexOf('--scene') + 1] : null

const templateSlots = (t) => [...String(t).matchAll(/\{(\w+)\}/g)].map((m) => m[1])

function validateScene(file) {
  const errors = []
  const warns = []
  const data = JSON.parse(fs.readFileSync(path.join(SUB_SCENE_DIR, file), 'utf-8'))
  const pqPath = path.join(PQ_DIR, file)
  if (!fs.existsSync(pqPath)) return { file, missing: true, errors, warns, subCount: data.subScenes.length }

  const pq = JSON.parse(fs.readFileSync(pqPath, 'utf-8'))
  const langPath = path.join(LANG_DIR, file)
  const lang = fs.existsSync(langPath) ? JSON.parse(fs.readFileSync(langPath, 'utf-8')) : null
  if (!lang) warns.push('缺语言资源文件')

  for (const sub of data.subScenes) {
    const tag = sub.id
    const qaMap = new Map((sub.qaPairs || []).map((q) => [q.id, q]))
    const qaSnippets = (sub.qaPairs || []).map((q) => {
      const follow = (q.followUps || []).map((f) => (f && f.text) || '').join(' ')
      return (q.triggerText + ' ' + q.responseText + ' ' + follow).toLowerCase()
    })

    // --- 语言资源 ---
    if (lang) {
      const lr = lang.subScenes.find((s) => s.subSceneId === sub.id)
      if (!lr) errors.push(tag + ' 语言资源缺失该子场景')
      else {
        const vocab = Array.isArray(lr.vocabulary) ? lr.vocabulary : []
        if (vocab.length < 3 || vocab.length > 5) errors.push(tag + ' 词汇数量应为 3-5，实际 ' + vocab.length)
        for (const v of vocab) {
          if (!LEVELS.includes(v.level)) errors.push(tag + ' 词汇 level 非法: ' + v.level)
          const w = String(v.word || '').toLowerCase()
          if (!w) errors.push(tag + ' 空词汇')
          else if (!qaSnippets.some((s) => s.includes(w))) warns.push(tag + ' 词汇不在本子场景原文中: ' + v.word)
        }
        const pats = Array.isArray(lr.patterns) ? lr.patterns : []
        if (pats.length < 3) errors.push(tag + ' 句型数量应 ≥3，实际 ' + pats.length)
        for (const lv of LEVELS) {
          if (!pats.some((p) => p.level === lv)) errors.push(tag + ' 缺 ' + lv + ' 档句型')
        }
        for (const p of pats) {
          const inTpl = [...new Set(templateSlots(p.template))].sort().join(',')
          const declared = (p.slots || []).map((s) => s.name).sort().join(',')
          if (inTpl !== declared) errors.push(tag + ' 句型占位与 slots 不一致: ' + p.template)
          if (!LEVELS.includes(p.level)) errors.push(tag + ' 句型 level 非法: ' + p.level)
        }
      }
    }

    // --- 练习题 ---
    const subQs = (pq.subScenes.find((s) => s.subSceneId === sub.id) || {}).questions || []
    if (!subQs.length) { errors.push(tag + ' 无练习题'); continue }

    const counts = {}
    const orders = new Set()
    const ids = new Set()
    const listeningQaIds = new Set()
    for (const q of subQs) {
      const t = String(q.type || '')
      const where = tag + '/' + (q.id || '?')
      counts[t] = (counts[t] || 0) + 1
      if (!TYPES.includes(t)) errors.push(where + ' 题型非法: ' + t)
      if (!LEVELS.includes(q.level)) errors.push(where + ' level 非法: ' + q.level)
      if (!ids.has(q.id)) ids.add(q.id); else errors.push(where + ' id 重复')
      if (orders.has(q.order)) errors.push(where + ' order 重复'); else orders.add(q.order)
      if (!q.id || !q.id.startsWith(sub.id + '_' + t + '_')) errors.push(where + ' id 命名不符合 {subSceneId}_{TYPE}_{n}')

      const qa = qaMap.get(q.qaId)
      if (!qa) { errors.push(where + ' qaId 不存在: ' + q.qaId); continue }
      // 自由表达应发生在对话更后段。复用听力题那一句，情境就会倒退（刚点完菜又问「有预订吗」）。
      if (t === 'FREE_OUTPUT' && listeningQaIds.has(q.qaId)) {
        warns.push(where + ' FREE_OUTPUT 复用了听力题的同一句 qaId，情境可能倒退: ' + q.qaId)
      }
      if (t === 'LISTENING') listeningQaIds.add(q.qaId)
      const c = q.content || {}
      if (c.speakerText !== qa.triggerText) errors.push(where + ' speakerText 与 qa.triggerText 不一致')
      if (c.speakerTextCn !== qa.triggerTextCn) errors.push(where + ' speakerTextCn 与 qa.triggerTextCn 不一致')

      if (t === 'LISTENING') {
        const opts = Array.isArray(c.intentOptions) ? c.intentOptions : []
        if (opts.length !== 4) errors.push(where + ' 选项应为 4 个，实际 ' + opts.length)
        if (opts.filter((o) => o.isCorrect).length !== 1) errors.push(where + ' 正确选项应恰好 1 个')
        const texts = opts.map((o) => o.intentCn)
        if (new Set(texts).size !== texts.length) errors.push(where + ' 选项文案重复')
        const url = String(c.audioUrl || '')
        if (!url) errors.push(where + ' audioUrl 为空')
        else if (!/^(COS:|https?:)/.test(url)) errors.push(where + ' audioUrl 格式非法: ' + url)
        if (qa.audioUrl && c.audioUrl !== qa.audioUrl) errors.push(where + ' audioUrl 未复用 qa_pair')
        if (!String(c.explanation || '').trim()) warns.push(where + ' 缺 explanation')
      } else {
        if (!String(c.situation || '').trim()) errors.push(where + ' 缺 situation')
        if (!String(c.intent || '').trim()) errors.push(where + ' 缺 intent')
        const required = Array.isArray(c.requiredSlots) ? c.requiredSlots : []
        const truth = c.slotTruth || {}
        if (!required.length) errors.push(where + ' requiredSlots 为空')
        for (const s of required) if (!(s in truth)) errors.push(where + ' 槽位 ' + s + ' 不在 slotTruth 中')
        const accepted = Array.isArray(c.acceptedResponses) ? c.acceptedResponses : []
        if (!accepted.length) errors.push(where + ' acceptedResponses 为空')

        // --- 通病：角色事实与脚手架/参考答案必须一致 ---
        // 这三条不针对某个场景：只要出题模型把「候选词」「参考答案」与 slotTruth 分开写，
        // 就可能造出「App 自己给的词被判错」「参考答案里没有真值」的题。校验发生在导入前，
        // 比等学习者答错再发现便宜得多。
        const norm = (v) => String(v || '').trim().toLowerCase()
        const sameValue = (a, b) => {
          const x = norm(a)
          const y = norm(b)
          return x === y || x.includes(y) || y.includes(x)
        }
        for (const slot of required) {
          const truthValue = String(truth[slot] || '').trim()
          if (!truthValue) continue
          if (!accepted.some((line) => sameValue(line, truthValue))) {
            warns.push(where + ' 参考答案未包含槽位真值: ' + slot + '=' + truthValue)
          }
        }

        if (t === 'CONTROLLED_OUTPUT') {
          const sc = c.scaffold || {}
          for (const slot of sc.slots || []) {
            const truthValue = String(truth[slot.name] || '').trim()
            const cands = Array.isArray(slot.candidates) ? slot.candidates.map(String) : []
            if (!truthValue) { errors.push(where + ' 槽位 ' + slot.name + ' 没有真值，候选词无从判断'); continue }
            if (!cands.length) { errors.push(where + ' 槽位 ' + slot.name + ' 没有候选词'); continue }
            if (!cands.some((cand) => sameValue(cand, truthValue))) {
              errors.push(where + ' 候选词未包含真值: ' + slot.name + '=' + truthValue)
            }
            const conflicts = cands.filter((cand) => !sameValue(cand, truthValue))
            if (conflicts.length) {
              // 干扰项本身不是数据错误：界面会按 slotTruth 过滤，只展示与角色事实一致的候选。
              // 但保留它们意味着出题模型把「辨析」和「填空」混在了一起，值得提醒。
              warns.push(where + ' 候选词含干扰项（界面会按真值过滤）: ' + conflicts.join('/') + '（真值 ' + truthValue + '）')
            }
          }
        } else if (t === 'FREE_OUTPUT') {
          if (required.length < 2) warns.push(where + ' FREE_OUTPUT 只考 ' + required.length + ' 个信息，综合表达作用偏弱')
        }
        if (t === 'CONTROLLED_OUTPUT') {
          const sc = c.scaffold || {}
          const inTpl = [...new Set(templateSlots(sc.template || ''))].sort().join(',')
          const declared = (sc.slots || []).map((s) => s.name).sort().join(',')
          if (!inTpl) errors.push(where + ' 缺 scaffold.template 占位')
          else if (inTpl !== declared) errors.push(where + ' 模板占位与 scaffold.slots 不一致')
          if (!String(c.hint || '').trim()) warns.push(where + ' 缺 hint')
        } else if (c.scaffold) {
          errors.push(where + ' FREE_OUTPUT 不应带 scaffold')
        }
      }
    }
    for (const [t, n] of Object.entries(NEED)) {
      if ((counts[t] || 0) < n) errors.push(tag + ' ' + t + ' 需 ≥' + n + ' 道，实际 ' + (counts[t] || 0))
    }
  }
  return { file, errors, warns, subCount: data.subScenes.length }
}

function main() {
  // 只认场景级文件：目录里还留着 V4 的「子场景_题型.json」，它们与被校验的数据模型无关
  const sceneFiles = new Set(fs.readdirSync(SUB_SCENE_DIR).filter((f) => f.endsWith('.json')))
  const files = fs.readdirSync(PQ_DIR).filter((f) => f.endsWith('.json') && sceneFiles.has(f)).filter((f) => !sceneFilter || f === sceneFilter + '.json').sort()
  let tpl = 0, bad = 0, warnCount = 0, missing = 0
  for (const file of files) {
    const r = validateScene(file)
    if (r.missing) { missing++; continue }
    tpl++
    warnCount += r.warns.length
    if (r.errors.length) {
      bad++
      console.log('✗ ' + file)
      r.errors.slice(0, 20).forEach((e) => console.log('    ERROR ' + e))
      if (r.errors.length > 20) console.log('    … 另 ' + (r.errors.length - 20) + ' 条')
    } else {
      console.log('✓ ' + file + '（' + r.subCount + ' 子场景' + (r.warns.length ? '，' + r.warns.length + ' 警告' : '') + '）')
    }
    r.warns.slice(0, 5).forEach((w) => console.log('    warn ' + w))
  }
  console.log('\n校验完成：' + tpl + ' 个文件通过 ' + (tpl - bad) + '，失败 ' + bad + '，警告 ' + warnCount + '，未出题 ' + missing)
  process.exit(bad ? 1 : 0)
}

main()
