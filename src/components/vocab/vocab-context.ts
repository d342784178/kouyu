'use client'

import { createContext, useContext } from 'react'
import type { Token } from '@/lib/vocab/tokenize'
import type { AddOutcome, VocabBookItem, VocabBookStats, LocalizedWordEntry } from '@/lib/vocab/types'

export interface VocabContextValue {
  /** 打开某个词的词卡；meta 里的原句/场景名会显示在词卡底部并随收藏存下 */
  /** 打开某个词的词卡；传 Token 可以带上分词器算好的回退键（连字符词/缩写靠它） */
  openWord: (token: Token | string, meta?: { sentence?: string; sceneName?: string; sceneId?: string }) => void
  closeWord: () => void
  /**
   * 整句预取：把这一句里所有可查 token 的键一次性取回。
   *
   * 为什么放在这里而不是让 ClickableText 自己 fetch：L2 不得发请求，只能拿动作引用。
   * 为什么触发时机是「本句第一次点词」而不是挂载：挂载即预取会让每个含英文的页面
   * 在冷启动时各发一条批量请求（首页/详情页都中招），下划线只需要键、不需要整句释义。
   * 一句话 12–18 词，逐个查是十几条往返，点第一个词时后面的还在路上。
   *
   * 传 text 是为了在钩子里按句子去重：同一句出现两次（对话里用户和 AI 都说过）
   * 只预取一次。守卫放在 L1，组件本身不持任何「已预取」状态。
   */
  prefetch: (text: string, tokens: Token[]) => void
  /** 已在复习册的词（句子下划线 + 词卡按钮态） */
  bookedKeys: Set<string>
  /**
   * 当前正在词卡里查看的归一化键（没有则为 null）。
   * 句子靠它给「我正在查的这个词」画蓝字 + inset 下划线——长句里这是唯一的定位反馈，
   * 恒传 null 会让 ClickableSentence 的 active 分支变成永假分支。
   */
  activeKey: string | null

  // ── 复习册列表（与上面的 bookedKeys 同一份状态）──────────────────────
  // 为什么复习册页不自己调 useVocabBook：那会得到第二个 keys 集合。
  // 页面里删除后，句子下划线不会消失；词卡里收藏后，列表不会多一条。
  // 两个视图各持一份状态，就是「同一件事有两个真源」。
  bookItems: VocabBookItem[]
  bookStats: VocabBookStats
  bookLoading: boolean
  addToBook: (entry: LocalizedWordEntry, meta?: { sceneId?: string; sceneName?: string; sentence?: string }) => Promise<AddOutcome>
  removeFromBook: (sw: string) => Promise<void>
  /** 只拉收藏键（首次点词时自动触发） */
  ensureBookKeys: () => Promise<void>
  /** 拉整份列表（仅复习册页进入时调用） */
  refreshBook: () => Promise<void>
}

/**
 * 单词功能的上下文。
 *
 * 为什么 context 放在 components 层而不是 app 层：ClickableText 是语义组件，
 * 它需要拿到 openWord，但组件层不得反向依赖页面层（boundary-check 硬规则）。
 * 所以类型与 context 必须住在组件层，由 app 层的装配件 VocabHost 提供实现。
 *
 * 默认值是 null 而不是空实现：漏挂 VocabHost 时应当立刻报错，
 * 而不是让所有词静默变成不可点——后者的表现是「功能没做」，排查要花很久。
 */
export const VocabContext = createContext<VocabContextValue | null>(null)

export function useVocab(): VocabContextValue {
  const value = useContext(VocabContext)
  if (!value) {
    throw new Error('useVocab 必须在 <VocabHost> 内部使用（VocabHost 已在 src/app/layout.tsx 挂载）')
  }
  return value
}
