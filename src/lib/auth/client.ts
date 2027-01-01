'use client'

import { createAuthClient } from 'better-auth/react'
import { emailOTPClient } from 'better-auth/client/plugins'

/**
 * Better Auth 浏览器客户端（L0，仅客户端）。
 *
 * 不传 baseURL：1.3.34 的 `getClientConfig` 在浏览器下自动取 `window.location.origin`；
 * 手写相对路径会在 OAuth 回调场景丢失 origin。
 * 这里只暴露认证动作，服务端配置（secret、适配器）不进入浏览器包（P-04）。
 */
export const authClient = createAuthClient({
  plugins: [emailOTPClient()],
})
