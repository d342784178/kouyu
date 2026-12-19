import type { Metadata, Viewport } from 'next'
import '../styles/globals.css'
import BottomNav from '../components/BottomNav'
import { VConsoleInit } from '../components/VConsoleInit'
import GlobalAudioController from './_shared/audio/GlobalAudioController'
import VocabHost from './_shared/vocab/VocabHost'
import DictionaryProvider from './_shared/dict/DictionaryProvider'
import { getDictionarySnapshot } from '@/lib/db/dictionary'
import { emptySnapshot } from '@/lib/dictionary/snapshot'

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
  themeColor: '#F2F4F8',
}

/**
 * 字典在服务端预取后传给 DictionaryProvider：首帧直接是中文文案，不会先闪一遍 key。
 * 预取失败不阻断整站（字典挂了其他功能不一定要跟着 500），但必须把失败显式交出去：
 * 页面用兜底 key，Provider 顶部给可重试的告警条（ARCH-019）。
 */
async function loadDictionary(): Promise<{ snapshot: Awaited<ReturnType<typeof getDictionarySnapshot>>; error: string | null }> {
  try {
    return { snapshot: await getDictionarySnapshot(), error: null }
  } catch (error) {
    console.error('[layout] 字典预取失败，首帧将使用 key 兜底:', error)
    // 只把稳定机器码交给 UI：原始错误含 SQL 片段，不能出现在告警条里（细节留在服务端日志）
    return { snapshot: emptySnapshot(), error: 'DICTIONARY_LOAD_FAILED' }
  }
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const dict = await loadDictionary()
  return (
    <html lang="zh-CN">
      <body className="bg-[#F2F4F8]">
        <VConsoleInit />
        <GlobalAudioController />
        {/* 单词功能装配件：提供 useVocab 上下文 + 全站唯一的词卡抽屉 */}
        <DictionaryProvider initialSnapshot={dict.snapshot} initialError={dict.error}>
          <VocabHost>
            {/* 主要内容：底部留出整条导航带（--bottom-reserve 含安全区，见 globals.css） */}
            <main className="pb-[var(--bottom-reserve)]">
              {children}
            </main>
          </VocabHost>
        </DictionaryProvider>
        
        {/* 底部导航 */}
        <BottomNav />
      </body>
    </html>
  )
}
