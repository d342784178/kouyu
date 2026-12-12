/**
 * MessageList 的装配不变量（node 环境，不需要 DOM）：
 * 角色分派、流式光标门、userActions 只作用于用户分支、动作属性包原样展开。
 * 这些若只存在于 JSX 里，就只能靠 E2E 证明；抽成 buildMessageRenderers 后可直接断言。
 */
import { describe, it, expect, vi } from 'vitest'
import { buildMessageRenderers } from '@/components/chat/stage/MessageList'
import { AiMessage, UserMessage } from '@/components/chat/message'
import type { MessageActionsApi } from '@/lib/chat/useMessageActions'
import type { UiMessage } from '@/lib/chat/types'

const makeMessage = (id: string, role: 'assistant' | 'user'): UiMessage =>
  ({ id, role, text: 'hello' }) as UiMessage

function makeActions(overrides: Partial<MessageActionsApi> = {}): MessageActionsApi {
  return {
    aiActionProps: () => ({
      intentState: 'idle',
      onTranslate: () => {},
      translating: true,
    }),
    userActionProps: () => ({
      analysisState: 'idle',
      onPlayRecording: () => {},
      playingRecording: false,
    }),
    ...overrides,
  } as unknown as MessageActionsApi
}

describe('buildMessageRenderers', () => {
  it('只有 streamingId 命中的那条挂光标，历史消息不挂', () => {
    const renderers = buildMessageRenderers({
      actions: makeActions(),
      isStreaming: true,
      streamingId: 'a1',
      onReplay: () => {},
    })
    expect((renderers.assistant(makeMessage('a1', 'assistant')) as any).props.isStreaming).toBe(true)
    expect((renderers.assistant(makeMessage('a2', 'assistant')) as any).props.isStreaming).toBe(false)
  })

  it('只传 streamingId、不传 streaming/isStreaming 时光标为 false：两条输入是合取', () => {
    const renderers = buildMessageRenderers({
      actions: makeActions(),
      streamingId: 'a1',
      onReplay: () => {},
    })
    expect((renderers.assistant(makeMessage('a1', 'assistant')) as any).props.isStreaming).toBe(false)
  })

  it('AI 分支不消费 userActions，用户分支才调用', () => {
    const userActions = vi.fn(() => 'extra')
    const renderers = buildMessageRenderers({
      actions: makeActions(),
      onReplay: () => {},
      userActions,
    })
    renderers.assistant(makeMessage('a1', 'assistant'))
    expect(userActions).not.toHaveBeenCalled()
    const userEl = renderers.user(makeMessage('u1', 'user')) as any
    expect(userEl.type).toBe(UserMessage)
    expect(userEl.props.actions).toBe('extra')
    expect(userActions).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }))
  })

  it('重听三态与动作属性包原样展开', () => {
    const renderers = buildMessageRenderers({
      actions: makeActions(),
      playingId: 'a1',
      loadingId: 'a1',
      onReplay: () => {},
    })
    const el = renderers.assistant(makeMessage('a1', 'assistant')) as any
    expect(el.type).toBe(AiMessage)
    expect(el.props.replayState).toBe('playing')
    expect(el.props.translating).toBe(true)
    expect(el.props.intentState).toBe('idle')
  })
})
