#!/usr/bin/env node
// 通用手写迁移执行器（0004 起手写 SQL 的官方入口，随仓库入库）
// 用法：node scripts/apply-migration.mjs drizzle/0006_dictionaries.sql
//       node scripts/apply-migration.mjs drizzle/0006_dictionaries.down.sql
//       （也兼容 pnpm db:migrate:file -- <file>：开头的 '--' 会被忽略）
//
// 约定：
// - 一个文件里的多条语句用 drizzle 的 --> statement-breakpoint 分隔；
// - 逐条 sql.query 执行（neon-http 不支持多语句与交互式事务），失败即退出 1；
// - DATABASE_URL 优先取进程环境，否则读取项目根的 .env.local。
// 为什么不放 .temp：迁移命令必须可被下一个人直接执行，.temp 在 .gitignore 里。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { neon } from '@neondatabase/serverless'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

function loadEnv() {
  if (process.env.DATABASE_URL) return
  const envFile = path.join(root, '.env.local')
  if (!fs.existsSync(envFile)) return
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const i = t.indexOf('=')
    if (i < 0) continue
    const k = t.slice(0, i).trim()
    let v = t.slice(i + 1).trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    if (!process.env[k]) process.env[k] = v
  }
}

// pnpm run <script> -- <arg> 会把 '--' 原样传给脚本，这里跳过它再取文件参数
const args = process.argv.slice(2).filter((a, idx) => !(idx === 0 && a === '--'))
const fileArg = args[0]
if (!fileArg) {
  console.error('用法: node scripts/apply-migration.mjs <drizzle/xxxx.sql>（或 pnpm db:migrate:file -- <file>）')
  process.exit(1)
}
const file = path.isAbsolute(fileArg) ? fileArg : path.resolve(root, fileArg)
if (!fs.existsSync(file)) {
  console.error('[apply-migration] 文件不存在:', file)
  process.exit(1)
}

// 0010 会在一次收口里删旧列并清理 JSONB 译文键。本执行器走 neon-http，
// 逐条自动提交且不写 drizzle 迁移账本：后续任一语句失败都无法回滚。
// 拒绝必须在 loadEnv / 建立连接之前，保证误调用不会碰到数据库。
if (path.basename(file) === '0010_i18n_contract.sql') {
  console.error('[apply-migration] 拒绝执行 0010_i18n_contract.sql：该迁移必须在单一事务中运行并写入迁移账本。')
  console.error('[apply-migration] 请先核对 drizzle.__drizzle_migrations，仅让 0010 待执行，再使用 pnpm db:migrate（drizzle-kit migrate）。')
  process.exit(1)
}

loadEnv()
if (!process.env.DATABASE_URL) {
  console.error('[apply-migration] DATABASE_URL 未设置（进程环境与 .env.local 都没有）')
  process.exit(1)
}

const statements = fs
  .readFileSync(file, 'utf8')
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter(Boolean)

if (statements.length === 0) {
  console.error('[apply-migration] 文件里没有可执行语句:', file)
  process.exit(1)
}

const sql = neon(process.env.DATABASE_URL)
console.log('[apply-migration] 执行', path.relative(root, file), '共', statements.length, '条语句')

// i 提到循环外：失败时 catch 需要报告「第几条失败」，块级作用域的 i 在 catch 里不可见
let i = 0
let failed = false
try {
  for (; i < statements.length; i += 1) {
    await sql.query(statements[i])
    console.log('  [' + (i + 1) + '/' + statements.length + '] OK')
  }
} catch (error) {
  failed = true
  // 不用 process.exit(1)：Windows 管道下会截断尚未刷出的 stderr，导致「不回滚」提示丢失
  process.exitCode = 1
  console.error('[apply-migration] 第 ' + (i + 1) + ' 条失败:', error)
  console.error('[apply-migration] 已执行的前序语句不会回滚（neon-http 无交互式事务），请先核实库状态再重试')
}
if (!failed) console.log('[apply-migration] DONE:', path.relative(root, file))
