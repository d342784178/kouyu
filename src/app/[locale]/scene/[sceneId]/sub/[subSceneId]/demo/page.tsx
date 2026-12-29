import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import DialogueClient from './DialogueClient'
import { getSubSceneById, getQAPairsBySubSceneId } from '@/lib/db/sub-scenes'
import { getSceneOverviewScene } from '@/lib/db/scenes'
import { buildSubSceneAudioDialogue, toSubSceneGoal } from '@/lib/scene-learning/demo-dialogue'
import { getTranslations } from 'next-intl/server'
import type { AppLocale } from '@/i18n/locales'

export async function generateMetadata({
  params,
}: {
  params: { locale: AppLocale; sceneId: string; subSceneId: string }
}): Promise<Metadata> {
  const t = await getTranslations({ locale: params.locale, namespace: 'meta' })
  const subScene = await getSubSceneById(params.subSceneId, params.locale)
  return { title: subScene ? t('demoDialogueTitle', { name: subScene.name }) : t('demoDialogueFallback') }
}

/**
 * 示范对话页服务端装配。
 * 台词与音频路径都是 qa_pair 的派生视图，不落库、不复制内容：
 * 数据库改一句台词，这里立刻跟着变，不需要同步任何第二份数据。
 */
export default async function DialoguePage({
  params,
}: {
  params: { locale: AppLocale; sceneId: string; subSceneId: string }
}) {
  const { locale, sceneId, subSceneId } = params
  const [subScene, qaPairs, scene] = await Promise.all([
    getSubSceneById(subSceneId, locale),
    getQAPairsBySubSceneId(subSceneId, locale),
    getSceneOverviewScene(sceneId, locale),
  ])

  // 子场景不属于这个场景时按不存在处理，防止靠猜 URL 串到别的场景内容
  if (!subScene || !scene || subScene.sceneId !== sceneId) notFound()

  const lines = buildSubSceneAudioDialogue(qaPairs)

  return (
    <DialogueClient
      sceneId={sceneId}
      subSceneId={subSceneId}
      scene={{ name: scene.name, category: scene.category, topicName: scene.topicName }}
      goal={toSubSceneGoal(subScene.description)}
      lines={lines}
    />
  )
}
