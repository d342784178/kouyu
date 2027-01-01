'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { useWordLookup } from '@/hooks/useWordLookup'
import { useVocabBook } from '@/hooks/useVocabBook'
import { playWord, playSentence, type Accent } from '@/lib/vocab/speech'
import { normalizeKey, type Token } from '@/lib/vocab/tokenize'
import { resolveWordView } from '@/lib/vocab/view'
import type { AddOutcome, VocabBookItem, VocabBookStats, WordCardView, LocalizedWordEntry } from '@/lib/vocab/types'

export interface ActiveWordMeta {
  sentence?: string
  sceneName?: string
  sceneId?: string
}

export interface VocabHostValue {
  /** 打开某个词的词卡 */
  /** 打开某个词：传 Token 才带得动分词器算好的回退键（连字符词/缩写靠它） */
  openWord: (token: Token | string, meta?: ActiveWordMeta) => void
  closeWord: () => void
  bookedKeys: Set<string>
  /** 当前正在词卡里查看的归一化键（没有则为 null），句子高亮用 */
  activeKey: string | null
  sheetOpen: boolean
  view: WordCardView | null
  inBook: boolean
  meta: ActiveWordMeta
  onPlay: (word: string, accent: Accent) => void
  onPlayExample: (sentence: string) => void
  onToggleBook: () => void
  onExplain: () => void
  onRetry: () => void

  // 复习册列表：与 bookedKeys 同一份状态，供 /vocab-book 页消费
  bookItems: VocabBookItem[]
  bookStats: VocabBookStats
  bookLoading: boolean
  addToBook: (entry: LocalizedWordEntry, meta?: { sceneId?: string; sceneName?: string; sentence?: string }) => Promise<AddOutcome>
  removeFromBook: (sw: string) => Promise<void>
  /** 只拉收藏键：句子下划线用，首次点词时自动触发 */
  ensureBookKeys: () => Promise<void>
  /** 拉整份列表：仅复习册页进入时调用 */
  refreshBook: () => Promise<void>
  /** 整句预取：本句第一次点词时把整句的键一次取回（按句文本去重） */
  prefetch: (text: string, tokens: Token[]) => void
}

/**
 * 单词功能的全部状态与副作用（L1）。
 *
 * 为什么把 lookup / book / activeWord 收在一个钩子里，而不是让每个页面自己组合：
 * 全站只能有一个词卡。两处各自 useState(activeWord) 就会出现两个抽屉同时打开，
 * 关闭顺序还得靠 z-index 猜。装配件 VocabHost 在 layout 里调一次本钩子，
 * 其余页面只通过 useVocab() 拿 openWord 与 bookedKeys。
 */
