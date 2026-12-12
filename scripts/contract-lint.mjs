#!/usr/bin/env node
/**
 * 评审体系自检：同时校验「架构原则」与「违规清单」，防止两者漂移。
 *
 * 原则文件 docs/06-review/arch-review-contract.md
 *   - 元信息、必需章节
 *   - P-xx 编号唯一且递增，每条有 原则/为什么/判定信号
 * 清单文件 docs/06-review/arch-review-checklist.md
 *   - 元信息、必需章节
 *   - ARCH-nnn 编号唯一且递增，每条有 规则/判据/校验/原则/失效条件
 *   - 原则字段必须指向真实存在的 P-xx（清单不得脱离原则独立存在）
 *   - 标「脚本」的条目其检查名必须存在于 boundary-check.sh
 *   - 反向：boundary-check.sh 每条检查都必须被清单引用
 *
 * 用法: node scripts/contract-lint.mjs [清单路径]
 */
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const principlesPath = path.join(root, 'docs/06-review/arch-review-contract.md')
const checklistPath = process.argv[2] ? path.resolve(root, process.argv[2]) : path.join(root, 'docs/06-review/arch-review-checklist.md')
const boundaryPath = path.join(root, 'scripts/boundary-check.sh')

const fail = []
const warn = []
for (const p of [principlesPath, checklistPath]) if (!fs.existsSync(p)) { console.error('[FAIL] 文件不存在: ' + p); process.exit(1) }
const principles = fs.readFileSync(principlesPath, 'utf-8')
const checklist = fs.readFileSync(checklistPath, 'utf-8')
const boundary = fs.existsSync(boundaryPath) ? fs.readFileSync(boundaryPath, 'utf-8') : ''

const checkMeta = (text, label) => {
  for (const p of [/^> 版本: v\d+\.\d+$/m, /^> 最后更新: \d{4}-\d{2}-\d{2}$/m, /^> 优先级: P[0-2]$/m, /^> 阅读时间: \d+分钟$/m]) {
    if (!p.test(text)) fail.push(label + ' 缺少元信息: ' + p)
  }
  for (const s of ['## 文档简介', '## 目录', '## 变更日志']) {
    if (!text.includes(s)) fail.push(label + ' 缺少章节: ' + s)
  }
}
checkMeta(principles, '原则文件')
checkMeta(checklist, '清单文件')

