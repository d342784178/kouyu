'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import EmptyState from '@/components/ui/EmptyState'
import InkPill from '@/components/ui/InkPill'
import PageShell from '@/components/ui/PageShell'

/**
 * 全站路由错误边界：DB / 服务端组件失败时给出可重试的失败态。
 *
 * 为什么必须有它：数据访问层把「读失败」显式上抛（不返回空数组 / null），
 * 否则会把一次数据库抖动翻译成「场景不存在」或「这里还没有内容」。
 * 上抛之后就由这里接住，用户点一次就能重试，不需要刷新整页。
 * 原始错误含 SQL / 连接串，只保留服务端日志与 digest，不渲染到界面上。
 */
export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) { const __t = useAutoT();
  // 原始错误可能含 SQL / 连接串，生产下 Next 只传 digest；只记录 digest
  console.error('[route-error]', error?.digest)

  return (
    <PageShell>
      <div className="px-5 pt-10">
        <EmptyState
          title={__t("a_1c147b39c131")}
          desc={__t("a_c4fc1a581ca6")}
          action={<InkPill onClick={reset}>{__t("a_5982c44c18df")}</InkPill>}
        />
      </div>
    </PageShell>
  )
}
