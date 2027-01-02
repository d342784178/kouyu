import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { readMigrationFiles } from 'drizzle-orm/migrator'

const root = process.cwd()
const drizzleDir = path.join(root, 'drizzle')
const contractSql = fs.readFileSync(path.join(drizzleDir, '0010_i18n_contract.sql'), 'utf8')
const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta/_journal.json'), 'utf8')) as {
  version: string
  dialect: string
  entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }>
}
const migrations = readMigrationFiles({ migrationsFolder: drizzleDir })
// 按 0010 的 when 定位合同迁移，不依赖「最后一条」：0011_auth 等后续迁移会继续追加
const contract = migrations.find((migration) => migration.folderMillis === 1797070000000)!
const chunkCode = contract.sql.map((chunk) => chunk.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n').trim())
const guards = chunkCode.filter((code) => code.startsWith('DO $guard_'))
const firstGuard = chunkCode.findIndex((code) => code.startsWith('DO $guard_'))
const firstDdl = chunkCode.findIndex((code) => /^(ALTER|UPDATE|DELETE|DROP|CREATE|INSERT|TRUNCATE)\b/i.test(code))

describe('0010 i18n contract 迁移文本合同', () => {
  it('journal 未被误改：仍是 12 条、0009/0010 的 idx/tag/when/breakpoints 不变', () => {
    expect(journal.version).toBe('7')
    expect(journal.dialect).toBe('postgresql')
    expect(journal.entries.map(({ idx, tag, when, breakpoints }) => ({ idx, tag, when, breakpoints }))).toEqual([
      { idx: 0, tag: '0000_daffy_magneto', when: 1772283176419, breakpoints: true },
      { idx: 1, tag: '0001_drop_scene_tests', when: 1772283500000, breakpoints: true },
      { idx: 2, tag: '0002_vocab', when: 1797062000000, breakpoints: true },
      { idx: 3, tag: '0003_users', when: 1797063000000, breakpoints: true },
      { idx: 4, tag: '0004_scene_content_model', when: 1797064000000, breakpoints: true },
      { idx: 5, tag: '0005_practice_attempts_user', when: 1797065000000, breakpoints: true },
      { idx: 6, tag: '0006_dictionaries', when: 1797066000000, breakpoints: true },
      { idx: 7, tag: '0007_qa_language_resources', when: 1797067000000, breakpoints: true },
      { idx: 8, tag: '0008_drop_subscene_language_resources', when: 1797068000000, breakpoints: true },
      { idx: 9, tag: '0009_i18n_expand', when: 1797069000000, breakpoints: true },
      { idx: 10, tag: '0010_i18n_contract', when: 1797070000000, breakpoints: true },
      { idx: 11, tag: '0011_auth', when: 1797071000000, breakpoints: true },
      { idx: 12, tag: '0012_usage_admin', when: 1798800000000, breakpoints: true },
      { idx: 13, tag: '0013_user_quota', when: 1798801000000, breakpoints: true },
      { idx: 14, tag: '0014_quota_v2', when: 1798802000000, breakpoints: true },
    ])
  })

  it('真实 drizzle readMigrationFiles 按 statement-breakpoint 切分：0010 仍是 17 个非空 chunk 且 hash 覆盖整份文件', () => {
    expect(contract.folderMillis).toBe(1797070000000)
    expect(contract.hash).toBe(crypto.createHash('sha256').update(contractSql).digest('hex'))
    expect(contract.sql).toHaveLength(17)
    expect(contract.sql.every((chunk) => chunk.trim().length > 0)).toBe(true)
    expect(chunkCode.every((code) => code.length > 0)).toBe(true)
    // 每个 chunk 都必须是可独立交给 runner 的一条语句（DO 块或原 DDL/DML）。
    expect(chunkCode.filter((code) => code.startsWith('DO $guard_')).length).toBe(4)
    expect(chunkCode.filter((code) => code.startsWith('ALTER TABLE')).length).toBe(8)
    expect(chunkCode.filter((code) => code.startsWith('UPDATE ')).length).toBe(5)
    expect(chunkCode.every((code) => /;$/.test(code))).toBe(true)
  })

  it('4 个只读 DO preflight guard 全部位于第一个破坏性 DDL 之前，失败即 RAISE 中止', () => {
    expect(firstGuard).toBe(0)
    expect(firstDdl).toBe(guards.length)
    expect(guards).toHaveLength(4)
    expect(chunkCode.slice(0, firstDdl).every((code) => code.startsWith('DO $guard_'))).toBe(true)
    for (const code of guards) {
      expect(code).toMatch(/^DO \$guard_[a-z]+\$/)
      expect(code).toContain('RAISE EXCEPTION')
      expect(code).toMatch(/USING|RAISE EXCEPTION/) // RAISE EXCEPTION 末尾使用默认或显式 ERRCODE
      expect(code).not.toMatch(/\b(ALTER\s+TABLE|DROP\s+COLUMN|RENAME\s+COLUMN|UPDATE\s+[a-z_]+|DELETE\s+FROM|INSERT\s+INTO|TRUNCATE|CREATE\s+TABLE)\b/i)
      expect(code).not.toMatch(/\bEXCEPTION\s+WHEN\b/i)
    }
    // 不允许在文件内自行写事务控制：drizzle-kit 已在外层包事务。
    expect(chunkCode.join('\n')).not.toMatch(/^(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)\s*;/im)
    expect(chunkCode.join('\n')).not.toMatch(/\b(COMMIT|ROLLBACK)\s*;/i)
  })

  it('schema guard 在 DDL 前校验 0009/前置列存在且未处于已收口状态', () => {
    const schemaGuard = guards[0]
    expect(schemaGuard).toContain("to_regclass('content_localizations') IS NULL")
    for (const [table, column] of [
      ['qa_pairs', 'learning_goal'], ['qa_pairs', 'trigger_text_cn'], ['qa_pairs', 'scenario_hint_cn'],
      ['qa_pairs', 'scenario_hint'], ['qa_pairs', 'usage_note'], ['qa_pairs', 'follow_ups'], ['qa_pairs', 'alternatives'], ['qa_pairs', 'vocabulary'],
      ['practice_questions', 'content'], ['phrases', 'chinese'], ['phrase_examples', 'chinese'],
      ['vocabulary', 'definition'], ['vocabulary', 'translation'], ['vocabulary', 'examples'],
      ['dictionaries', 'zh'], ['dictionaries', 'en'],
    ]) {
      expect(schemaGuard).toContain(`('${table}', '${column}')`)
    }
    expect(schemaGuard).toContain("a.attname = 'label'")
    expect(schemaGuard).toMatch(/dictionaries\.label already exists/)
  })

  it('canonical guard 在 SET NOT NULL / RENAME 前校验 learning_goal、definition、en 及 qa 英文支持字段', () => {
    const canonicalGuard = guards[1]
    expect(canonicalGuard).toMatch(/qa_pairs\.learning_goal has % NULL\/blank/)
    expect(canonicalGuard).toMatch(/vocabulary\.definition has % NULL\/blank/)
    expect(canonicalGuard).toMatch(/dictionaries\.en has % NULL\/blank/)
    expect(canonicalGuard).toMatch(/trigger_text, scenario_hint or usage_note/)
    expect(canonicalGuard).toContain('btrim(learning_goal) =')
    expect(canonicalGuard).toContain('btrim(definition) =')
    expect(canonicalGuard).toContain('btrim(en) =')
  })

  it('overlay guard 在删旧列/旧键前要求每个 canonical 实体都有可用的 published zh overlay', () => {
    const overlayGuard = guards[2]
    for (const entityType of ['topic', 'scene', 'sub_scene', 'qa_pair', 'practice_question', 'phrase', 'phrase_example', 'vocabulary', 'dictionary']) {
      expect(overlayGuard).toContain(`'${entityType}'`)
    }
    expect(overlayGuard).toContain("(type || ':' || key)")
    expect(overlayGuard).toContain("cl.locale = 'zh'")
    expect(overlayGuard).toContain("cl.status = 'published'")
    expect(overlayGuard).toContain("cl.hash_version = 'v1'")
    expect(overlayGuard).toContain('btrim(cl.source_hash)')
    expect(overlayGuard).toContain("jsonb_typeof(payload) IS DISTINCT FROM 'object'")
    // 只证明存在可用的已发布行，不冒充重算哈希。
    expect(overlayGuard).not.toMatch(/sha256|digest\(/i)
  })

  it('jsonb guard 在 UPDATE 清理旧键前校验数组/元素形状、canonical 目标字段与稳定唯一 id', () => {
    const jsonGuard = guards[3]
    for (const token of ['follow_ups', 'alternatives', 'vocabulary', 'intentOptions', 'examples', "'isCorrect'", "'text'", "'level'", "'basic', 'natural', 'polite'"]) {
      expect(jsonGuard).toContain(token)
    }
    expect(jsonGuard).toContain("jsonb_typeof(follow_ups) IS DISTINCT FROM 'array'")
    expect(jsonGuard).toContain("jsonb_typeof(alternatives) IS DISTINCT FROM 'array'")
    expect(jsonGuard).toContain("jsonb_typeof(vocabulary) IS DISTINCT FROM 'array'")
    expect(jsonGuard).toContain("jsonb_typeof(content) IS DISTINCT FROM 'object'")
    expect(jsonGuard).toContain("jsonb_typeof(p.content -> 'intentOptions') IS DISTINCT FROM 'array'")
    expect(jsonGuard).toContain("jsonb_typeof(examples) IS DISTINCT FROM 'array'")
    expect(jsonGuard).toContain("jsonb_typeof(t.elem -> 'id') IS DISTINCT FROM 'string'")
    expect(jsonGuard).toMatch(/duplicate .* ids|duplicate element ids|duplicate option ids/)
    expect(jsonGuard).toContain("p.content ? 'speakerTextCn' AND COALESCE(btrim(p.content ->> 'speakerText'), '') = ''")
    expect(jsonGuard).toContain("p.content ? 'intentCn' AND COALESCE(btrim(p.content ->> 'intent'), '') = ''")
    expect(jsonGuard).toContain("btrim(t.elem ->> 'en') = ''")
  })

  it('保护之后保留原收口顺序：先收紧/改名，再删旧列，最后清理 JSONB 旧键', () => {
    const afterGuards = chunkCode.slice(firstDdl)
    const positions = [
      'ALTER TABLE qa_pairs ALTER COLUMN learning_goal SET NOT NULL;',
      'ALTER TABLE vocabulary ALTER COLUMN definition SET NOT NULL;',
      'ALTER TABLE dictionaries RENAME COLUMN en TO label;',
      'ALTER TABLE dictionaries DROP COLUMN zh;',
      'ALTER TABLE qa_pairs DROP COLUMN trigger_text_cn, DROP COLUMN scenario_hint_cn;',
      'ALTER TABLE phrases DROP COLUMN chinese;',
      'ALTER TABLE phrase_examples DROP COLUMN chinese;',
      'ALTER TABLE vocabulary DROP COLUMN translation;',
    ]
    let last = -1
    for (const statement of positions) {
      const index = afterGuards.indexOf(statement)
      expect(index, statement).toBeGreaterThan(last)
      last = index
    }
    expect(afterGuards[0]).toBe('ALTER TABLE qa_pairs ALTER COLUMN learning_goal SET NOT NULL;')
    expect(afterGuards.filter((code) => code.startsWith('UPDATE ')).length).toBe(5)
    expect(afterGuards.at(-1)).toContain("WHERE jsonb_typeof(examples) = 'array'")
    // 不使用幂等 DROP IF EXISTS 掩盖半迁移：删列/改名保留严格形态，由 guard 先行判定。
    expect(afterGuards.join('\n')).not.toMatch(/DROP COLUMN IF EXISTS|RENAME COLUMN IF EXISTS|ADD COLUMN IF NOT EXISTS/i)
  })

  it('非事务执行器在读取环境变量/连接数据库之前硬拒绝 0010', () => {
    const runner = path.join(root, 'scripts/apply-migration.mjs')
    const result = spawnSync(process.execPath, [runner, 'drizzle/0010_i18n_contract.sql'], {
      cwd: root,
      encoding: 'utf8',
      // 即使进程环境里没有数据库地址也要命中专用拒绝分支，而不是先报缺 DATABASE_URL。
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'DATABASE_URL')),
    })
    expect(result.status).toBe(1)
    expect(result.signal).toBeNull()
    expect(result.stderr).toContain('拒绝执行 0010_i18n_contract.sql')
    expect(result.stderr).toContain('pnpm db:migrate')
    expect(result.stdout).not.toContain('执行')
    const guardAt = fs.readFileSync(runner, 'utf8').indexOf("path.basename(file) === '0010_i18n_contract.sql'")
    const envAt = fs.readFileSync(runner, 'utf8').indexOf('\nloadEnv()')
    expect(guardAt).toBeGreaterThan(0)
    expect(guardAt).toBeLessThan(envAt)
  })
})
