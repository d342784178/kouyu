import { Suspense } from 'react'
import { getTranslations } from 'next-intl/server'
import PhraseLibraryClient from './ClientComponent'

// 服务器组件
export default async function PhraseLibrary() {
  const t = await getTranslations('common')
  return (
    <Suspense fallback={<div className="flex items-center justify-center h-screen">{t('loading')}</div>}>
      <PhraseLibraryClient />
    </Suspense>
  )
}
