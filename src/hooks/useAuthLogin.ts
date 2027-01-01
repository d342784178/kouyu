'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { authClient } from '@/lib/auth/client'
import { loginPath } from '@/lib/auth/next-path'

/**
 * 登录页交互编排（L1）：副作用、并发、竞态与定时器全部归这里（P-06 / P-21）。
 *
 * 页面只负责把 email/code 输入与按钮接到返回的状态和动作上；文案由页面按
 * 错误 key 翻译（Hook 不持有业务文案）。
 *
 * 竞态处理：每次发请求自增 generation；晚到的响应发现代数已变就不再写回状态。
 * 重发倒计时由 effect 拥有并在卸载/归零时清理，不用裸 setInterval。
 */

export type AuthLoginErrorKey =
  | 'emailInvalid'
  | 'codeInvalid'
  | 'sendFailed'
  | 'verifyFailed'
  | 'googleFailed'
  | 'genericError'

export type AuthLoginStage = 'email' | 'code'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CODE_RE = /^\d{6}$/
const RESEND_SECONDS = 60

export interface UseAuthLoginOptions {
  /** 登录成功后的回跳地址（已由登录页校验为站内路径，含 locale 前缀） */
  next: string
  locale: string
  /** OAuth 失败回跳带入的初始错误（与内部 errorKey 同一来源，可被 clearError 清掉） */
  initialErrorKey?: AuthLoginErrorKey | null
  /** 测试注入用：默认用 window.location.assign 整页跳转 */
  navigate?: (url: string) => void
}

export interface UseAuthLoginResult {
  stage: AuthLoginStage
  email: string
  code: string
  sending: boolean
  verifying: boolean
  googleBusy: boolean
  resendIn: number
  errorKey: AuthLoginErrorKey | null
  setEmail: (value: string) => void
  setCode: (value: string) => void
  sendCode: () => Promise<void>
  resendCode: () => Promise<void>
  verifyCode: () => Promise<void>
  signInWithGoogle: () => Promise<void>
  backToEmail: () => void
  clearError: () => void
}

