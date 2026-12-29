/**
 * parseReplyIntent 的闸门：解析失败一律 null（服务端转 502），
 * 绝不兜底造空摘要——那会把"没分析出来"伪装成"他什么都没等"。
 */
import { describe, it, expect } from 'vitest'
import {
  REPLY_ANGLE_KEYS,
  buildReplyIntentJsonShape,
  buildReplyIntentSystemPrompt,
  parseReplyIntent,
} from '@/lib/chat/reply-intent'
import { replyIntentT } from '../../helpers/catalog-translator'

const parseZh = (raw: string) => parseReplyIntent(raw, replyIntentT.zh)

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

describe('回复角度文案来自目录', () => {
  it('四个固定 key 在中文、英文目录都有标题与副标', () => {
    expect([...REPLY_ANGLE_KEYS].sort()).toEqual(['confirm', 'direct', 'expand', 'followup'])
    for (const locale of [replyIntentT.zh, replyIntentT.en]) {
      for (const key of REPLY_ANGLE_KEYS) {
        expect(locale(`angles.${key}.title`)).not.toBe(`angles.${key}.title`)
        expect(locale(`angles.${key}.hint`)).not.toBe(`angles.${key}.hint`)
      }
    }
    expect(replyIntentT.en('angles.direct.title')).toBe('Answer directly')
  })
})

describe('parseReplyIntent 解析闸门', () => {
  it('合法返回 → 结构完整，title/hint 按调用方目录回填', () => {
    const parsed = parseZh(JSON.stringify(VALID))
    expect(parsed).not.toBeNull()
    expect(parsed!.summary.tag).toBe('是非问句')
    expect(parsed!.angles).toHaveLength(3)
    expect(parsed!.angles[0]).toMatchObject({
      key: 'direct',
      title: replyIntentT.zh('angles.direct.title'),
      hint: replyIntentT.zh('angles.direct.hint'),
    })
  })

  it('缺 summary → null', () => {
    expect(parseZh(JSON.stringify({ angles: VALID.angles }))).toBeNull()
  })

  it('angles 少于 2 组 → null（只给一组等于没给选择）', () => {
    const one = { ...VALID, angles: VALID.angles.slice(0, 1) }
    expect(parseZh(JSON.stringify(one))).toBeNull()
  })

  it('非 JSON → null', () => {
    expect(parseZh('抱歉，我无法分析这条回复')).toBeNull()
  })

  it('未知 key 的组被丢弃，剩下两组合法仍通过', () => {
    const mixed = { ...VALID, angles: [...VALID.angles, { key: 'sidetrack', examples: ['whatever'] }] }
    const parsed = parseZh(JSON.stringify(mixed))
    expect(parsed).not.toBeNull()
    expect(parsed!.angles.map((a) => a.key)).not.toContain('sidetrack' as never)
    expect(parsed!.angles).toHaveLength(3)
  })

  it('未知 key 淘汰后不足 2 组 → null', () => {
    const bad = { ...VALID, angles: [{ key: 'nope', examples: ['x'] }, ...VALID.angles.slice(0, 1)] }
    expect(parseZh(JSON.stringify(bad))).toBeNull()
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
    const parsed = parseZh(JSON.stringify(many))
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
    const parsed = parseZh(JSON.stringify(legacy))
    expect(parsed!.angles[0].examples).toEqual([{ text: 'Yes, please.', translation: '' }])
  })

  it('aiTranslation 缺失不算失败（摘要与建议仍完整）', () => {
    const noTranslation = { ...VALID, aiTranslation: undefined }
    const parsed = parseZh(JSON.stringify(noTranslation))
    expect(parsed).not.toBeNull()
    expect(parsed!.aiTranslation).toBe('')
  })

  it('aiTranslation 超长被截断', () => {
    const long = { ...VALID, aiTranslation: '译'.repeat(500) }
    expect(parseZh(JSON.stringify(long))!.aiTranslation).toHaveLength(300)
  })

  it('summary 空白 → null', () => {
    const blank = { ...VALID, summary: { tag: '  ', line: 'x' } }
    expect(parseZh(JSON.stringify(blank))).toBeNull()
  })

  it('summary 超长被截断（闸门对空很严，对超长也要有上限）', () => {
    const long = { ...VALID, summary: { tag: '标'.repeat(80), line: '潜'.repeat(400) } }
    const parsed = parseZh(JSON.stringify(long))
    expect(parsed!.summary.tag).toHaveLength(40)
    expect(parsed!.summary.line).toHaveLength(200)
  })
})

describe('prompt 构建', () => {
  it('system prompt 含四角度指令、英文输出与硬约束', () => {
    const prompt = buildReplyIntentSystemPrompt({ sceneContext: '酒店前台', userRole: '顾客' })
    expect(prompt).toContain('direct / confirm / expand / followup')
    expect(prompt).toContain('differ in communicative strategy, not just wording')
    expect(prompt).toContain('Do not invent details')
    expect(prompt).toContain('Learner role: 顾客')
    expect(prompt).toContain('short intent label in English')
    expect(prompt).toContain('explanatory note in English')
    expect(prompt).not.toContain('Simplified Chinese')
    expect(prompt).toContain('aiTranslation: empty string')
  })

  it('非英语界面由注册表指定解释字段语言，英语例句仍是练习目标', () => {
    const zh = buildReplyIntentSystemPrompt({ sceneContext: '酒店前台', userRole: '顾客' }, 'zh')
    expect(zh).toContain('into Simplified Chinese')
    expect(zh).toContain('in Simplified Chinese')
    expect(zh).toContain('Each has 2-3 natural English replies')
    expect(zh).toContain('Only English example text is the target practice sentence')
    expect(zh).toContain('a natural one-sentence translation')
    const zhShape = buildReplyIntentJsonShape('zh')
    expect(zhShape).toContain('Every explanatory string')
    expect(zhShape).toContain('Simplified Chinese')
  })

  it('缺身份时兜底通用口语口径，不硬编角色', () => {
    const prompt = buildReplyIntentSystemPrompt({})
    expect(prompt).toContain('Roles are unspecified')
    expect(prompt).not.toContain('unspecified). AI partner role: unspecified')
  })

  it('JSON shape 示例给满四组（只列三组时模型会照抄、followup 永远不被选中）', () => {
    const shape = buildReplyIntentJsonShape()
    expect(shape).toContain('"key": "direct"')
    expect(shape).toContain('"key": "confirm"')
    expect(shape).toContain('"key": "expand"')
    expect(shape).toContain('"key": "followup"')
    expect(shape).toContain('Return exactly 3 distinct angles')
    // 两句都要有：只写 text 时面板会退化成「一串英文 + 一行空白」。
    expect(shape).toContain('"translation"')
    expect(shape).toContain('"aiTranslation"')
  })

  it('默认解析使用英文目录，不依赖请求上下文或语言分支', () => {
    const parsed = parseReplyIntent(JSON.stringify(VALID))
    expect(parsed!.angles[0].title).toBe('Answer directly')
  })
})
