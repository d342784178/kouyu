/**
 * 设备身份（服务端签发，httpOnly cookie）。
 *
 * 为什么不让客户端传 clientId：客户端可控的 ID 当身份，等于任何人把别人的 ID
 * 填进请求就能读写他人的复习册。身份由服务端签发并放在 httpOnly cookie 里。
 *
 * 准确的能力边界（别把 httpOnly 当成签名）：
 * httpOnly 挡住的是「页面脚本读取」，挡不住「设备所有者手工设置同名 cookie」。
 * 所以本标识的保证是「不可猜」（UUIDv4 122 bit 随机），不是「不可伪造」；
 * 一期靠「猜不到 + 换设备即换复习册」的擦除成本接受这一点。
 * 二期接账号体系时 device_id 迁移为 user_id，身份由登录态断言。
 *
 * 一期只有设备身份（没有账号体系）：换设备 = 换复习册。等接入登录后，
 * device_id 迁移为 user_id，表结构里已经按这个方向留好了字段。
 */

export const DEVICE_COOKIE = 'deviceId'

/** cookie 有效期一年；复习册是长期数据，不该在关浏览器时丢 */
const MAX_AGE = 60 * 60 * 24 * 365

/**
 * 合法设备 id 的形状。
 *
 * 校验形状而不是信任任意字符串的理由：这个值会被拼进主键
 * （user_vocab.id = `{deviceId}_{sw}`）并当 SQL 参数用，放任任意长度/字符
 * 等于把主键空间交给调用方；畸形值一旦写进 cookie 会永久留在浏览器里。
 * 只认 UUID，非法值当「没有身份」重新签发。
 */
const DEVICE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function readDeviceId(request: Request): string | null {
  const header = request.headers.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    if (part.slice(0, idx).trim() !== DEVICE_COOKIE) continue
    const value = part.slice(idx + 1).trim()
    // 伪造者能设置同名 cookie，但只能设置成合法 UUID 形状：脏值进不了主键。
    return DEVICE_ID_RE.test(value) ? value : null
  }
  return null
}

/** 不依赖 crypto 的 UUID v4 生成（Node 18+ 有 globalThis.crypto） */
export function newDeviceId(): string {
  return globalThis.crypto.randomUUID()
}

export function deviceCookieHeader(deviceId: string): string {
  // Secure：线上（https）不该让身份走明文；本地 http 下浏览器会忽略该属性而非拒收，
  // 所以开发环境仍可用，不必按 NODE_ENV 分叉。
  return `${DEVICE_COOKIE}=${deviceId}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${MAX_AGE}; Secure`
}

/**
 * 取设备身份；没有就签发一个。
 *
 * 返回的 setCookie 由调用方挂到响应上——同一响应里签发的 cookie 浏览器立刻生效，
 * 所以首次访问不需要「先拿 cookie 再重试」的二次请求。
 */
export function resolveDevice(request: Request): { deviceId: string; setCookie?: string } {
  const existing = readDeviceId(request)
  if (existing) return { deviceId: existing }
  const deviceId = newDeviceId()
  return { deviceId, setCookie: deviceCookieHeader(deviceId) }
}
