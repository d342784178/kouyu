import type { BetterExpression } from '@/types'
import type { AppLocale } from '@/i18n/locales'
import { getClientLocale } from '@/lib/i18n/client-locale'
import { handleQuotaResponse } from '@/lib/auth/client-guard'

/**
 * 替代表达的请求（L1）。
 *
 * 第一性原理：这份缓存必须存在于「发请求」这一层，而不是组件里。
 * 开发态 StrictMode 会把 effect 执行两次，组件重渲染也可能再挂一次；
 * 用 cancelled 标记只能让后到的结果不落 state，拦不住请求本身——
 * 两次请求都会真的打到模型上，白烧一份钱。
 *
 * 失败即删：失败的 key 不能留下，否则重试按钮永远拿回同一个失败 promise。
 *
 * 缓存 key = 请求体（JSON.stringify）；同一句、同一身份上下文的两个弹层共用一次请求。
 * 不按消息 id 失效：替代表达只依赖文本与语境，撤销消息也不影响同一句的结论。
 */
export interface ExpressionAlternativesInput {
  text: string
  /** 交际目标（页面 goal 优先，缺省用上下文里的 dialogueGoal）。 */
  goal?: string
  sceneContext?: string
  userRole?: string
  aiRole?: string
  difficultyLevel?: string
  /** Support language for explanations. Defaults to the active <html lang>, never a hardcoded target language. */
  locale?: AppLocale
}

const cache = new Map<string, Promise<BetterExpression[]>>()

/**
 * 仅供测试清场。名字带 __…ForTests 是刻意的：生产里调用它会丢掉在途去重，
 * 让 StrictMode 的双请求保护一起失效，所以不提供「刷新」这类诱人语义。
 */
export function __clearExpressionAlternativesCacheForTests(): void {
  cache.clear()
}

export function buildExpressionAlternativesBody(input: ExpressionAlternativesInput): Record<string, unknown> {
  return {
    text: input.text,
    goal: input.goal,
    sceneContext: input.sceneContext,
    userRole: input.userRole,
    aiRole: input.aiRole,
    difficultyLevel: input.difficultyLevel,
    // Part of the request and therefore the cache key: a locale switch must not reuse
    // explanations generated for another support language.
    locale: getClientLocale(input.locale),
  }
}

export function loadExpressionAlternatives(input: ExpressionAlternativesInput): Promise<BetterExpression[]> {
  const body = buildExpressionAlternativesBody(input)
  const key = JSON.stringify(body)
  const cached = cache.get(key)
  if (cached) return cached
  const task = fetch('/api/expression-alternatives', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: key,
  })
    .then(async (res) => {
      if (!res.ok) {
        if (await handleQuotaResponse(res)) throw new Error('quota exceeded')
        throw new Error('status ' + res.status)
      }
      return res.json()
    })
    .then((data) => {
      if (!Array.isArray(data.alternatives)) throw new Error('malformed alternatives')
      return data.alternatives as BetterExpression[]
    })
    .catch((error) => {
      cache.delete(key)
      throw error
    })
  cache.set(key, task)
  return task
}
