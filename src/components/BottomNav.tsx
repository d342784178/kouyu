'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { motion } from 'framer-motion'

// 场景学习自定义图标
function SceneIcon({ active }: { active: boolean }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={active ? 'text-[#4F7CF0]' : 'text-gray-400'}
    >
      <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
      <line x1="8" y1="21" x2="16" y2="21" />
      <line x1="12" y1="17" x2="12" y2="21" />
    </svg>
  )
}

// 首页图标
function HomeIcon({ active }: { active: boolean }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={active ? 'text-[#4F7CF0]' : 'text-gray-400'}
    >
      <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <polyline points="9 22 9 12 15 12 15 22" />
    </svg>
  )
}

// 复习册图标：卡片叠放（比书本更贴「我收藏的词」这件事，书本留给短语库）
function VocabIcon({ active }: { active: boolean }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={active ? 'text-[#4F7CF0]' : 'text-gray-400'}
    >
      <rect x="3" y="8" width="14" height="12" rx="2" />
      <path d="M7 5h11a2 2 0 0 1 2 2v9" />
      <path d="M7 13h6" />
    </svg>
  )
}

// 个人中心图标
function UserIcon({ active }: { active: boolean }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={active ? 'text-[#4F7CF0]' : 'text-gray-400'}
    >
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  )
}

const navItems = [
  {
    path: '/',
    label: '首页',
    icon: HomeIcon,
  },
  {
    path: '/scene',
    label: '场景学习',
    icon: SceneIcon,
  },
  {
    // 第三位是复习册：它承接的是「我学过的词」，与首页/场景学习同属学习主链路。
    // 短语库被挤下去之后仍有入口（首页的短语库卡片）；它和短语详情是复习册的二级页。
    path: '/vocab-book',
    label: '复习册',
    icon: VocabIcon,
  },
  {
    path: '/profile',
    label: '我的',
    icon: UserIcon,
  },
]

export default function BottomNav() {
  const pathname = usePathname()

  const isActive = (path: string) => {
    if (path === '/') return pathname === '/'
    if (path === '/scene') return pathname.startsWith('/scene') || pathname.startsWith('/topic')
    // 短语库 / 短语详情从首页进入，视觉上归在复习册下：用户进到这里时导航不再全部失联。
    if (path === '/vocab-book') {
      return pathname.startsWith('/vocab-book') || pathname.startsWith('/phrase-library') || pathname.startsWith('/phrase-detail')
    }
    return pathname.startsWith(path)
  }

  const items = navItems

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 bg-white border-t border-gray-100 bottom-nav-shadow safe-bottom">
      {/*
        内容高度由 --bottom-nav-h 决定（减 1px 补 nav 自己的 border-t）：导航真实盒高
        必须恰好等于 --bottom-reserve 里属于导航的那一段。之前这里靠内容撑高（16+60+1=77），
        而 token 写的是 80，固定底栏与页内容之间因此长期存在 3px 灰缝，各页只能自己拿
        白底去盖（糊在症状上）。让盒高受 token 约束，缝在根上就没有了。
      */}
      <div className="max-w-[430px] mx-auto flex h-[calc(var(--bottom-nav-h)-1px)] items-center justify-around px-2 py-1">
        {items.map(({ path, label, icon: Icon }) => {
          const active = isActive(path)
          return (
            <Link
              key={path + label}
              href={path}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl transition-colors ${
                active ? 'text-[#4F7CF0]' : 'text-gray-400 hover:text-gray-600'
              }`}
            >
              <motion.div
                whileTap={{ scale: 0.9 }}
                transition={{ duration: 0.1 }}
                className="[&_svg]:h-[21px] [&_svg]:w-[21px]"
              >
                <Icon active={active} />
              </motion.div>
              <span
                className={`text-[10.5px] transition-all ${
                  active ? 'font-medium text-[#4F7CF0]' : ''
                }`}
              >
                {label}
              </span>
              {active && (
                <div
                  className="absolute bottom-0.5 w-1 h-1 rounded-full bg-[#4F7CF0]"
                  aria-hidden="true"
                />
              )}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
