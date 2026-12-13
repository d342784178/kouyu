'use client'

import { useMemo } from 'react'
import { tokenize } from '@/lib/vocab/tokenize'
import { useVocab } from '@/components/vocab/vocab-context'
import { ClickableSentence } from '@/components/vocab/ClickableSentence'

export interface ClickableTextProps {
  text: string
  /** 来源句子（收藏时存下），默认取 text 本身 */
  sentence?: string
  sceneName?: string
  /** 来源场景 id：收藏时一并存下，复习册才能按场景筛选 */
  sceneId?: string
  /** 关闭点词（如练习题答案区不希望被点） */
  disabled?: boolean
  className?: string
}

/**
 * 全站唯一入口：把一段英文渲染成可点词的句子。
 *
 * 为什么只暴露这一个组件，而不是让页面自己 tokenize + 拼 ClickableSentence：
 * 12 个接入点各写一遍，下划线样式、禁用态、预取时机就会各自漂移，
 * 表现是「对话页能点、场景学习点不了」。这里把三件套收进去，页面只改一行。
 *
 * 这里调用 useVocab() 不违反「L2 不发请求」：拿到的是「打开某个词」的动作引用，
 * 真正的网络往返发生在 useVocabHost（L1）。反例是把查词请求直接写进本组件。
 */
export function ClickableText({ text, sentence, sceneName, sceneId, disabled, className }: ClickableTextProps) {
  const { openWord, bookedKeys, activeKey, prefetch } = useVocab()
  // 分词只跟文本有关：一条消息在生命周期内只切一次
  const tokens = useMemo(() => tokenize(text), [text])

  if (disabled) {
    return <span className={`whitespace-pre-wrap ${className ?? ''}`}>{text}</span>
  }

  return (
    <span className={className}>
      <ClickableSentence
        tokens={tokens}
        activeKey={activeKey}
        bookedKeys={bookedKeys}
        onWordClick={(token) => {
          if (!token.lookupKey) return
          // 本句第一次点词时把整句一起取回来：同句后续点词直接命中缓存。
          // 放在点词这一刻而不是挂载时——挂载即预取会让每个含英文的页面冷启动都付一次批量请求。
          prefetch(text, tokens)
          // 传整个 token：lookupKey 与 fallbackKeys 都在里面，
          // 只传 surface 会让钩子不得不再算一遍归一化键（第四处同构）。
          openWord(token, { sentence: sentence ?? text, sceneName, sceneId })
        }}
      />
    </span>
  )
}

export default ClickableText
