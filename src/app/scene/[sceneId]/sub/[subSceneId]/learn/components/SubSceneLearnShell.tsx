'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { SubSceneDetailResponse } from '@/types'

function LoadingSkeleton() {
  return <div className="flex-1 p-4 space-y-4 animate-pulse">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-24 bg-gray-100 rounded-card" />)}</div>
}

function ErrorView({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-sm text-gray-600">{message}</p>
      <button type="button" onClick={onRetry} className="px-5 py-2.5 rounded-card bg-[#4F7CF0] text-white text-sm font-medium">重试</button>
    </div>
  )
}

export function useSubSceneDetail(subSceneId: string) {
  const [data, setData] = useState<SubSceneDetailResponse | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    try {
      setIsLoading(true)
      setError(null)
      const res = await fetch('/api/sub-scenes/' + subSceneId)
      if (!res.ok) { setError('加载失败，请重试'); return }
      const json: SubSceneDetailResponse = await res.json()
      setData(json)
    } catch {
      setError('网络错误，请检查连接后重试')
    } finally {
      setIsLoading(false)
    }
  }, [subSceneId])

  useEffect(() => { fetchData() }, [fetchData])

  return { data, isLoading, error, retry: fetchData }
}

export default function SubSceneLearnShell({
  data, isLoading, error, onRetry, children,
}: {
  data: SubSceneDetailResponse | null
  isLoading: boolean
  error: string | null
  onRetry: () => void
  children: ReactNode
}) {
  return (
    // 与自主练习页共用同一个高度口径：视口减掉底部导航带（含安全区）。
    // 写死 80px 在刘海机型上会少让一个安全区，页面底部被导航压住。
    <div className="h-[calc(100dvh-var(--bottom-reserve))] flex flex-col bg-[#F2F4F8]">
      <div className="max-w-[430px] mx-auto w-full flex-1 min-h-0 flex flex-col">
        {isLoading && <LoadingSkeleton />}
        {!isLoading && error && <ErrorView message={error} onRetry={onRetry} />}
        {!isLoading && !error && data && children}
      </div>
    </div>
  )
}

export function parseRetryIds(value: string | string[] | undefined): string[] {
  const raw = Array.isArray(value) ? value[0] : value
  if (!raw) return []
  return Array.from(new Set(raw.split(',').map((id) => id.trim()).filter(Boolean)))
}