// 原则
const pIds = new Set()
let prevP = 0
for (const mm of principles.matchAll(/^### (P-\d{2}) (.+)$/gm)) {
  const n = Number(mm[1].slice(2))
  if (pIds.has(mm[1])) fail.push('原则编号重复: ' + mm[1])
  if (n <= prevP) fail.push('原则编号未递增: ' + mm[1])
  pIds.add(mm[1]); prevP = n
  const body = principles.slice(mm.index, principles.indexOf('\n### ', mm.index + 1) > 0 ? principles.indexOf('\n### ', mm.index + 1) : principles.length)
  for (const f of ['原则：', '为什么：', '判定信号：']) {
    if (!body.includes('- ' + f)) fail.push(mm[1] + ' 缺少字段: ' + f.replace('：', ''))
  }
}
if (pIds.size === 0) fail.push('未解析到任何 P-xx 原则')

// 清单
const blocks = []
const heads = []
for (const mm of checklist.matchAll(/^### (ARCH-\d{3}) (.+)$/gm)) heads.push({ id: mm[1], start: mm.index })
for (let i = 0; i < heads.length; i++) {
  const body = checklist.slice(heads[i].start, i + 1 < heads.length ? heads[i + 1].start : checklist.length)
  const f = (name) => { const m = body.match(new RegExp('^- ' + name + '：(.*)$', 'm')); return m ? m[1].trim() : '' }
  blocks.push({ id: heads[i].id, rule: f('规则'), judge: f('判据'), verify: f('校验'), principle: f('原则'), expire: f('失效条件'), source: f('来源'), body })
}
if (blocks.length === 0) fail.push('未解析到任何 ARCH-* 条目')

const seen = new Set()
let prevA = 0
for (const b of blocks) {
  const n = Number(b.id.slice(5))
  if (seen.has(b.id)) fail.push('清单编号重复: ' + b.id)
  if (n <= prevA) fail.push('清单编号未递增: ' + b.id)
  seen.add(b.id); prevA = n
  for (const [k, v] of Object.entries({ 规则: b.rule, 判据: b.judge, 校验: b.verify, 原则: b.principle, 失效条件: b.expire })) {
    if (!v) fail.push(b.id + ' 缺少字段: ' + k)
  }
  if (!b.source) warn.push(b.id + ' 缺少「来源」')
  if (!/注意|尽量|建议|适当/.test(b.rule) === false) warn.push(b.id + ' 规则含模糊措辞')
  if (b.principle && !pIds.has(b.principle)) fail.push(b.id + ' 引用了不存在的原则: ' + b.principle)
}

// 脚本绑定
const boundaryLabels = new Set()
for (const mm of boundary.matchAll(/check\s+"([^"]+)"/g)) if (!mm[1].startsWith('$')) boundaryLabels.add(mm[1])
for (const mm of boundary.matchAll(/\[ OK \] ([^"\n$]+)"/g)) boundaryLabels.add(mm[1].trim())

const referenced = new Set()
let pending = 0
for (const b of blocks) {
  const bm = b.verify.match(/BOUNDARY\("([^"]+)"\)/)
  if (bm) {
    if (!boundaryLabels.has(bm[1])) fail.push(b.id + ' 引用的脚本检查不存在: ' + bm[1])
    if (referenced.has(bm[1])) fail.push('检查被多条条目重复引用: ' + bm[1])
    referenced.add(bm[1]); continue
  }
  const tm = b.verify.match(/TEST\("([^"]+)"\)/)
  if (tm) {
    const sp = (tm[1].match(/(docs\/tests\/scripts\/[\w.-]+\.js)/) || [])[1]
    if (sp && !fs.existsSync(path.join(root, sp))) fail.push(b.id + ' 引用的测试脚本不存在: ' + sp)
    continue
  }
  if (b.verify.startsWith('待纳管')) { pending++; continue }
  if (!b.verify.startsWith('人工')) fail.push(b.id + ' 校验字段无法识别: ' + b.verify)
}
for (const label of boundaryLabels) if (!referenced.has(label)) fail.push('脚本检查未被清单覆盖: ' + label)

// 人工确认记录
const confirmPath = path.join(root, 'docs/06-review/human-confirmations.md')
if (!fs.existsSync(confirmPath)) fail.push('缺少人工确认记录: docs/06-review/human-confirmations.md')
else {
  const conf = fs.readFileSync(confirmPath, 'utf-8')
  checkMeta(conf, '确认记录')
  for (const s of ['## 什么时候落到这里', '## 记录格式', '## 回填要求']) if (!conf.includes(s)) fail.push('确认记录 缺少章节: ' + s)
  const recs = [...conf.matchAll(/^\[编号\] (HC-\d{3})$/gm)]
  for (let i = 0; i < recs.length; i++) {
    const body = conf.slice(recs[i].index, i + 1 < recs.length ? recs[i + 1].index : conf.length)
    for (const field of ['日期', '原则', '位置', '为什么判不了', '需要回答', '答 Y 的结论', '答 N 的结论', '确认人', '确认结果', '回填去向', '状态']) {
      if (!new RegExp('^\\[' + field + '\\] \\S', 'm').test(body)) fail.push(recs[i][1] + ' 缺少字段: ' + field)
    }
    const pm = body.match(/^\[原则\] (P-\d{2})$/m)
    if (pm && !pIds.has(pm[1])) fail.push(recs[i][1] + ' 引用了不存在的原则: ' + pm[1])
    const st = (body.match(/^\[状态\] (.+)$/m) || [])[1]
    if (st && !['待确认', '已确认', '已回填'].includes(st.trim())) fail.push(recs[i][1] + ' 状态非法: ' + st)
    if (st && st.trim() === '已回填' && !/^\[回填去向\] .*(ARCH-\d{3}|原则)/m.test(body)) fail.push(recs[i][1] + ' 标为已回填但没有回填去向')
  }
  var confirmCount = recs.length
}

const orphanP = [...pIds].filter(id => !blocks.some(b => b.principle === id))
const manual = blocks.filter(b => b.verify.startsWith('人工')).length
console.log('原则: ' + pIds.size + ' | 清单: ' + blocks.length + ' | 脚本绑定: ' + referenced.size + ' | 待纳管: ' + pending + ' | 人工: ' + manual + ' | 人工确认记录: ' + (typeof confirmCount === 'number' ? confirmCount : 0))
if (orphanP.length) console.log('[INFO] 暂无实例的原则: ' + orphanP.join(', '))
for (const w of warn) console.log('[WARN] ' + w)
for (const f of fail) console.log('[FAIL] ' + f)
if (fail.length === 0) { console.log('[PASS] 评审体系自检通过'); process.exit(0) }
console.log('[FAIL] 共 ' + fail.length + ' 项'); process.exit(1)
