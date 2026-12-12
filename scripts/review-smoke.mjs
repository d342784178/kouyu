#!/usr/bin/env node
/**
 * 评审冒烟：验证「契约编号 → 边界脚本正则 → 实际命中」这条链路真的通。
 *
 * 只测契约中标为「脚本 → BOUNDARY(...)」的规则；人工判定项不在自动化范围，
 * 会单列出来，避免把"脚本没覆盖"误当成"没有风险"。
 *
 * 用法: node scripts/review-smoke.mjs [diff 文件]
 *   默认 docs/06-review/fixtures/violation.diff（比对期望）
 *   docs/06-review/fixtures/clean.diff 期望 0 命中
 *   其它 diff（例如 `git show HEAD -- src > x.diff`）只列命中，不比对期望
 * 退出码: 0 符合预期 / 1 有偏差
 */
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const contract = fs.readFileSync(path.join(root, 'docs/06-review/arch-review-checklist.md'), 'utf-8')
const boundary = fs.readFileSync(path.join(root, 'scripts/boundary-check.sh'), 'utf-8')
const expectedJson = JSON.parse(fs.readFileSync(path.join(root, 'docs/06-review/fixtures/expected-findings.json'), 'utf-8'))

const arg = process.argv[2]
const target = arg ? path.resolve(root, arg) : path.join(root, 'docs/06-review/fixtures/violation.diff')
const diff = fs.readFileSync(target, 'utf-8')

// boundary-check.sh 用的是 grep BRE：括号是字面量。转成 JS 正则时要补转义。
const breToJs = (p) => p.replace(/\\\|/g, '|').replace(/([()+?{}])/g, '\\$1')

// 解析 check("label", "pattern", roots...)
const checks = []
for (const mm of boundary.matchAll(/check\s+"([^"]+)"\s+"([^"]+)"\s+([^\n]+)/g)) {
  checks.push({ label: mm[1], pattern: mm[2], roots: mm[3].trim().split(/\s+/) })
}
checks.push({
  label: '消息模型唯一',
  pattern: '(export )?(interface|type) +(Message|ChatMessage|UiMessage|ConversationMessage|OpenTestMessage|PracticeMessage|CallTranscriptMessage)\\b',
  roots: ['src'],
})

// 契约 label → ARCH
const map = new Map()
for (const mm of contract.matchAll(/### (ARCH-\d{3})[\s\S]*?- 校验：脚本 → BOUNDARY\("([^"]+)"\)/g)) {
  map.set(mm[2], mm[1])
}

/**
 * 按文件切分 diff：只有「该文件在检查的扫描根内」时，才用这个文件的
 * 新增行去比对。只看整份 diff 的第一个文件名会把 A 文件的命中算到 B 文件头上。
 */
const sections = diff.split(/^diff --git /m).slice(1).map((s) => {
  const p = (s.match(/^\+\+\+ b\/(.+)$/m) || [])[1] || ''
  const added = s.split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1))
    // 注释里提到被禁 API 不是违规：真正的实现不可能藏在注释里。
    // 与 boundary-check 的差异只在这里：那边扫的是文件，注释行也会命中，
    // 但那种命中出现在 diff 评审里只会制造噪音。
    .filter((l) => {
      const t = l.trim()
      return !(t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('rem '))
    })
  return { path: p, added }
})
const inRoots = (roots, p) => roots.some((r) => p === r || p.startsWith(r + '/'))

const hits = []
const hitWhere = []
for (const c of checks) {
  const arch = map.get(c.label)
  if (!arch) continue
  let re
  try { re = new RegExp(breToJs(c.pattern)) } catch { continue }
  for (const sec of sections) {
    if (!sec.path || !inRoots(c.roots, sec.path)) continue
    const line = sec.added.find((l) => re.test(l))
    if (line) { hits.push(arch); hitWhere.push(arch + ' @ ' + sec.path); break }
  }
}

const base = path.basename(target)
const isFixture = base === 'violation.diff' || base === 'clean.diff'
console.log('文件: ' + path.relative(root, target))
console.log('脚本类命中: ' + (hits.join(', ') || '(无)'))
if (hitWhere.length) console.log('命中位置: ' + hitWhere.join(' | '))

if (!isFixture) {
  console.log('[INFO] 非样本 diff：只列脚本命中，不比对期望（样本才做 PASS/FAIL）')
  process.exit(0)
}

const expected = (base === 'clean.diff' ? expectedJson.clean : expectedJson.violation).map((x) => x.id)
const expectedScript = expected.filter((id) => {
  const i = contract.indexOf('### ' + id)
  return i >= 0 && contract.slice(i, i + 400).includes('BOUNDARY(')
})
const caught = expectedScript.filter((id) => hits.includes(id))
const missed = expectedScript.filter((id) => !hits.includes(id))
const extra = hits.filter((id) => !expected.includes(id))
const humanOnly = expected.filter((id) => !expectedScript.includes(id))

console.log('脚本类期望: ' + (expectedScript.join(', ') || '(无)'))
console.log('脚本类捕获: ' + (caught.join(', ') || '(无)'))
console.log('人工判定项(脚本不覆盖): ' + (humanOnly.join(', ') || '(无)'))

let bad = 0
if (missed.length) { console.log('[FAIL] 漏报: ' + missed.join(', ')); bad++ }
if (extra.length) { console.log('[FAIL] 误报: ' + extra.join(', ')); bad++ }
if (!bad) console.log('[PASS] 脚本链路一致：契约编号 ↔ 边界正则 ↔ 实际命中')
process.exit(bad ? 1 : 0)
