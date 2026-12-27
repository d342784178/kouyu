'use client'

/**
 * 对话流内核的 React 绑定（L1）：只做订阅，不另存一份状态。
 * snapshot 来自 runtime 的同一引用；AI 页所有消息/轮次/插件切片都从这里读。
 *
 * `plugins` 必须由调用方 memo 成稳定引用：同一实例重渲染复用同一 runtime；
 * 插件身份变化时按新插件集重建内核（旧 runtime 在 effect cleanup 中释放），
 * 对话状态从空开始。仅需读取最新配置的插件请用 getter（如 total: () => n），
 * 不要为了传新数值重建插件。
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { createDialogueFlow, type DialogueFlowRuntime } from './flow/runtime'
import type { DialogueFlowPlugin } from './flow/types'

function samePlugins<TData>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  a: readonly DialogueFlowPlugin<any, TData>[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  b: readonly DialogueFlowPlugin<any, TData>[],
): boolean {
  return a.length === b.length && a.every((plugin, index) => plugin === b[index])
}

export function useDialogueFlow<
  TSlices extends Record<string, unknown>,
  TData = unknown,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
>(plugins: readonly DialogueFlowPlugin<any, TData>[]): {
  snapshot: ReturnType<DialogueFlowRuntime<TSlices, TData>['getSnapshot']>
} & Omit<DialogueFlowRuntime<TSlices, TData>, 'subscribe'> {
  const runtimeRef = useRef<{
    runtime: DialogueFlowRuntime<TSlices, TData>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    plugins: readonly DialogueFlowPlugin<any, TData>[]
  } | null>(null)
  if (runtimeRef.current === null || !samePlugins(runtimeRef.current.plugins, plugins)) {
    runtimeRef.current = {
      runtime: createDialogueFlow<TSlices, TData>(plugins),
      plugins: [...plugins],
    }
  }
  const runtime = runtimeRef.current.runtime

  const snapshot = useSyncExternalStore(
    runtime.subscribe,
    runtime.getSnapshot,
    runtime.getSnapshot,
  )

  useEffect(() => {
    return () => {
      runtime.dispose()
    }
  }, [runtime])

  return useMemo(() => ({
    snapshot,
    getSnapshot: runtime.getSnapshot,
    appendAssistantMessage: runtime.appendAssistantMessage,
    beginTurn: runtime.beginTurn,
    patchAssistantDraft: runtime.patchAssistantDraft,
    patchMessage: runtime.patchMessage,
    abortTurn: runtime.abortTurn,
    commitTurn: runtime.commitTurn,
    undoFromTurn: runtime.undoFromTurn,
    dispose: runtime.dispose,
  }), [snapshot, runtime])
}
