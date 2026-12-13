/**
 * parseReplyIntent 的闸门：解析失败一律 null（服务端转 502），
 * 绝不兜底造空摘要——那会把"没分析出来"伪装成"他什么都没等"。
 */
import { describe, it, expect } from 'vitest'
import {
  ANGLE_LABEL,
  buildReplyIntentJsonShape,
  buildReplyIntentSystemPrompt,
  parseReplyIntent,
} from '@/lib/chat/reply-intent'

const VALID = {
  aiTranslation: '您要订房吗？',
  summary: { tag: '是非问句', line: '他在等你确认要不要订房。潜台词：先探你的意向。' },
  angles: [
    {
      key: 'direct',
      examples: [
        { text: "Yes, I'd like to book a room.", translation: '是的，我想订一间房。' },
        { text: "That's exactly what I need.", translation: '这正是我需要的。' },
      ],
    },
    { key: 'confirm', examples: [{ text: 'Do you mean a room for tonight?', translation: '你是指今晚的房间吗？' }] },
    {
      key: 'expand',
      examples: [{ text: 'Yes, a single room for two nights, please.', translation: '是的，单人间住两晚。' }],
    },
  ],
}

describe('ANGLE_LABEL 四键齐全', () => {
  it('direct / confirm / expand / followup 都有中文标题与副标', () => {
    expect(Object.keys(ANGLE_LABEL).sort()).toEqual(['confirm', 'direct', 'expand', 'followup'])
    for (const { title, hint } of Object.values(ANGLE_LABEL)) {
      expect(title.length).toBeGreaterThan(0)
      expect(hint.length).toBeGreaterThan(0)
    }
  })
})

describe('parseReplyIntent 解析闸门', () => {
  it('合法返回 → 结构完整，title/hint 由 ANGLE_LABEL 回填', () => {
    const parsed = parseReplyIntent(JSON.stringify(VALID))
    expect(parsed).not.toBeNull()
    expect(parsed!.summary.tag).toBe('是非问句')
    expect(parsed!.angles).toHaveLength(3)
    expect(parsed!.angles[0]).toMatchObject({
      key: 'direct',
      title: ANGLE_LABEL.direct.title,
      hint: ANGLE_LABEL.direct.hint,
    })
  })

  it('缺 summary → null', () => {
    expect(parseReplyIntent(JSON.stringify({ angles: VALID.angles }))).toBeNull()
  })

  it('angles 少于 2 组 → null（只给一组等于没给选择）', () => {
    const one = { ...VALID, angles: VALID.angles.slice(0, 1) }
    expect(parseReplyIntent(JSON.stringify(one))).toBeNull()
  })

  it('非 JSON → null', () => {
    expect(parseReplyIntent('抱歉，我无法分析这条回复')).toBeNull()
  })

  it('未知 key 的组被丢弃，剩下两组合法仍通过', () => {
    const mixed = { ...VALID, angles: [...VALID.angles, { key: 'sidetrack', examples: ['whatever'] }] }
    const parsed = parseReplyIntent(JSON.stringify(mixed))
    expect(parsed).not.toBeNull()
    expect(parsed!.angles.map((a) => a.key)).not.toContain('sidetrack' as never)
    expect(parsed!.angles).toHaveLength(3)
  })

  it('未知 key 淘汰后不足 2 组 → null', () => {
    const bad = { ...VALID, angles: [{ key: 'nope', examples: ['x'] }, ...VALID.angles.slice(0, 1)] }
    expect(parseReplyIntent(JSON.stringify(bad))).toBeNull()
  })

  it('examples 截断到 3 句、剔除空句', () => {
    const many = {
      ...VALID,
      angles: [
        {
          key: 'direct',
          examples: [
            { text: ' one ', translation: ' 一 ' },
            { text: '  ', translation: '空句被剔除' },
            { text: 'two' },
            { text: 'three' },
            { text: 'four' },
          ],
        },
        { key: 'confirm', examples: [{ text: 'ok?' }] },
      ],
    }
    const parsed = parseReplyIntent(JSON.stringify(many))
    expect(parsed!.angles[0].examples).toEqual([
      { text: 'one', translation: '一' },
      // 缺 translation 的句子保留、译文留空：能复制能朗读，只是少一行中文。
      { text: 'two', translation: '' },
      { text: 'three', translation: '' },
    ])
  })

  it('旧形状（examples 是纯字符串）仍可用，译文留空', () => {
    const legacy = {
      ...VALID,
      angles: [
        { key: 'direct', examples: ['Yes, please.'] },
        { key: 'confirm', examples: ['Tonight?'] },
      ],
    }
    const parsed = parseReplyIntent(JSON.stringify(legacy))
    expect(parsed!.angles[0].examples).toEqual([{ text: 'Yes, please.', translation: '' }])
  })

  it('aiTranslation 缺失不算失败（摘要与建议仍完整）', () => {
    const noTranslation = { ...VALID, aiTranslation: undefined }
    const parsed = parseReplyIntent(JSON.stringify(noTranslation))
    expect(parsed).not.toBeNull()
    expect(parsed!.aiTranslation).toBe('')
  })

  it('aiTranslation 超长被截断', () => {
    const long = { ...VALID, aiTranslation: '译'.repeat(500) }
    expect(parseReplyIntent(JSON.stringify(long))!.aiTranslation).toHaveLength(300)
  })

  it('summary 空白 → null', () => {
    const blank = { ...VALID, summary: { tag: '  ', line: 'x' } }
    expect(parseReplyIntent(JSON.stringify(blank))).toBeNull()
  })

  it('summary 超长被截断（闸门对空很严，对超长也要有上限）', () => {
    const long = { ...VALID, summary: { tag: '标'.repeat(80), line: '潜'.repeat(400) } }
    const parsed = parseReplyIntent(JSON.stringify(long))
    expect(parsed!.summary.tag).toHaveLength(40)
    expect(parsed!.summary.line).toHaveLength(200)
  })
})

describe('prompt 构建', () => {
  it('system prompt 含四角度指令与硬约束', () => {
    const prompt = buildReplyIntentSystemPrompt({ sceneContext: '酒店前台', userRole: '顾客' })
    expect(prompt).toContain('direct / confirm / expand / followup')
    expect(prompt).toContain('策略差异')
    expect(prompt).toContain('绝不编造')
    expect(prompt).toContain('顾客')
  })

  it('缺身份时兜底通用口语口径，不硬编角色', () => {
    const prompt = buildReplyIntentSystemPrompt({})
    expect(prompt).toContain('未指定双方身份')
    expect(prompt).not.toContain('（未指定）；AI')
  })

  it('JSON shape 示例给满四组（只列三组时模型会照抄、followup 永远不被选中）', () => {
    const shape = buildReplyIntentJsonShape()
    expect(shape).toContain('"key": "direct"')
    expect(shape).toContain('"key": "confirm"')
    expect(shape).toContain('"key": "expand"')
    expect(shape).toContain('"key": "followup"')
    expect(shape).toContain('选 3 个')
    // 两句都要中文：只写 text 时面板会退化成「一串英文 + 一行空白」。
    expect(shape).toContain('"translation"')
    expect(shape).toContain('"aiTranslation"')
  })
})
