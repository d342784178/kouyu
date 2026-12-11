'use client'

import { useCallback, useSyncExternalStore } from 'react'
import type { ConversationStore } from './conversation-store'

/**
 * useConversationStore —— 把 ConversationStore 接进 React。
 *
 * 快照的稳定性由 store 保证（未变更时返回同一引用），
 * 服务端渲染没有写入，因此 getServerSnapshot 与 getSnapshot 返回同一初始快照。
 */
export function useConversationStore(store: ConversationStore) {
  const getSnapshot = useCallback(() => store.snapshot(), [store])
  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribe(onStoreChange),
    [store],
  )

  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  return {
    snapshot,
    appendUser: store.appendUser,
    appendAssistant: store.appendAssistant,
    patch: store.patch,
    reset: store.reset,
    historyForLLM: store.historyForLLM,
    roundForRequest: store.roundForRequest,
    peekLastTurn: store.peekLastTurn,
    removeLastTurn: store.removeLastTurn,
  }
}

export type UseConversationStoreResult = ReturnType<typeof useConversationStore>
