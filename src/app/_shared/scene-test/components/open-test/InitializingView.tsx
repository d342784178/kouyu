'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { InitializingViewProps } from './types'
import { PreparingState } from './PreparingPractice'

export default function InitializingView({
  message,
  subMessage
}: InitializingViewProps) { const __t = useAutoT();
  const resolvedMessage = message ?? __t("a_1e92432312af");
  const resolvedSubMessage = subMessage ?? __t("a_6d3b49b73f1d");
  return (
    <div className="flex flex-1 flex-col items-center justify-center">
      <PreparingState message={resolvedMessage} subMessage={resolvedSubMessage} />
    </div>
  )
}
