'use client'

import { useTranslations } from 'next-intl'
import { Link, usePathname } from '@/i18n/navigation'
import Icon from './ui/Icon'
import type { IconName } from './ui/Icon'

/**
 * 全局底部导航：一枚浮起的胶囊，四个 tab。
 *
 * 视觉契约（Dawn）：
 * - 选中 = 墨色实心胶囊（图标 + 文字），未选中 = 只有图标。原型里没有
 *   「图标下方小圆点」这一层——选中态本身已经是最大的一块墨，再叠一个点
 *   就是同一件事说两遍。
 * - 胶囊浮在内容之上，底部有 136px 渐隐（内容滚到下面不会硬切在胶囊背后）。
  * - 胶囊叠 paper + dock 影呈现纸卡高度；整枚 tab 按压收缩（.nav-tab，
  *   选中态与 .ink-pill 同为 transform scale(.98) 且保留 --shadow-pill，未选中轻染 chip）。
 *
 * 空间契约（不要动）：
 * - 外层 <nav> 只负责定位（fixed + z-50 + 安全区 padding），不设高度；
 * - 内容盒高度必须写成 h-[calc(var(--bottom-nav-h)-1px)]，由 token 决定，
 *   不允许再由内容（图标 + 文字 + padding）反推——v1.86 之前正是靠内容
 *   撑高，导航带比导航本身高 3px，各页只能拿白底去盖那条缝。
 * - 导航在不在由 AppShell 按路由决定，这里不接收任何「显示/隐藏/变体」参数。
 */

const NAV_ITEMS: { path: string; key: 'home' | 'scenes' | 'vocabBook' | 'profile'; icon: IconName }[] = [
  { path: '/', key: 'home', icon: 'home' },
  // 第三位是复习册：它承接的是「我学过的词」，与首页/场景学习同属学习主链路。
  // 短语库被挤下去之后仍有入口（首页的短语库卡片）；它和短语详情是复习册的二级页。
  { path: '/scene', key: 'scenes', icon: 'compass' },
  { path: '/vocab-book', key: 'vocabBook', icon: 'book' },
  { path: '/profile', key: 'profile', icon: 'user' },
]

export default function BottomNav() {
  const pathname = usePathname() ?? '/'
  const t = useTranslations('nav')

  const isActive = (path: string) => {
    if (path === '/') return pathname === '/'
    if (path === '/scene') return pathname.startsWith('/scene') || pathname.startsWith('/topic')
    // 短语库 / 短语详情视觉上归在复习册下：用户进到这里时导航不再全部失联。
    if (path === '/vocab-book') {
      return (
        pathname.startsWith('/vocab-book') ||
        pathname.startsWith('/phrase-library') ||
        pathname.startsWith('/phrase-detail')
      )
    }
    return pathname.startsWith(path)
  }

  return (
    <nav className="nav-float pointer-events-none fixed inset-x-0 bottom-0 z-50">
      {/* 渐隐层不在这里：它必须画在「页面贴底动作区」之下、又在滚动内容之上，
          而 <nav> 是 z-50 的定位祖先，放进来就永远盖住动作区（墨胶囊会被洗成灰）。
          现在它挂在外壳层（AppShell 的 .nav-fade，z-40），见 globals.css。 */}
      <div className="relative mx-auto flex h-[calc(var(--bottom-nav-h)-1px)] max-w-[430px] items-center px-4">
        {/* 与示范/精学/输入底栏共用 globals.css 的 .dock（半透明纸白 + 16px 模糊）；
            外层 nav 已留 14px 离底间距，胶囊真正悬在页面的晨光与雾团之上。 */}
        <div className="dock pointer-events-auto flex-1 justify-between">
          {NAV_ITEMS.map(({ path, key, icon }) => {
            const active = isActive(path)
            const label = t(key)
            return (
              <Link
                key={path}
                href={path}
                aria-current={active ? 'page' : undefined}
                data-active={active ? 'true' : 'false'}
                className={[
                  'nav-tab inline-flex h-[50px] min-w-[50px] items-center justify-center gap-[6px] rounded-full px-[11px]',
                  active ? 'bg-ink text-on-ink' : 'text-muted',
                ].join(' ')}
              >
                <span className="inline-flex">
                  <Icon name={icon} size={19} strokeWidth={active ? 1.9 : 1.6} />
                </span>
                {/*
                  原型只有激活项带文字：`.tab.active` 里才有 <span>，其余三枚是纯图标。
                  未选中时把名字放进 sr-only——读屏要念得出来，视觉上必须干净。
                */}
                {active ? (
                  <span className="text-[10.5px] font-semibold leading-none">{label}</span>
                ) : (
                  <span className="sr-only">{label}</span>
                )}
              </Link>
            )
          })}
        </div>
      </div>
    </nav>
  )
}
