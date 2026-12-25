'use client'

import Icon from '@/components/ui/Icon'
import PageShell from '@/components/ui/PageShell'

/**
 * 「准备练习内容」过渡态（原型 16 屏 `.loading-wrap`）。
 *
 * /open-practice、/open-practice/role-selection、/open-practice/chat 三处此前各写一份
 * `<Loading message="正在准备练习内容..." subMessage="..." fullScreen />`，
 * 文案与样式散在三处、且默认旋转环与原型「三色柔光球 + 衬线标题」不符。
 * 同一句等待状态只有一种视觉语言，收成一个组件让三处不可能再漂移。
 */
export interface PreparingStateProps {
  message?: string
  subMessage?: string
}

/** 纯内容：可嵌在已存在的 PageShell 内（如对话初始化），避免双层外壳 */
export function PreparingState({
  message = '正在准备练习内容...',
  subMessage = 'AI 正在为您生成个性化对话场景',
}: PreparingStateProps) {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-[9px] px-6 text-center">
      <div aria-hidden className="loading-orb">
        <Icon name="spark" size={22} />
      </div>
      <p className="serif mt-[6px] text-[17px] leading-[1.3] text-ink">{message}</p>
      <p className="text-[11px] leading-[1.5] text-muted">{subMessage}</p>
    </div>
  )
}

export default function PreparingPractice(props: PreparingStateProps) {
  return (
    <PageShell glow="g1" haze="home">
      <PreparingState {...props} />
    </PageShell>
  )
}
