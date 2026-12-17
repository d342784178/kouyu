'use client'

import { createContext, useContext } from 'react'
import type { DictionaryValue } from '@/lib/dictionary/types'

/**
 * 字典上下文（L2）。
 *
 * 为什么 context 住在 components 层：Breadcrumb、SceneCard 这类语义组件要用 t()，
 * 而组件层不得反向依赖页面层（boundary-check 硬规则）。提供方是 app 层的装配件。
 *
 * 契约定义在 L0 的 lib/dictionary/types（DictionaryValue），L1 钩子与 L2 上下文共同 import；
 * L2 不依赖 L1，两边也不各抄一份同形接口，字段增删只改一处。
 *
 * 默认 null 而不是空实现：漏挂 DictionaryProvider 时应立刻报错，
 * 而不是让全站文案静默退化成英文 key——后者看起来像"设计如此"，排查很久。
 */
export type DictionaryContextValue = DictionaryValue

export const DictionaryContext = createContext<DictionaryContextValue | null>(null)

export function useDict(): DictionaryContextValue {
  const value = useContext(DictionaryContext)
  if (!value) {
    throw new Error('useDict 必须在 <DictionaryProvider> 内部使用（已在 src/app/layout.tsx 挂载）')
  }
  return value
}
