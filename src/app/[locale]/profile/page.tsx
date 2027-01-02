'use client'
import { useState } from 'react'
import { useAutoT } from '@/i18n/use-auto-t'
import { useTranslations } from 'next-intl'

import PageShell from '@/components/ui/PageShell'
import Paper from '@/components/ui/Paper'
import PaperList from '@/components/ui/PaperList'
import SectionHead from '@/components/ui/SectionHead'
import Icon from '@/components/ui/Icon'
import { authClient } from '@/lib/auth/client'
import { Link } from '@/i18n/navigation'
import LocaleSwitcher from './LocaleSwitcher'

/**
 * 我的：一个人此刻的读数，不是一张成就墙。
 *
 * 改造前的页面用整块橙色 header + 白卡 + 三色进度环 + 渐变横幅堆出「游戏化」观感，
 * 每一块都在喊自己最重要。这里的取舍是：
 *   · 身份只占一个层级——头像、名字、连续天数，没有第二条标语；
 *   · 三格读数是原型 .stat-trio：衬线 32 的数字在上、10.5 的说明在下，没有纸也没有分隔线；
 *   · 「今日进度」用两条细条表达，去掉进度环——环只能表达百分比，
 *     而学习者真正想知道的是「还差几个」；
 *   · 菜单是一张 PaperList，图标退到 chip 底，右侧只有箭头。
 * 数据仍是页面内的 mock（与改造前一致），这次只动呈现层。
 */

const mockUserProgress = {
  todayLearned: 12,
  todayTarget: 20,
  todayMinutes: 25,
  todayTargetMinutes: 60,
  consecutiveDays: 7,
  totalLearned: 156,
}

/** 徽章用纯文本代号而不是 emoji：emoji 在不同系统上色温和字重都不可控，
 *  一排彩色小图标会把整页的层级压平。未解锁的只显示实心点。 */
const achievements = [
  { mark: 'a_4ca906d84b5f', label: 'a_24daf11de177', desc: 'a_2cee680e33d5', unlocked: true },
  { mark: 'a_ad38d1f1a1a1', label: 'a_3f471bbae3a6', desc: 'a_9de950f56c49', unlocked: true },
  { mark: 'a_df99cc7931e6', label: 'a_a3a2202959e8', desc: 'a_119609b209f4', unlocked: true },
  { mark: '·', label: 'a_b25a509d561f', desc: 'a_cb7c80e31ff6', unlocked: false },
  { mark: '·', label: 'a_b25a509d561f', desc: 'a_239b9954759d', unlocked: false },
  { mark: '·', label: 'a_b25a509d561f', desc: 'a_814bdb1894ff', unlocked: false },
]

const menuItems = [
  { icon: 'bulb' as const, label: 'a_4e70741e1b3c' },
  { icon: 'clock' as const, label: 'a_c0e832d768c2' },
  { icon: 'book' as const, label: 'a_666d1ea3ca3e' },
]

