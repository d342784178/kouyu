import type { Metadata, Viewport } from 'next'
import '../styles/globals.css'
import BottomNav from '../components/BottomNav'
import { VConsoleInit } from '../components/VConsoleInit'
import GlobalAudioController from './_shared/audio/GlobalAudioController'
import VocabHost from './_shared/vocab/VocabHost'

// 引入Font Awesome CSS
import '@fortawesome/fontawesome-free/css/all.min.css'

export const metadata: Metadata = {
  title: '语习集',
  description: '聚焦日常常用英文短语学习的AI驱动型移动端APP',
}

// viewport-fit=cover 是 env(safe-area-inset-*) 生效的前提（iOS 刘海 / Home Indicator）。
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#F5F6FA',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="zh-CN">
      <body className="bg-[#F5F6FA]">
        <VConsoleInit />
        <GlobalAudioController />
        {/* 单词功能装配件：提供 useVocab 上下文 + 全站唯一的词卡抽屉 */}
        <VocabHost>
          {/* 主要内容：底部留出整条导航带（--bottom-reserve 含安全区，见 globals.css） */}
          <main className="pb-[var(--bottom-reserve)]">
            {children}
          </main>
        </VocabHost>
        
        {/* 底部导航 */}
        <BottomNav />
      </body>
    </html>
  )
}
