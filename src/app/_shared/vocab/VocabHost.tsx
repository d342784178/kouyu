'use client'

import type { ReactNode } from 'react'
import { useVocabHost } from '@/hooks/useVocabHost'
import { VocabContext, type VocabContextValue } from '@/components/vocab/vocab-context'
import { WordCard } from '@/components/vocab/WordCard'
import { WordSheet } from '@/components/vocab/WordSheet'

/**
 * 单词功能的装配件（L4）。
 *
 * 零状态、零请求：所有状态都在 useVocabHost（L1），这里只做两件事——
 * 把 openWord / bookedKeys / 复习册列表放进 context，渲染全站唯一的那个词卡抽屉。
 *
 * 为什么必须只有一个实例：两处各自 useState(activeWord) 就会有两个抽屉，
 * 关闭顺序靠 z-index 猜。挂在 layout 里，全站共用一份。
 * 同理，复习册列表也必须是这一份——复习册页若自己再调一次 useVocabBook，
 * 删除后句子里的下划线不会跟着消失。
 */
export function VocabHost({ children }: { children: ReactNode }) {
  const host = useVocabHost()

  /**
   * 直接赋值，不手写字段清单、不手写依赖数组。
   *
   * 这里曾经是 `useMemo(() => ({ openWord: host.openWord, ... }), [host.openWord, ...])`——
   * 一份**手工维护的镜像**：字段列一遍、依赖再列一遍，两处都要记得加。
   * 结果是同一个病连犯三次，每次症状都不同：
   *
   * 1. `useVocabHost` 的 view 漏 `lookup.version` → 词卡永远转圈，点第二个词才显示第一个；
   * 2. 这里漏 `activeKey` → 点开过一次之后那个词永远蓝着，关词卡、点别的词都擦不掉；
   * 3. （同一形态，见 useVocabHost 的注释）缓存住在 ref 里却不返回可比较的版本信号。
   *
   * 根因不是「忘了某一项」，而是**这个结构允许忘记**：镜像与真源之间没有任何机制保证一致，
   * 类型检查也看不见——少写一个字段，对象依然满足 Partial 形状，编译通过。
   *
   * 现在换成 `const contextValue: VocabContextValue = host`：
   * - 少一个字段 → 编译报错（`VocabHostValue` 必须是 `VocabContextValue` 的超集）；
   * - context 契约新增字段 → 钩子不实现就报错，静默漂移不可能发生；
   * - 代价是上下文值每次渲染都换引用，消费者随之重渲染。这个代价近似于零：
   *   `useVocabBook` / `useWordLookup` 每次渲染都返回新对象，`openWord` 等回调
   *   的依赖里就有它们，所以原来的 memo 几乎从不命中——它在保的是一个不存在的稳定引用。
   */
  const contextValue: VocabContextValue = host

  return (
    <VocabContext.Provider value={contextValue}>
      {children}
      <WordSheet open={host.sheetOpen} onClose={host.closeWord}>
        {host.view && (
          <WordCard
            view={host.view}
            inBook={host.inBook}
            sourceSentence={host.meta.sentence}
            sourceSceneName={host.meta.sceneName}
            fallbackFrom={host.view?.status === 'ready' ? host.view.fallbackFrom : undefined}
            onPlay={host.onPlay}
            onPlayExample={host.onPlayExample}
            onToggleBook={host.onToggleBook}
            onExplain={host.onExplain}
            onRetry={host.onRetry}
            onClose={host.closeWord}
          />
        )}
      </WordSheet>
    </VocabContext.Provider>
  )
}

export default VocabHost
