import { notFound } from 'next/navigation'
import { Metadata } from 'next'
import SceneOverviewClient from './SceneOverviewClient'
import {
  getSubScenesBySceneId,
  getPracticeProgressBySceneId,
  getLanguageResourceCountsBySceneId,
} from '@/lib/db/sub-scenes'
import { getCurrentUser } from '@/lib/vocab/server/identity'
import { toSubSceneGoal } from '@/lib/scene-learning/demo-dialogue'
import { getSceneOverviewScene, getAllSceneIds } from '@/lib/db/scenes'
import type { SceneInfo, SubSceneItem, SceneOverviewData } from './SceneOverviewClient'

export const dynamic = 'force-dynamic'

export async function generateStaticParams() {
  const sceneIds = await getAllSceneIds()
  return sceneIds.map((sceneId) => ({
    sceneId,
  }))
}

export async function generateMetadata({
  params,
}: {
  params: { sceneId: string }
}): Promise<Metadata> {
  const { sceneId } = params
  const metadata = await getSceneOverviewScene(sceneId)

  if (!metadata) {
    return {
      title: '场景不存在',
    }
  }

  return {
    title: `${metadata.name} - 场景大纲`,
    description: metadata.description,
  }
}

async function getSceneOverviewData(sceneId: string): Promise<SceneOverviewData | null> {
  try {
    const user = await getCurrentUser()
    const [sceneRow, subScenesResult, progressRows, resourceRows] = await Promise.all([
      getSceneOverviewScene(sceneId),
      getSubScenesBySceneId(sceneId),
      getPracticeProgressBySceneId(sceneId, user.id),
      getLanguageResourceCountsBySceneId(sceneId),
    ])
    const progressMap = new Map(progressRows.map((p) => [p.subSceneId, p]))
    const resourceMap = new Map(resourceRows.map((r) => [r.subSceneId, r]))

    if (!sceneRow) {
      return null
    }

    const scene: SceneInfo = {
      id: sceneRow.id,
      name: sceneRow.name,
      description: sceneRow.description,
      category: sceneRow.category,
      difficulty: sceneRow.difficulty,
      topicId: sceneRow.topicId,
      topicName: sceneRow.topicName,
    }

    const subScenes: SubSceneItem[] = subScenesResult.map((s) => ({
      id: s.id,
      sceneId: s.sceneId,
      name: s.name,
      description: s.description,
      order: s.order,
      estimatedMinutes: s.estimatedMinutes,
      // 大纲展示学习者视角（设计 6.3）：库里是编者视角的旁白
      goal: toSubSceneGoal(s.description),
      vocabularyCount: resourceMap.get(s.id)?.vocabularyCount ?? 0,
      alternativeCount: resourceMap.get(s.id)?.alternativeCount ?? 0,
      practice: progressMap.has(s.id)
        ? {
            total: progressMap.get(s.id)!.total,
            attempted: progressMap.get(s.id)!.attempted,
            passed: progressMap.get(s.id)!.passed,
          }
        : null,
      lastAttemptAt: progressMap.get(s.id)?.lastAttemptAt
        ? new Date(progressMap.get(s.id)!.lastAttemptAt as unknown as string).toISOString()
        : null,
    }))

    return { scene, subScenes }
  } catch (error) {
    // 查询失败不返回 null：null 会被页面翻译成 notFound()，于是数据库抖动一次
    // 就变成「这个场景不存在」——失败被渲染成一条业务结论，排查时只能看到 404。
    // 上抛交给 error.tsx / 上层，页面才不会替数据库撒谎。
    console.error(`[getSceneOverviewData] 获取场景 ${sceneId} 数据失败:`, error)
    throw error
  }
}

export default async function SceneOverviewPage({
  params,
}: {
  params: { sceneId: string }
}) {
  const { sceneId } = params
  const data = await getSceneOverviewData(sceneId)

  if (!data) {
    notFound()
  }

  return <SceneOverviewClient data={data} sceneId={sceneId} />
}
