'use client'

import { useCallback } from 'react'
import { useRouter } from '@/i18n/navigation'

/**
 * 用户表达跳转意图时预热下一条路由（L1）。
 *
 * 生产环境带 loading.tsx 的动态路由预取只取 loading shell，不执行目标页 SQL；
 * 而移动端没有 hover，必须把 touchstart 也算作意图。点击时的 handler 保持原样，
 * 不改变历史栈协议（useBackGuard / useHistoryBack）。
 */
export function usePrefetchOnIntent() {
  const router = useRouter()
  return useCallback(
    (href: string) => ({
      onMouseEnter: () => {
        void router.prefetch(href)
      },
      onTouchStart: () => {
        void router.prefetch(href)
      },
      onFocus: () => {
        void router.prefetch(href)
      },
    }),
    [router]
  )
}
