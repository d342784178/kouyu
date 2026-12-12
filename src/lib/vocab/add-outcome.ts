/**
 * 收藏失败码 → 结果三态的判定（L0，纯函数）。
 *
 * 为什么需要它：服务端用**同一个 400** 表达三种语义——
 * `UNKNOWN_WORD`（这个词不在词库，什么都没写，业务可解释）、
 * `INVALID_BODY`（请求体不是 JSON）、`INVALID_WORDS`（sw 为空）。
 * 客户端若按状态码归一，就会把第一种也当成功：乐观更新已把 key 塞进收藏集合，
 * 下划线会一直显示、总数字一直虚高，直到下次冷启动才无声消失——
 * 用户看到的是「收藏了，过一会儿又没了」，无从归因。
 *
 * 所以判定只看机器可读的 `code`，状态码只用来定抛错文案。
 */
import type { AddOutcome } from '@/lib/vocab/types'

export interface AddResponse {
  ok: boolean
  status: number
  /** 响应体里的机器可读错误码；解析失败为 null */
  code: string | null
}

/**
 * 三态判定：
 * - 2xx → 201 是新建，其余是「已在册」（幂等，用户连点两次是常态）
 * - 400 + UNKNOWN_WORD → skipped（业务可解释的失败，调用方要提示并回滚）
 * - 其余一律抛错（网络/服务端故障，调用方回滚并允许重试）
 */
export function readAddOutcome(res: AddResponse): AddOutcome {
  if (res.ok) return res.status === 201 ? 'created' : 'existed'
  if (res.code === 'UNKNOWN_WORD') return 'skipped'
  throw new Error(`book add failed: ${res.status}${res.code ? ` ${res.code}` : ''}`)
}
