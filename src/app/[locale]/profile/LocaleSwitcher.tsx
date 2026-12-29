'use client'

import { useState, useTransition } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { usePathname, useRouter } from '@/i18n/navigation'
import { getLocaleConfig, SUPPORTED_LOCALES, type AppLocale } from '@/i18n/locales'
import Icon from '@/components/ui/Icon'

/**
 * 「我的」里的界面语言设置行。
 *
 * 只切换学习者的支持语言；口语目标始终是英语。
 * 切换使用 next-intl 的 router.replace：它会写入 NEXT_LOCALE，只把
 * 当前的无前缀 pathname 换成另一语言前缀，同时保留 query 与 hash。
 */
export default function LocaleSwitcher() {
  const locale = useLocale()
  const t = useTranslations('language')
  const pathname = usePathname() ?? '/'
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [requested, setRequested] = useState<AppLocale | null>(null)
  const active = pending && requested ? requested : locale

  const choose = (next: AppLocale) => {
    if (next === locale || pending) return
    setRequested(next)
    const suffix = `${window.location.search}${window.location.hash}`
    startTransition(() => {
      router.replace(`${pathname}${suffix}`, { locale: next })
    })
  }

  return (
    <div
      role="group"
      aria-label={t('switch')}
      aria-busy={pending}
      className="flex w-full items-center gap-3 px-[14px] py-[10px] text-left"
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-chip text-muted">
        <Icon name="sliders" size={14} />
      </span>
      <span className="min-w-0 flex-1 text-[12px] text-text-body">{t('switch')}</span>
      <span className="flex shrink-0 items-center gap-1 rounded-full bg-chip p-[2px]">
        {SUPPORTED_LOCALES.map((code) => {
          const selected = code === active
          return (
            <button
              key={code}
              type="button"
              aria-pressed={selected}
              disabled={pending}
              onClick={() => choose(code)}
              className={[
                'inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-semibold leading-none transition-colors',
                selected ? 'bg-ink text-on-ink' : 'text-muted hover:text-ink',
                pending ? 'cursor-wait' : 'cursor-pointer',
              ].join(' ')}
            >
              {getLocaleConfig(code).label}
            </button>
          )
        })}
      </span>
    </div>
  )
}
