import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import DialogueClient from './DialogueClient'
import { getSubSceneById, getQAPairsBySubSceneId, getSubScenesBySceneId } from '@/lib/db/sub-scenes'
import { getSceneById } from '@/lib/db/scenes'
import { buildSubSceneAudioDialogue, toSubSceneGoal } from '@/lib/scene-learning/demo-dialogue'

export const dynamic = 'force-dynamic'

export async function generateMetadata({
  params,
}: {
  params: { sceneId: string; subSceneId: string }
}): Promise<Metadata> {
  const subScene = await getSubSceneById(params.subSceneId)
  return { title: subScene ? subScene.name + ' - 示范对话' : '示范对话' }
}

/**
 * 示范对话页服务端装配。
 * 台词与音频路径都是 qa_pair 的派生视图，不落库、不复制内容：
 * 数据库改一句台词，这里立刻跟着变，不需要同步任何第二份数据。
 */
export default async function DialoguePage({
  params,
}: {
  params: { sceneId: string; subSceneId: string }
}) {
  const { sceneId, subSceneId } = params
  const [subScene, qaPairs, scene, allSubScenes] = await Promise.all([
    getSubSceneById(subSceneId),
    getQAPairsBySubSceneId(subSceneId),
    getSceneById(sceneId),
    getSubScenesBySceneId(sceneId),
  ])

  // 子场景不属于这个场景时按不存在处理，防止靠猜 URL 串到别的场景内容
  if (!subScene || !scene || subScene.sceneId !== sceneId) notFound()

  const lines = buildSubSceneAudioDialogue(qaPairs)
  // 位置信息与 /api/sub-scenes/[id] 同一口径：按同场景子场景顺序计算 1-based 序号。
  const currentIndex = Math.max(1, allSubScenes.findIndex((item) => item.id === subSceneId) + 1)
  const totalSubScenes = Math.max(1, allSubScenes.length)

  return (
    <DialogueClient
      sceneId={sceneId}
      subSceneId={subSceneId}
      subSceneName={subScene.name}
      currentIndex={currentIndex}
      totalSubScenes={totalSubScenes}
      goal={toSubSceneGoal(subScene.description)}
      lines={lines}
    />
  )
}
