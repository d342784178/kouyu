import { Suspense } from 'react'
import { getTranslations } from 'next-intl/server'
import VocabBookClient from './VocabBookClient'

/**
 * 复习册页（服务器壳）。
 *
 * 数据由客户端钩子拉：这个列表是「同一份真源的两个视图」之一（另一个是句子里的
 * 下划线），必须与 VocabHost 里的收藏集合共用一份状态。在服务器组件里读库再
 * 传给客户端，会得到两份状态——客户端删除后服务端渲染的列表还在。
 */
export default async function VocabBookPage() {
  const t = await getTranslations('common')
  return (
    <Suspense fallback={<div className="flex items-center justify-center h-[60vh] text-sm text-[var(--faint)]">{t('loading')}</div>}>
      <VocabBookClient />
    </Suspense>
  )
}
