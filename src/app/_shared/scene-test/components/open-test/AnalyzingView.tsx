'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import Loading from '@/components/Loading'
import { AnalyzingViewProps } from './types'

export default function AnalyzingView({
  message,
  subMessage
}: AnalyzingViewProps) { const __t = useAutoT();
  const resolvedMessage = message ?? __t("a_dadac3ad53b3");
  const resolvedSubMessage = subMessage ?? __t("a_e89f9b3b94e8");
  return (
    <div className="flex-1 flex flex-col items-center justify-center px-6">
      <Loading
        message={resolvedMessage}
        subMessage={resolvedSubMessage}
        size="md"
        variant="primary"
      />
    </div>
  )
}
