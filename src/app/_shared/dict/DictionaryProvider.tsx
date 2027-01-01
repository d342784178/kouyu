'use client'

import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { useDictionary } from '@/hooks/useDictionary'
import { DictionaryContext, type DictionaryContextValue } from '@/components/dict/dictionary-context'
import type { DictionarySnapshot } from '@/lib/dictionary/types'

/**
 * 字典装配件（L4）。
 *
 * 零 fetch、零缓存：数据由 layout（Server Component）预取后经 initial 传入，
 * 钩子只负责状态与重试。这样首帧就是当前 locale，不会先闪一遍字典 key。
 *
 * 状态处理：layout 预取超时/失败时传 initialError 与构建期静态中文快照，这里渲染一条可重试的横幅。
 * 不静默——字典挂了页面还能看，但必须让人知道"现在显示的是静态兜底文案"（ARCH-019 / HC-002）。
 * 横幅在 status !== 'ready' 的整个期间都保留：重试中显示「正在重新加载」并禁用按钮，
 * 不会出现「点了重试横幅先消失、然后什么都不发生」的假反馈；失败时附带 error 原因。
 * 横幅用 fixed 顶部细条，不占文档流，避免在没有字典的极端情况下挤坏布局。
 */
export function DictionaryProvider({
  initialSnapshot,
  initialError,
  children,
}: {
  initialSnapshot: DictionarySnapshot
  initialError: string | null
  children: ReactNode
}) {
  const dict = useDictionary({ snapshot: initialSnapshot, error: initialError })
  const t = useTranslations('common')

  // 断言成上下文契约：钩子少实现一个字段就编译报错
  const contextValue: DictionaryContextValue = dict

  return (
    <DictionaryContext.Provider value={contextValue}>
      {children}
      {dict.status !== 'ready' && (
        <div
          role="alert"
          aria-busy={dict.status === 'loading'}
          className="fixed top-0 inset-x-0 z-[60] flex items-center justify-center gap-3 bg-[var(--peach-tint)] text-[var(--ember-ink)] text-xs px-4 py-2"
        >
          {dict.status === 'loading' ? (
            <span>{t('dictionaryReloading')}</span>
          ) : (
            <span>
              {t('dictionaryLoadFailed')}
              {dict.error ? ` (${dict.error})` : ''}
            </span>
          )}
          <button
            type="button"
            onClick={dict.retry}
            disabled={dict.status === 'loading'}
            className="shrink-0 rounded-full bg-[var(--ember-ink)] text-white px-3 py-1 font-medium disabled:opacity-50"
          >
            {t('retry')}
          </button>
        </div>
      )}
    </DictionaryContext.Provider>
  )
}

export default DictionaryProvider