export default function Profile() { const __t = useAutoT();
  const tAuth = useTranslations('auth')
  const { data: session, isPending, error: sessionError, refetch } = authClient.useSession()
  const [signOutBusy, setSignOutBusy] = useState(false)
  const [signOutFailed, setSignOutFailed] = useState(false)
  const user = session?.user ?? null
  // 会话查询失败不能冒充「未登录」：显式失败态 + 重试（P-18）
  const authUnavailable = !isPending && Boolean(sessionError)
  const displayName = isPending
    ? '\u00A0'
    : authUnavailable
      ? tAuth('profile.sessionError')
      : user
        ? user.name?.trim() || user.email
        : tAuth('profile.guestName')
  const displaySub = authUnavailable
    ? tAuth('profile.sessionHint')
    : user
      ? user.email
      : tAuth('profile.guestHint')

  // 单页一次性登出动作按 P-06 例外内联，不进通用 Hook；失败显式提示、成功再刷新
  const handleSignOut = async () => {
    if (signOutBusy) return
    setSignOutBusy(true)
    setSignOutFailed(false)
    try {
      const { error } = await authClient.signOut()
      if (error) {
        setSignOutFailed(true)
        return
      }
      window.location.reload()
    } catch {
      setSignOutFailed(true)
    } finally {
      setSignOutBusy(false)
    }
  }
  const progress = mockUserProgress
  const learnedRatio = Math.min(progress.todayLearned / progress.todayTarget, 1)
  const minuteRatio = Math.min(progress.todayMinutes / progress.todayTargetMinutes, 1)
  const unlocked = achievements.filter((a) => a.unlocked).length
  /** 原型 .stat-trio 的三格：只有数字与说明行，没有单位后缀。 */
  const figures = [
    { label: __t("a_e5fb6b161da1"), value: progress.totalLearned },
    { label: __t("a_c7a45a0fc0ab"), value: progress.consecutiveDays },
    { label: __t("a_f18af0d1952c"), value: progress.todayMinutes },
  ]

  return (
    <PageShell haze="home">
      {/* 头像 + 名字：原型 .profile-head（56 圆钮渐变底 + 22 衬线名 + 11 副行），
          不是索引页那种 31px 大标题——「我的」是个人信息页，标题跟着人走，不跟着页面走 */}
      <div className="relative z-[1] flex items-center gap-3 px-5 pt-4">
        <span
          aria-hidden
          className="serif grid h-14 w-14 shrink-0 place-items-center rounded-full text-[22px] text-[#6B4A34]"
          style={{
            background: 'linear-gradient(160deg, var(--peach-soft), var(--haze-mint))',
            boxShadow: '0 8px 18px rgba(240,122,59,.18)',
          }}
        >
          语</span>
        <div className="min-w-0 flex-1">
          <h1 className="serif truncate text-[22px] leading-[1.2] tracking-[-0.35px] text-ink">{displayName}</h1>
          <p className="mt-[3px] truncate text-[11px] text-muted">{displaySub}</p>
        </div>
        {authUnavailable ? (
          <button
            type="button"
            onClick={() => refetch()}
            className="shrink-0 rounded-full border border-hairline bg-card px-3 py-1.5 text-[11.5px] font-semibold text-ink"
          >
            {tAuth('profile.retry')}
          </button>
        ) : !isPending && !user ? (
          <Link
            href="/login"
            className="shrink-0 rounded-full border border-hairline bg-card px-3 py-1.5 text-[11.5px] font-semibold text-ink"
          >
            {tAuth('profile.loginCta')}
          </Link>
        ) : null}
      </div>

      {/* 连续天数：只写一句，不写「超越 85% 的学习者」这类无法验证的比较 */}
      <div className="px-5 pt-2.5">
        <p className="flex items-center gap-1.5 text-[10px] text-muted">
          <Icon name="flame" size={12} className="text-ember" />
          {__t("a_0c96c1e30dd9")}<b className="num text-[10px] font-semibold text-ink">{progress.consecutiveDays}</b> {__t("a_c3304d1e49e3")}</p>
      </div>

      <div className="mt-4 space-y-3 px-5">
        {/* 三格读数照抄原型 .stat-trio：3 列等宽、4px 列距、2px 内缩，每格「数字在上、
            说明在下」。改造前是纸卡 + 发丝线分隔 + 标签压在数字之上，读起来像三行备注。 */}
        <div className="grid grid-cols-3 gap-[4px] px-[2px] pt-[2px]">
          {figures.map((fig) => (
            <div key={fig.label}>
              <b className="serif num block text-[32px] font-normal leading-none tracking-[-0.7px] text-ink">
                {fig.value}
              </b>
              <span className="mt-[5px] block text-[10.5px] text-muted">{fig.label}</span>
            </div>
          ))}
        </div>

        <Paper pad="none" className="px-4 py-4">
          <SectionHead title={__t("a_e9da0382b7db")} meta={`${progress.todayLearned} / ${progress.todayTarget}`} />
          <div className="mt-3 space-y-3">
            <div>
              {/* 原型 .prog-row：左 11px 次灰标签、右 11px/600 墨色等宽读数；
                  条是 .bar（3px、2px 圆角、--chip 底）+ .bar i（余烬橙 #F07A3B 实色），
                  不是「墨色填充条 + 右侧淡灰说明」。 */}
              <div className="flex items-baseline justify-between text-[11px] text-muted">
                <span>{__t("a_c27144209bab")}</span>
                <span>
                  <b className="num font-semibold text-ink">
                    {progress.todayTarget - progress.todayLearned}
                  </b>{' '}
                  {__t("a_2d7b612f6d9a")}</span>
              </div>
              <div className="mt-[5px] h-[3px] overflow-hidden rounded-[2px] bg-chip">
                <span
                  className="block h-full rounded-[2px] bg-ember"
                  style={{ width: `${learnedRatio * 100}%` }}
                />
              </div>
            </div>
            <div>
              <div className="flex items-baseline justify-between text-[11px] text-muted">
                <span>{__t("a_a00fe5d31c57")}</span>
                <b className="num font-semibold text-ink">{progress.todayMinutes} {__t("a_28bf227b9bf7")}</b>
              </div>
              <div className="mt-[5px] h-[3px] overflow-hidden rounded-[2px] bg-chip">
                <span
                  className="block h-full rounded-[2px] bg-ember"
                  style={{ width: `${minuteRatio * 100}%` }}
                />
              </div>
            </div>
          </div>
        </Paper>

        <div>
          <SectionHead title={__t("a_d8de48965725")} meta={__t("a_abbad9f3351e", unlocked, achievements.length)} />
          <div className="mt-1.5 grid grid-cols-3 gap-2">
            {achievements.map((ach) => (
              <Paper
                key={ach.label + ach.desc}
                pad="none"
                className="px-2.5 py-3 text-center"
                >
                {/* 原型 .badge-cell：字形是 19px 衬线（不是圆底小图标），名字 10.5/600、条件 9 */}
                <span
                  className={'serif block text-[19px] leading-none ' + (ach.unlocked ? 'text-[#B4552A]' : 'text-[var(--faint)]')}
                >
                  {ach.mark === '·' ? ach.mark : __t(ach.mark)}
                </span>
                <b className="mt-1 block truncate text-[10.5px] font-semibold text-text-body">{__t(ach.label)}</b>
                <span className="mt-0.5 block truncate text-[9px] text-faint">{__t(ach.desc)}</span>
              </Paper>
            ))}
          </div>
        </div>

        <div>
          <SectionHead title={__t("a_7debf9cb0372")} />
          <div className="mt-1.5">
            <PaperList>
              {/* 管理后台入口仅对 admin 显示（角色来自服务端会话，客户端不参与权限判定） */}
              {user && (user as typeof user & { role?: string }).role === 'admin' ? (
                <Link href="/admin" className="block">
                  <div className="flex w-full items-center gap-3 px-[14px] py-[13px] text-left">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-chip text-muted">
                      <Icon name="bulb" size={14} />
                    </span>
                    <span className="flex-1 text-[12px] text-text-body">管理后台</span>
                    <Icon name="chevron-right" size={14} className="text-faint" />
                  </div>
                </Link>
              ) : null}
              <LocaleSwitcher />
              {menuItems.map(({ icon, label }) => (
                <div
                  key={label}
                  className="flex w-full items-center gap-3 px-[14px] py-[13px] text-left"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-chip text-muted">
                    <Icon name={icon} size={14} />
                  </span>
                  <span className="flex-1 text-[12px] text-text-body">{__t(label)}</span>
                  <Icon name="chevron-right" size={14} className="text-faint" />
                </div>
              ))}
            </PaperList>
          </div>
        </div>

        {/* 退出登录是低频破坏性动作：文字链居中，不做成和主行动同重量的按钮 */}
        <div className="flex flex-col items-center gap-2 pb-6 pt-3">
          {user ? (
            <>
              <button
                type="button"
                disabled={signOutBusy}
                onClick={() => void handleSignOut()}
                className="text-[11.5px] text-faint underline decoration-[var(--tick)] decoration-1 underline-offset-[3px] disabled:opacity-45"
              >
                {tAuth('profile.logout')}
              </button>
              {signOutFailed ? (
                <p role="alert" className="text-[11.5px] text-ember-ink">
                  {tAuth('profile.logoutFailed')}
                </p>
              ) : null}
            </>
          ) : authUnavailable ? null : (
            <Link
              href="/login"
              className="text-[11.5px] text-faint underline decoration-[var(--tick)] decoration-1 underline-offset-[3px]"
            >
              {tAuth('profile.loginCta')}
            </Link>
          )}
        </div>
      </div>
    </PageShell>
  )
}