export function useVocabHost(): VocabHostValue {
  const lookup = useWordLookup()
  const book = useVocabBook()
  const [active, setActive] = useState<{
    key: string
    word: string
    meta: ActiveWordMeta
    fallbackKeys: string[]
  } | null>(null)
  const [explaining, setExplaining] = useState(false)
  // 代数：连点不同词时，前一个词的 AI 释义回来不能覆盖后一个词的词卡
  const genRef = useRef(0)
  /** 已预取过的句子文本。同一句在对话里可能被反复渲染，不按句去重就会重复打批量接口 */
  const prefetchedRef = useRef<Set<string>>(new Set())
  /**
   * lookup 的稳定引用：prefetch 若依赖 lookup 对象，每次缓存版本 +1 都会换一个新函数，
   * contextValue 随之变化，全站每个 ClickableText 都跟着重渲染一遍。
   * 这里只通过 ref 取值，函数引用终身不变。
   */
  const lookupRef = useRef(lookup)
  lookupRef.current = lookup

  /**
   * 打开某个词。
   *
   * 参数是 Token 而不是裸字符串：主键（lookupKey）与回退键（fallbackKeys）都由分词器
   * 算好，钩子只负责用。在这里再写一遍 normalizeKey 就是第四处同构——与 ECDICT 的 sw、
   * import_vocab.py 的 norm()、tokenize 的 normalizeKey 各写一份，任何一处漂移都表现为
   * 「词库里明明有，点开说没收录」，而静态检查抓不到。
   */
  const openWord = useCallback(
    (token: Token | string, meta: ActiveWordMeta = {}) => {
      const word = typeof token === 'string' ? token : token.surface
      const key = typeof token === 'string' ? normalizeKey(token) : token.lookupKey
      if (!key) return
      const fallbackKeys = typeof token === 'string' ? [] : token.fallbackKeys
      genRef.current += 1
      setActive({ key, word, meta, fallbackKeys })
      setExplaining(false)
      // 下划线只需要键（几十字节），不需要整份列表：首次点词才拉，而不是挂载即拉。
      void book.ensureKeys()
      void lookup.ensure([{ key, fallbackKeys }])
    },
    [book, lookup]
  )

  const closeWord = useCallback(() => setActive(null), [])

  /**
   * 整句预取。
   *
   * 只把「可查且有键」的 token 交出去：标点、空格、数字没有 lookupKey，
   * 让它们进请求会把 40 词的批量上限浪费在查不到的东西上。
   * 去重交给 lookup.ensure——它按 key 合并，与 openWord 同批时不会发两遍。
   */
  const prefetch = useCallback(
    (text: string, tokens: Token[]) => {
      if (prefetchedRef.current.has(text)) return
      const targets = tokens
        .filter((t) => t.lookupKey)
        .map((t) => ({ key: t.lookupKey as string, fallbackKeys: t.fallbackKeys }))
      if (targets.length === 0) return
      prefetchedRef.current.add(text)
      void (async () => {
        await lookupRef.current.ensure(targets)
        // 整句一个都没取回来 = 网络这一跳就断了。放开守卫，下次点词还能重试；
        // 只要有一个成功就记为「已预取」，避免抖动时反复重打同一句。
        const allFailed = targets.every((t) => lookupRef.current.failedKeys.has(t.key))
        if (allFailed) prefetchedRef.current.delete(text)
      })()
    },
    []
  )

  const view = useMemo<WordCardView | null>(() => {
    if (!active) return null
    if (explaining) return { status: 'loading', word: active.word }
    // 回退链的判定（命中优先 / 在途优先于失败 / 全空才 notfound）在 L0，可单测。
    return resolveWordView({
      word: active.word,
      key: active.key,
      fallbackKeys: active.fallbackKeys,
      get: lookup.get,
      failedKeys: lookup.failedKeys,
    })
    // lookup.version 必须在依赖里：缓存住在 ref 中，查完之后 lookup 对象本身不变，
    // 只依赖对象会让视图永远停在 loading——表现是词卡一直转圈。
  }, [active, explaining, lookup, lookup.version])

  const onPlay = useCallback((word: string, accent: Accent) => {
    // 发音只有 speech-player 一条链路：直接 new Audio 会绕过全局互斥，
    // 表现是「两个声音同时响」。
    void playWord(word, accent)
  }, [])

  const onPlayExample = useCallback((sentence: string) => {
    void playSentence(sentence)
  }, [])

  const onToggleBook = useCallback(() => {
    if (!active || !view || view.status !== 'ready') return
    const entry: LocalizedWordEntry = view.entry
    if (book.keys.has(entry.id)) void book.remove(entry.id)
    else
      void book.add(entry, {
        sceneId: active.meta.sceneId,
        sceneName: active.meta.sceneName,
        sentence: active.meta.sentence,
      })
  }, [active, book, view])

  const onExplain = useCallback(() => {
    if (!active) return
    const gen = genRef.current
    setExplaining(true)
    void (async () => {
      const entry = await lookup.explain(active.word, active.meta.sentence)
      if (genRef.current !== gen) return
      setExplaining(false)
      if (!entry) return
      // 释义拿到后写回缓存由 lookup.explain 负责，这里只需触发重渲染
      void lookup.ensure([{ key: active.key, fallbackKeys: active.fallbackKeys }])
    })()
  }, [active, lookup])

  const onRetry = useCallback(() => {
    if (!active) return
    // 重试整条链：主键失败时回退键也可能是可用的（well-known → well/known）
    void lookup.ensure([{ key: active.key, fallbackKeys: active.fallbackKeys }])
  }, [active, lookup])

  return {
    openWord,
    closeWord,
    bookedKeys: book.keys,
    // 当前打开的词：句子靠它画蓝字，null 时 ClickableSentence 的 active 分支不生效
    activeKey: active?.key ?? null,
    sheetOpen: active !== null,
    view,
    inBook: active ? book.keys.has(active.key) : false,
    meta: active?.meta ?? {},
    onPlay,
    onPlayExample,
    onToggleBook,
    onExplain,
    onRetry,
    bookItems: book.items,
    bookStats: book.stats,
    bookLoading: book.loading,
    addToBook: book.add,
    removeFromBook: book.remove,
    ensureBookKeys: book.ensureKeys,
    refreshBook: book.refresh,
    prefetch,
  }
}
