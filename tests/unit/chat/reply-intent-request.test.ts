/**
 * buildReplyIntentRequest 是请求组装唯一真源（B1 blocker 的修法）：
 * 页面只传全量会话 + 目标 id + 身份上下文，窗口与角色名格式都收敛在这里。
 * 两条最容易回潮的约束用单测钉死：窗口两端保留、history 不含 target 自己。
 */
import { describe, it, expect } from 'vitest'
import { buildReplyIntentRequest } from '@/lib/chat/reply-intent'

function msg(id: string, role: string, content: string) {
  return { id, role, content }
}

// 超过 recent(8) + keepLeading(1) 的长度，才能真正触发截断分支。
const LONG_SESSION = [
  msg('m1', 'assistant', '你好，我是前台，可以帮你订房。'),
  ...Array.from({ length: 12 }, (_, i) =>
    i % 2 === 0
      ? msg('u' + i, 'user', '我要订房 ' + i)
      : msg('a' + i, 'assistant', '好的，第 ' + i + ' 间'),
  ),
  msg('target', 'assistant', 'Do you want a single room or a double room?'),
]

describe('buildReplyIntentRequest 窗口与截取', () => {
  it('窗口两端保留：开场白（带身份）在场，尾部最近消息也在', () => {
    const req = buildReplyIntentRequest({
      messages: LONG_SESSION,
      targetId: 'target',
      context: {},
    })
    expect(req).not.toBeNull()
    expect(req!.history[0].content).toContain('我是前台')
    expect(req!.history[req!.history.length - 1].content).toContain('第 11 间')
    expect(req!.history.length).toBeLessThan(LONG_SESSION.length)
  })

  it('history 不含 target 自己（它作为 aiText 单独传）', () => {
    const req = buildReplyIntentRequest({ messages: LONG_SESSION, targetId: 'target', context: {} })
    expect(req!.aiText).toBe('Do you want a single room or a double room?')
    expect(req!.history.some((m) => m.content === req!.aiText)).toBe(false)
  })

  it('target 不存在 → null', () => {
    expect(
      buildReplyIntentRequest({ messages: LONG_SESSION, targetId: 'ghost', context: {} }),
    ).toBeNull()
  })

  it('非 assistant 消息 → null', () => {
    expect(
      buildReplyIntentRequest({ messages: LONG_SESSION, targetId: 'u0', context: {} }),
    ).toBeNull()
  })

  it('空内容的 AI 消息 → null（没有可分析的对象）', () => {
    const messages = [msg('x', 'assistant', '   ')]
    expect(buildReplyIntentRequest({ messages, targetId: 'x', context: {} })).toBeNull()
  })

  it('context 五字段透传', () => {
    const req = buildReplyIntentRequest({
      messages: LONG_SESSION,
      targetId: 'target',
      context: {
        sceneContext: '酒店前台',
        userRole: '顾客',
        aiRole: '前台',
        dialogueGoal: '订一间大床房',
        difficultyLevel: 'hard',
      },
    })
    expect(req).toMatchObject({
      sceneContext: '酒店前台',
      userRole: '顾客',
      aiRole: '前台',
      dialogueGoal: '订一间大床房',
      difficultyLevel: 'hard',
    })
  })

  it('短会话不截断：全部历史原样进入', () => {
    const messages = [msg('m1', 'assistant', 'hi'), msg('m2', 'user', 'hello'), msg('t', 'assistant', 'bye?')]
    const req = buildReplyIntentRequest({ messages, targetId: 't', context: {} })
    expect(req!.history).toHaveLength(2)
  })
})