export function useAuthLogin(options: UseAuthLoginOptions): UseAuthLoginResult {
  const { next, locale, navigate } = options
  const [stage, setStage] = useState<AuthLoginStage>('email')
  const [email, setEmailState] = useState('')
  const [code, setCodeState] = useState('')
  const [sending, setSending] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [googleBusy, setGoogleBusy] = useState(false)
  const [resendIn, setResendIn] = useState(0)
  const [errorKey, setErrorKey] = useState<AuthLoginErrorKey | null>(options.initialErrorKey ?? null)

  const generationRef = useRef(0)
  const mountedRef = useRef(true)
  // 进行中锁（存所属 generation）：Enter 连按/双击不得再次发起请求，否则第二次请求会覆盖
  // 第一次的 generation，第一次成功响应被当作旧代丢弃，而第二次拿到 INVALID_OTP 显示成验证码错误。
  // 存代数而不是布尔，保证旧请求的 finally 不会误清掉新请求的锁。
  const sendingGenRef = useRef<number | null>(null)
  const verifyingGenRef = useRef<number | null>(null)
  const googleGenRef = useRef<number | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      generationRef.current += 1
    }
  }, [])

  useEffect(() => {
    if (resendIn <= 0) return
    const timer = window.setTimeout(() => {
      setResendIn((seconds) => (seconds > 0 ? seconds - 1 : 0))
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [resendIn])

  const setEmail = useCallback((value: string) => {
    setEmailState(value)
    setErrorKey(null)
  }, [])

  const setCode = useCallback((value: string) => {
    setCodeState(value)
    setErrorKey(null)
  }, [])

  const clearError = useCallback(() => setErrorKey(null), [])

  const requestCode = useCallback(
    async (targetEmail: string): Promise<void> => {
      if (sendingGenRef.current !== null) return
      const trimmed = targetEmail.trim()
      if (!EMAIL_RE.test(trimmed)) {
        setErrorKey('emailInvalid')
        return
      }
      const generation = ++generationRef.current
      sendingGenRef.current = generation
      setSending(true)
      setErrorKey(null)
      try {
        const { error } = await authClient.emailOtp.sendVerificationOtp({
          email: trimmed,
          type: 'sign-in',
        })
        if (!mountedRef.current || generation !== generationRef.current) return
        if (error) {
          setErrorKey('sendFailed')
          return
        }
        setStage('code')
        setResendIn(RESEND_SECONDS)
      } catch {
        if (!mountedRef.current || generation !== generationRef.current) return
        setErrorKey('sendFailed')
      } finally {
        if (sendingGenRef.current === generation) sendingGenRef.current = null
        if (mountedRef.current && generation === generationRef.current) setSending(false)
      }
    },
    [],
  )

  const sendCode = useCallback(async () => {
    await requestCode(email)
  }, [email, requestCode])

  const resendCode = useCallback(async () => {
    if (resendIn > 0 || sending) return
    await requestCode(email)
  }, [email, resendIn, requestCode, sending])

  const verifyCode = useCallback(async () => {
    if (verifyingGenRef.current !== null) return
    const trimmedEmail = email.trim()
    const trimmedCode = code.trim()
    if (!CODE_RE.test(trimmedCode)) {
      setErrorKey('codeInvalid')
      return
    }
    const generation = ++generationRef.current
    verifyingGenRef.current = generation
    setVerifying(true)
    setErrorKey(null)
    try {
      const { error } = await authClient.signIn.emailOtp({
        email: trimmedEmail,
        otp: trimmedCode,
      })
      if (!mountedRef.current || generation !== generationRef.current) return
      if (error) {
        setErrorKey('verifyFailed')
        return
      }
      if (navigate) navigate(next)
      else window.location.assign(next)
    } catch {
      if (!mountedRef.current || generation !== generationRef.current) return
      setErrorKey('verifyFailed')
    } finally {
      if (verifyingGenRef.current === generation) verifyingGenRef.current = null
      if (mountedRef.current && generation === generationRef.current) setVerifying(false)
    }
  }, [code, email, navigate, next])

  const signInWithGoogle = useCallback(async () => {
    if (googleGenRef.current !== null) return
    const generation = ++generationRef.current
    googleGenRef.current = generation
    setGoogleBusy(true)
    setErrorKey(null)
    let redirecting = false
    try {
      const { error } = await authClient.signIn.social({
        provider: 'google',
        callbackURL: next,
        // 失败回到登录页时保留 next（loginPath 内已校验站内路径），
        // 否则改走邮箱 OTP 登录后会丢回跳目标落到首页
        errorCallbackURL: loginPath(locale, next),
      })
      if (!mountedRef.current) return
      if (generation !== generationRef.current) return
      if (error) {
        setErrorKey('googleFailed')
        return
      }
      // 成功时 client 的 redirectPlugin 会把 window.location 跳到 Google；
      // 保持 busy 直到页面卸载，避免按钮闪回可点状态。
      redirecting = true
    } catch {
      if (!mountedRef.current || generation !== generationRef.current) return
      setErrorKey('googleFailed')
    } finally {
      if (!redirecting) {
        if (googleGenRef.current === generation) googleGenRef.current = null
        if (mountedRef.current && generation === generationRef.current) setGoogleBusy(false)
      }
    }
  }, [locale, next])

  const backToEmail = useCallback(() => {
    generationRef.current += 1
    sendingGenRef.current = null
    verifyingGenRef.current = null
    googleGenRef.current = null
    setStage('email')
    setCodeState('')
    setVerifying(false)
    setSending(false)
    setGoogleBusy(false)
    setErrorKey(null)
  }, [])

  return {
    stage,
    email,
    code,
    sending,
    verifying,
    googleBusy,
    resendIn,
    errorKey,
    setEmail,
    setCode,
    sendCode,
    resendCode,
    verifyCode,
    signInWithGoogle,
    backToEmail,
    clearError,
  }
}
