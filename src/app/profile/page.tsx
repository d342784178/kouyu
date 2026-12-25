'use client'

import PageShell from '@/components/ui/PageShell'
import Paper from '@/components/ui/Paper'
import PaperList from '@/components/ui/PaperList'
import SectionHead from '@/components/ui/SectionHead'
import Icon from '@/components/ui/Icon'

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
  { mark: '初', label: '初学者', desc: '学习 10 个短语', unlocked: true },
  { mark: '坚', label: '坚持者', desc: '连续学习 7 天', unlocked: true },
  { mark: '词', label: '词汇达人', desc: '学习 50 个短语', unlocked: true },
  { mark: '·', label: '未解锁', desc: '再学 20 个短语', unlocked: false },
  { mark: '·', label: '未解锁', desc: '连续学习 30 天', unlocked: false },
  { mark: '·', label: '未解锁', desc: '完成一次综合演练', unlocked: false },
]

const menuItems = [
  { icon: 'bulb' as const, label: '学习提醒设置' },
  { icon: 'clock' as const, label: '学习记录' },
  { icon: 'book' as const, label: '收藏的短语' },
  { icon: 'sliders' as const, label: '应用设置' },
]

export default function Profile() {
  const progress = mockUserProgress
  const learnedRatio = Math.min(progress.todayLearned / progress.todayTarget, 1)
  const minuteRatio = Math.min(progress.todayMinutes / progress.todayTargetMinutes, 1)
  const unlocked = achievements.filter((a) => a.unlocked).length
  /** 原型 .stat-trio 的三格：只有数字与说明行，没有单位后缀。 */
  const figures = [
    { label: '累计短语', value: progress.totalLearned },
    { label: '连续天数', value: progress.consecutiveDays },
    { label: '今日分钟', value: progress.todayMinutes },
  ]

  return (
    <PageShell glow="g4" haze="home">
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
          语
        </span>
        <div className="min-w-0">
          <h1 className="serif truncate text-[22px] leading-[1.2] tracking-[-0.35px] text-ink">英语学习者</h1>
          <p className="mt-[3px] text-[11px] text-muted">每天进步一点点</p>
        </div>
      </div>

      {/* 连续天数：只写一句，不写「超越 85% 的学习者」这类无法验证的比较 */}
      <div className="px-5 pt-2.5">
        <p className="flex items-center gap-1.5 text-[10px] text-muted">
          <Icon name="flame" size={12} className="text-ember" />
          连续学习 <b className="num text-[10px] font-semibold text-ink">{progress.consecutiveDays}</b> 天
        </p>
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
          <SectionHead title="今日进度" meta={`${progress.todayLearned} / ${progress.todayTarget}`} />
          <div className="mt-3 space-y-3">
            <div>
              {/* 原型 .prog-row：左 11px 次灰标签、右 11px/600 墨色等宽读数；
                  条是 .bar（3px、2px 圆角、--chip 底）+ .bar i（余烬橙 #F07A3B 实色），
                  不是「墨色填充条 + 右侧淡灰说明」。 */}
              <div className="flex items-baseline justify-between text-[11px] text-muted">
                <span>今日学习</span>
                <span>
                  <b className="num font-semibold text-ink">
                    {progress.todayTarget - progress.todayLearned}
                  </b>{' '}
                  个待学
                </span>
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
                <span>学习时长</span>
                <b className="num font-semibold text-ink">{progress.todayMinutes} 分钟</b>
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
          <SectionHead title="成就徽章" meta={`${unlocked} / ${achievements.length} 已解锁`} />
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
                  {ach.mark}
                </span>
                <b className="mt-1 block truncate text-[10.5px] font-semibold text-text-body">{ach.label}</b>
                <span className="mt-0.5 block truncate text-[9px] text-faint">{ach.desc}</span>
              </Paper>
            ))}
          </div>
        </div>

        <div>
          <SectionHead title="设置" />
          <div className="mt-1.5">
            <PaperList>
              {menuItems.map(({ icon, label }) => (
                <div
                  key={label}
                  className="flex w-full items-center gap-3 px-[14px] py-[13px] text-left"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-chip text-muted">
                    <Icon name={icon} size={14} />
                  </span>
                  <span className="flex-1 text-[12px] text-text-body">{label}</span>
                  <Icon name="chevron-right" size={14} className="text-faint" />
                </div>
              ))}
            </PaperList>
          </div>
        </div>

        {/* 退出登录是低频破坏性动作：文字链居中，不做成和主行动同重量的按钮 */}
        <div className="flex justify-center pb-6 pt-3">
          <span className="text-[11.5px] text-faint underline decoration-[var(--tick)] decoration-1 underline-offset-[3px]">
            退出登录
          </span>
        </div>
      </div>
    </PageShell>
  )
}
