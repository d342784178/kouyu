'use client'

import { useCallback } from 'react'

/**
 * 返回键的导航策略（L1）：页面与阶段从这里取回 `goBack`，再注入给 L2 页头。
 *
 * 产品约定：返回键 = 浏览器回退。一级导航（阶段跳转）由 `router.push` 进历史，
 * 二级导航（句 / 题 / 轮 / 段）不进历史，由 `useBackGuard` 拦截。
 * `StudyFlowHeader` 等 L2 呈现件只调用传入的回调，不直接触碰 `window.history`；
 * 「怎么退」的实现只此一份。
 */
export function useHistoryBack(): () => void {
  return useCallback(() => {
    window.history.back()
  }, [])
}
