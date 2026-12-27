import type { Metadata, Viewport } from 'next'
import '../styles/globals.css'
import AppShell from './_shared/shell/AppShell'
import { VConsoleInit } from '../components/VConsoleInit'
import GlobalAudioController from './_shared/audio/GlobalAudioController'
import VocabHost from './_shared/vocab/VocabHost'
import DictionaryProvider from './_shared/dict/DictionaryProvider'
import { getDictionarySnapshot } from '@/lib/db/dictionary'
import { isDynamicServerUsage } from '@/lib/db'
import { staticFallbackSnapshot } from '@/lib/dictionary/snapshot'

export const metadata: Metadata = {
  title: '语习集',
  description: '聚焦日常常用英文短语学习的AI驱动型移动端APP',
}

// viewport-fit=cover 是 env(safe-area-inset-*) 生效的前提（iOS 刘海 / Home Indicator）。
// themeColor 取页面底色（--canvas）：地址栏与画布同色，刘海机型的顶边不会出现一条
// 与内容无关的冷灰（原来是 var(--canvas)，与 Dawn 的暖纸底不是同一个颜色）。
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#FAF8F5',
}

/**
 * 字典在服务端预取后传给 DictionaryProvider：首帧直接是中文文案，不会先闪一遍 key。
 * 预取超时/失败不阻断整站，改用构建期静态快照顶上（HC-002：接受字典变更延迟到下次构建），
 * 但必须把失败显式交出去，Provider 顶部保留可重试的告警条（ARCH-019）。
 */
async function loadDictionary(): Promise<{ snapshot: Awaited<ReturnType<typeof getDictionarySnapshot>>; error: string | null }> {
  try {
    return { snapshot: await getDictionarySnapshot(), error: null }
  } catch (error) {
    // 构建期动态渲染 bailout 是 Next 控制流而非故障：静态预渲染时靠静态中文快照出页
    if (!isDynamicServerUsage(error)) {
      console.error('[layout] 字典预取失败，首帧将使用静态中文快照兜底:', error)
    }
    // 只把稳定机器码交给 UI：原始错误含 SQL 片段，不能出现在告警条里（细节留在服务端日志）
    return { snapshot: staticFallbackSnapshot(), error: 'DICTIONARY_LOAD_FAILED' }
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
      <body className="bg-canvas text-body">
        <VConsoleInit />
        <GlobalAudioController />
        {/* 单词功能装配件：提供 useVocab 上下文 + 全站唯一的词卡抽屉 */}
        <DictionaryProvider initialSnapshot={dict.snapshot} initialError={dict.error}>
          <VocabHost>
            {/*
              外壳同时管两件事（见 app/_shared/shell/AppShell.tsx）：
              <main> 的底部让位，以及底部导航在不在。两者必须同时存在/同时消失，
              所以不能一个留在 layout、一个交给页面。
            */}
            <AppShell>{children}</AppShell>
          </VocabHost>
        </DictionaryProvider>
      </body>
    </html>
  )
}
