import { Resend } from 'resend'
import { DEFAULT_LOCALE, isAppLocale, localeFromAcceptLanguage, type AppLocale } from '@/i18n/locales'
import { getServerT } from '@/i18n/messages'

/**
 * 登录验证码邮件（L0，仅服务端）。
 *
 * 唯一发信实现：换供应商（Resend → Brevo/SMTP）只改这一处。
 * 发送失败必须抛出：调用方（sendVerificationOTP）await 它，失败要显式返回给登录页（P-18）。
 */

/** 从请求头取用户界面语言：cookie NEXT_LOCALE → Accept-Language → 默认 en */
export function emailLocaleFromRequest(request?: Request): AppLocale {
  const cookie = request?.headers.get('cookie') ?? ''
  const match = /(?:^|;\s*)NEXT_LOCALE=([^;]+)/.exec(cookie)
  if (match) {
    try {
      const raw = decodeURIComponent(match[1])
      if (isAppLocale(raw)) return raw
    } catch {
      // 畸形 cookie（如截断的百分号编码）不能把发码请求打成 500，回退请求头/默认语言
    }
  }
  return localeFromAcceptLanguage(request?.headers.get('accept-language')) ?? DEFAULT_LOCALE
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export async function sendOtpEmail(input: {
  to: string
  otp: string
  locale: AppLocale
}): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.AUTH_EMAIL_FROM
  if (!apiKey || !from) {
    throw new Error('RESEND_API_KEY / AUTH_EMAIL_FROM 未配置，无法发送登录验证码')
  }

  const t = await getServerT(input.locale, 'auth')
  const subject = t('otp.subject')
  const text = t('otp.text', { code: input.otp })
  const code = escapeHtml(input.otp)
  const html = `<p>${escapeHtml(t('otp.greeting'))}</p><p style="font-size:28px;letter-spacing:6px;font-weight:600">${code}</p><p>${escapeHtml(t('otp.expiry'))}</p>`

  const resend = new Resend(apiKey)
  const { error } = await resend.emails.send({ from, to: input.to, subject, text, html })
  if (error) {
    throw new Error(`发送登录验证码失败: ${error.message}`)
  }
}
