'use client'

/**
 * 额度超额提示宿主（L4 装配件，0014）。
 *
 * 唯一挂载点在 AppShell（P-14/ARCH-031 同款单例约定）；不属于 L2 语义组件，
 * 放在 `src/app/_shared`，因此不进入 boundary-check 的 components 扫描根。
 * 状态属于 React Provider，事件通道见 `src/lib/usage/quota-notice.ts`。
 */
import { useEffect, useState } from 'react'
import {
  QUOTA_DIMENSION_LABEL,
  subscribeQuotaNotice,
  type QuotaNoticeDimension,
} from '@/lib/usage/quota-notice'

export default function QuotaNoticeHost() {
  const [notice, setNotice] = useState<{ dimension: QuotaNoticeDimension; key: number } | null>(null)

  useEffect(() => {
    return subscribeQuotaNotice((dimension) => {
      setNotice({ dimension, key: Date.now() })
    })
  }, [])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 6000)
    return () => clearTimeout(timer)
  }, [notice])

  if (!notice) return null
  const label = QUOTA_DIMENSION_LABEL[notice.dimension]

  return (
    <div
      role="alert"
      className="fixed inset-x-0 bottom-[calc(var(--bottom-reserve)+16px)] z-[70] flex justify-center px-4"
    >
      <div className="flex items-center gap-3 rounded-full border border-hairline bg-card px-4 py-2.5 text-[13px] text-text-body shadow-paper">
        <span>本月{label}额度已用完，请联系管理员</span>
        <button
          type="button"
          onClick={() => setNotice(null)}
          className="text-[12px] text-muted underline-offset-2 hover:text-ink"
        >
          知道了
        </button>
      </div>
    </div>
  )
}
