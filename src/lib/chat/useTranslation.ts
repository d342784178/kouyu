'use client'

/**
 * 按消息 id 缓存的译文（React 薄绑定）。
 *
 * 状态机全在 translation-store.ts：缓存 / 在途去重 / 失败可重试 / 作废后
 * fail-closed 都由通用资源宿主维护，这里只做三件事——注入默认请求实现、
 * 订阅版本号、把稳定引用交给页面。
 */
import { useMemo, useRef, useSyncExternalStore } from 'react'
import { createTranslationStore, type TranslationStore } from './translation-store'
import { getClientLocale } from '@/lib/i18n/client-locale'
import { handleQuotaResponse, isUnauthorizedResponse, redirectToLogin } from '@/lib/auth/client-guard'

export interface UseTranslationOptions {
  /** 翻译接口；默认 POST /api/translate，做成参数是为了单测不依赖网络。 */
  request?: (text: string) => Promise<string>
}

export interface Translation {
  /** 取译文（有缓存直接返回，没有就请求）。 */
  translate: (text: string, id: string) => Promise<string | null>
  /** 显示/收起这条的译文。返回操作后是否正在展示。 */
  toggle: (text: string, id: string) => Promise<boolean>
  /** 当前展示中的译文，按消息 id。 */
  translations: Record<string, string>
  /** 正在翻译的消息 id。 */
  translatingId: string | null
  /** 这条当前是否在展示译文。 */
  isTranslated: (id: string) => boolean
  /** 删除这些 id 的缓存与可见态；在途请求晚到不得写回。 */
  forget: (ids: readonly string[]) => void
}

async function defaultRequest(text: string): Promise<string> {
  const res = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, locale: getClientLocale() }),
  })
  // 0012 起 /api/translate 需登录；会话过期/被禁用时走统一的客户端兜底，
  // 否则用户只会在译文面板里看到一句不可检索的 "translate failed: 401"。
  if (!res.ok) {
    if (isUnauthorizedResponse(res)) redirectToLogin()
    if (await handleQuotaResponse(res)) throw new Error('translate failed: quota exceeded')
    throw new Error('translate failed: ' + res.status)
  }
  const data = (await res.json()) as { translation?: string }
  if (typeof data.translation !== 'string') throw new Error('translate failed: empty body')
  return data.translation
}

export function useTranslation(options: UseTranslationOptions = {}): Translation {
  const requestRef = useRef(options.request ?? defaultRequest)
  requestRef.current = options.request ?? defaultRequest
  const storeRef = useRef<TranslationStore | null>(null)
  if (storeRef.current === null) {
    // store 是稳定单例，但 request 经 ref 转发：换实现立即对"之后的新请求"生效，
    // 已有缓存不重算（同一条不会一半旧实现一半新实现）。
    storeRef.current = createTranslationStore({ request: (text) => requestRef.current(text) })
  }
  const store = storeRef.current
  const version = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  // translations 是派生视图：每次版本变化重算一次；引用在两次变化之间保持稳定。
  return useMemo(
    () => ({
      translate: store.translate,
      toggle: store.toggle,
      translations: store.visible(),
      translatingId: store.loadingId(),
      isTranslated: store.isVisible,
      forget: store.forget,
    }),
    [store, version],
  )
}
