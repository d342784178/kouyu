'use client'

import { useTranslations } from 'next-intl'
import PageShell from '@/components/ui/PageShell'
import PageHead from '@/components/ui/PageHead'
import Paper from '@/components/ui/Paper'
import InkPill from '@/components/ui/InkPill'
import TopBar from '@/components/ui/TopBar'
import { useRouter } from '@/i18n/navigation'
import { useAuthLogin } from '@/hooks/useAuthLogin'
import type { AuthLoginErrorKey } from '@/hooks/useAuthLogin'

interface LoginClientProps {
  locale: string
  next: string
  googleEnabled: boolean
  initialErrorKey: AuthLoginErrorKey | null
}

/**
 * 独立登录页视图（L4）：只装配 Hook 与展示组件。
 *
 * 一屏一个主行动：邮箱步骤的主按钮是「获取验证码」，验证码步骤是「登录 / 注册」；
 * Google 与「更换邮箱 / 重新发送」用纸面按钮或文字链，不造第二个实心墨胶囊。
 */
export default function LoginClient({ locale, next, googleEnabled, initialErrorKey }: LoginClientProps) {
  const t = useTranslations('auth')
  const router = useRouter()
  const {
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
  } = useAuthLogin({ next, locale, initialErrorKey })

  const busy = sending || verifying || googleBusy
  const inputClass =
    'h-11 w-full rounded-[12px] border border-hairline bg-card px-3 text-[14px] text-ink outline-none placeholder:text-faint focus:border-ink'

  return (
    <PageShell haze="home">
      <TopBar
        onBack={() => router.back()}
        trailing={<span aria-hidden className="h-9 w-9" />}
      />

      <div className="px-5 pt-3">
        <PageHead title={t('login.title')} sub={t('login.subtitle')} />

        <div className="mt-5">
          <Paper pad="none" className="p-4">
            {googleEnabled ? (
              <>
                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  disabled={busy}
                  className="flex h-11 w-full items-center justify-center gap-2.5 rounded-[12px] border border-hairline bg-card text-[13px] font-semibold text-ink transition-opacity disabled:opacity-50"
                >
                  <GoogleMark />
                  <span>{t('login.google')}</span>
                </button>

                <div className="my-4 flex items-center gap-3">
                  <span className="h-px flex-1 bg-hairline" />
                  <span className="text-[11px] text-muted">{t('login.or')}</span>
                  <span className="h-px flex-1 bg-hairline" />
                </div>
              </>
            ) : null}

            {stage === 'email' ? (
              <div className="space-y-3">
                <label className="block">
                  <span className="mb-1.5 block text-[11.5px] text-muted">
                    {t('login.emailLabel')}
                  </span>
                  <input
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void sendCode()
                      }
                    }}
                    placeholder={t('login.emailPlaceholder')}
                    className={inputClass}
                    aria-label={t('login.emailLabel')}
                  />
                </label>

                <InkPill type="button" onClick={() => void sendCode()} wide disabled={sending} className="h-11 text-[13px]">
                  {sending ? t('login.sending') : t('login.sendCode')}
                </InkPill>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-[12px] text-muted">
                  {t('login.codeSentTo', { email: email.trim() })}
                </p>

                <label className="block">
                  <span className="mb-1.5 block text-[11.5px] text-muted">
                    {t('login.codeLabel')}
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void verifyCode()
                      }
                    }}
                    placeholder={t('login.codePlaceholder')}
                    className={inputClass}
                    aria-label={t('login.codeLabel')}
                  />
                </label>

                <InkPill type="button" onClick={() => void verifyCode()} wide disabled={verifying} className="h-11 text-[13px]">
                  {verifying ? t('login.verifying') : t('login.verify')}
                </InkPill>

                <div className="flex items-center justify-between text-[12px] text-muted">
                  <button type="button" onClick={backToEmail} className="underline underline-offset-2">
                    {t('login.changeEmail')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void resendCode()}
                    disabled={resendIn > 0 || sending}
                    className="underline underline-offset-2 disabled:opacity-45 disabled:no-underline"
                  >
                    {resendIn > 0 ? t('login.resend', { seconds: resendIn }) : t('login.sendCode')}
                  </button>
                </div>
              </div>
            )}

            {errorKey ? (
              <p
                role="alert"
                onClick={clearError}
                className="mt-3 rounded-[10px] bg-chip px-3 py-2 text-[12px] text-ember-ink"
              >
                {t(`login.${errorKey}`)}
              </p>
            ) : null}
          </Paper>

          <p className="mt-4 text-center text-[11.5px] text-faint">
            {t('login.continueAfterLogin')}
          </p>

          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={() => router.push('/')}
              className="text-[12px] text-muted underline decoration-[var(--tick)] decoration-1 underline-offset-[3px]"
            >
              {t('login.backHome')}
            </button>
          </div>
        </div>
      </div>
    </PageShell>
  )
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden focusable="false">
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z"
      />
      <path
        fill="#FBBC05"
        d="M3.97 10.72A5.4 5.4 0 0 1 3.69 9c0-.6.1-1.18.28-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.05l3.01-2.33Z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.9 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z"
      />
    </svg>
  )
}
