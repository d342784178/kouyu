'use client'

import { InitializingViewProps } from './types'
import { PreparingState } from './PreparingPractice'

export default function InitializingView({
  message = '正在初始化对话...',
  subMessage = 'AI 正在准备角色和场景设置'
}: InitializingViewProps) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center">
      <PreparingState message={message} subMessage={subMessage} />
    </div>
  )
}
