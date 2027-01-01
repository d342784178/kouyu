/**
 * 子场景详情与练习题的 L0 取数（L2 API 与 RSC 页面共用单一真源）。
 *
 * 第一性原理：详情页 `/api/sub-scenes/[id]` 与练习页 `/train` 需要的是同一批目录数据，
 * 过去拆成「客户端拉详情 → 再拉题目」两次串行 HTTP 往返；这里在服务端并行取齐，
 * 让 /train 的 Server Component 随首屏下发，消除挂载后的数据瀑布（P-09 / P-15）。
 */
import {
  getSubSceneById,
  getQAPairsBySubSceneId,
  getSubScenesBySceneId,
  getPracticeQuestionsWithQaBySubSceneId,
} from './sub-scenes'
import { getSceneOverviewScene } from './scenes'
import type { PracticeQuestion, SubSceneDetailResponse } from '@/types'

/** 区分「子场景不存在」与「所属场景不存在」，保留 API 的 404 归因契约 */
export type SubSceneDetailResult =
  | { data: SubSceneDetailResponse; missing: null }
  | { data: null; missing: 'SUB_SCENE_NOT_FOUND' | 'SCENE_NOT_FOUND' }

export async function getSubSceneDetail(subSceneId: string): Promise<SubSceneDetailResult> {
  const subScene = await getSubSceneById(subSceneId)
  if (!subScene) return { data: null, missing: 'SUB_SCENE_NOT_FOUND' }

  const [qaPairs, allSubScenes, scene] = await Promise.all([
    getQAPairsBySubSceneId(subSceneId),
    getSubScenesBySceneId(subScene.sceneId),
    getSceneOverviewScene(subScene.sceneId),
  ])
  if (!scene) return { data: null, missing: 'SCENE_NOT_FOUND' }

  const currentIndex = allSubScenes.findIndex((s) => s.id === subSceneId) + 1
  return {
    data: {
      subScene,
      qaPairs,
      totalSubScenes: allSubScenes.length,
      currentIndex,
      scene: { name: scene.name, category: scene.category, topicName: scene.topicName },
    },
    missing: null,
  }
}

export async function getSubScenePractice(subSceneId: string): Promise<PracticeQuestion[]> {
  const rows = await getPracticeQuestionsWithQaBySubSceneId(subSceneId)
  return rows.map(({ question: q, triggerText, triggerTextCn, dialogueMode }) => {
    const content = { ...(q.content as object) } as Record<string, unknown>
    // 只有「对方先开口」才有对方台词可显示；user_asks 的 triggerText 是学习者自己的话，
    // 不能下发成 speakerText，否则前端会把它当「对方说」摆出来。
    if (dialogueMode === 'user_responds') {
      content.speakerText = triggerText
      content.speakerTextCn = triggerTextCn
    } else {
      delete content.speakerText
      delete content.speakerTextCn
    }
    return {
      ...content,
      id: q.id,
      subSceneId: q.subSceneId,
      qaId: q.qaId,
      dialogueMode,
      type: q.type,
      order: q.order,
      level: q.level,
    }
  }) as PracticeQuestion[]
}

/** /train 首屏取齐详情与题目：两个查询并行，且均走 cachedCatalog */
export async function getTrainData(subSceneId: string) {
  const [detailResult, questions] = await Promise.all([
    getSubSceneDetail(subSceneId),
    getSubScenePractice(subSceneId),
  ])
  if (!detailResult.data) return null
  return { detail: detailResult.data, questions }
}
