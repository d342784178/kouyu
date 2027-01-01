/**
 * 登录回跳路径策略（L0 纯函数，无 IO/Next 依赖）。
 *
 * 单独成模块的原因：`require-login.ts` 要 import `next/headers` 与会话解析（服务端运行时），
 * 把纯路径判断放这里后，单测可直接导入本模块而无需伪造数据库/请求上下文。
 */

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/ // 含 \t \n \r；浏览器 URL 解析会剥离它们，可绕过 // 前缀检查

function isUnsafeRelativePath(value: string): boolean {
  if (!value.startsWith('/')) return true
  if (value.startsWith('//')) return true
  if (value.includes('\\')) return true
  if (CONTROL_CHARS.test(value)) return true
  return false
}

/**
 * 只接受站内相对路径，防开放重定向。
 *
 * 判据：以单个 `/` 开头；不含反斜杠/ASCII 控制字符；最多解码两层后仍满足上述条件
 * （防 `%2f%2f`、`%09//`、双重编码绕过）；拒绝跳回登录页自身（防重定向环）与 `/api/*`。
 */
export function isSafeNextPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) return false

  let current = value
  for (let round = 0; round < 2; round += 1) {
    if (isUnsafeRelativePath(current)) return false
    let decoded: string
    try {
      decoded = decodeURIComponent(current)
    } catch {
      return false
    }
    if (decoded === current) break
    current = decoded
    if (isUnsafeRelativePath(current)) return false
  }

  const pathname = current.split(/[?#]/, 1)[0]
  if (!pathname.startsWith('/')) return false
  if (/^\/api(?:\/|$)/i.test(pathname)) return false
  // 登录页自身（含 /zh/login、/en/login）会让回跳形成环
  if (/^\/(?:[a-z]{2}(?:-[a-z0-9]+)?\/)?login(?:\/|$)/i.test(pathname)) return false
  return true
}

export function sanitizeNextPath(value: unknown, fallback = '/'): string {
  return isSafeNextPath(value) ? value : fallback
}

/** 登录页地址：携带 locale 与回跳目标（next 含 locale 前缀，登录后整页跳回） */
export function loginPath(locale: string, next: string): string {
  const safeNext = isSafeNextPath(next) ? next : `/${locale}`
  return `/${locale}/login?next=${encodeURIComponent(safeNext)}`
}
