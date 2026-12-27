/**
 * 对话流插件注册表：只做顺序、唯一性与字段校验，不执行副作用。
 * 规则在第一轮提交前暴露（fail fast），而不是等到用户已经说完一句才报错。
 */
import type { DialogueFlowPlugin } from './types'

export interface DialogueFlowRegistry<TData> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly plugins: readonly DialogueFlowPlugin<any, TData>[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly byId: ReadonlyMap<string, DialogueFlowPlugin<any, TData>>
}

export function createDialogueFlowRegistry<TData>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  plugins: readonly DialogueFlowPlugin<any, TData>[],
): DialogueFlowRegistry<TData> {
  const ids = new Set<string>()
  for (const plugin of plugins) {
    if (!plugin || typeof plugin.id !== 'string' || plugin.id.trim() === '') {
      throw new Error('dialogue-flow: 插件 id 必须是非空字符串')
    }
    if (ids.has(plugin.id)) {
      throw new Error(`dialogue-flow: 插件 id 重复：${plugin.id}`)
    }
    if (typeof plugin.order !== 'number' || !Number.isFinite(plugin.order)) {
      throw new Error(`dialogue-flow: 插件 ${plugin.id} 的 order 必须是有限数字`)
    }
    if (typeof plugin.createInitialState !== 'function' || typeof plugin.reduce !== 'function') {
      throw new Error(`dialogue-flow: 插件 ${plugin.id} 必须实现 createInitialState 与 reduce`)
    }
    ids.add(plugin.id)
  }

  const sorted = plugins
    .map((plugin, index) => ({ plugin, index }))
    .sort((a, b) => (a.plugin.order - b.plugin.order) || (a.index - b.index))
    .map(({ plugin }) => plugin)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const byId = new Map<string, DialogueFlowPlugin<any, TData>>()
  for (const plugin of sorted) byId.set(plugin.id, plugin)
  return Object.freeze({ plugins: Object.freeze(sorted), byId })
}
