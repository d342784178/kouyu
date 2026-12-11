/**
 * HTTP Range 头解析（纯逻辑，无框架依赖）。
 *
 * 为什么单独成文件而不是写在 route.ts 里：
 *  - Route Handler 只允许导出 HTTP 方法等固定名字，额外的命名导出会让 Next 在
 *    build 时判定「导出类型不匹配」；
 *  - 本仓库的 API 单测惯例是「提取纯逻辑直接测」，不挂载路由（见 tests/unit/api/*）。
 *    把解析收敛成纯函数，边界才能被穷举覆盖。
 *
 * 语义按 RFC 9110 §14.2：
 *  - 语法非法、单位不是 bytes、多段区间、start > end → 必须忽略 Range，按 200 全量返回；
 *  - 语法合法但区间不可满足（start >= total、bytes=-0）→ 返回 'unsatisfiable'，由调用方回 416。
 */

export interface ByteRange {
  /** 起始字节（含）。 */
  start: number
  /** 结束字节（含）。 */
  end: number
}

const SINGLE_RANGE = /^bytes=([0-9]*)-([0-9]*)$/

/**
 * @param header Range 头原值（可能为 null）
 * @param total  资源总字节数
 * @returns 可满足区间 / 'unsatisfiable'（应回 416）/ null（忽略，按 200 全量）
 */
export function parseByteRange(
  header: string | null | undefined,
  total: number,
): ByteRange | 'unsatisfiable' | null {
  if (!header || total <= 0) return null

  // 只接受单个 bytes 区间：bytes=start-end / bytes=start- / bytes=-suffix。
  // 带逗号的多段区间直接忽略——实现 multipart/byteranges 的收益远小于复杂度。
  const match = SINGLE_RANGE.exec(header.trim())
  if (!match) return null

  const rawStart = match[1]
  const rawEnd = match[2]
  if (!rawStart && !rawEnd) return null

  if (!rawStart) {
    // 后缀区间：取最后 N 字节。
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return 'unsatisfiable'
    if (suffix >= total) return { start: 0, end: total - 1 }
    return { start: total - suffix, end: total - 1 }
  }

  const start = Number(rawStart)
  if (!Number.isFinite(start) || start >= total) return 'unsatisfiable'

  if (!rawEnd) return { start, end: total - 1 }

  const end = Number(rawEnd)
  // start > end 属于语法非法：忽略 Range，按 200 返回，而不是 416。
  if (!Number.isFinite(end) || end < start) return null

  return { start, end: Math.min(end, total - 1) }
}
