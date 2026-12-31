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
  getCanonicalQAPairsBySubSceneId,
} from './sub-scenes'
import { getSceneOverviewScene } from './scenes'
import type { PracticeQuestion, SubSceneDetailResponse } from '@/types'
import { DEFAULT_LOCALE, translatesTarget, type AppLocale } from '@/i18n/locales'
import { loadUsableOverlays } from './localizations'
import { localizePracticeContent, supportTranslation } from '@/lib/i18n/merge'

/** 区分「子场景不存在」与「所属场景不存在」，保留 API 的 404 归因契约 */
export type SubSceneDetailResult =
  | { data: SubSceneDetailResponse; missing: null }
  | { data: null; missing: 'SUB_SCENE_NOT_FOUND' | 'SCENE_NOT_FOUND' }

export async function getSubSceneDetail(subSceneId: string, locale: AppLocale = DEFAULT_LOCALE): Promise<SubSceneDetailResult> {
  const subScene = await getSubSceneById(subSceneId, locale)
  if (!subScene) return { data: null, missing: 'SUB_SCENE_NOT_FOUND' }

  const [qaPairs, allSubScenes, scene] = await Promise.all([
    getQAPairsBySubSceneId(subSceneId, locale),
    getSubScenesBySceneId(subScene.sceneId, locale),
    getSceneOverviewScene(subScene.sceneId, locale),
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

export async function getSubScenePractice(subSceneId: string, locale: AppLocale = DEFAULT_LOCALE): Promise<PracticeQuestion[]> {
  const rows = await getPracticeQuestionsWithQaBySubSceneId(subSceneId)
  const canonicalQas = await getCanonicalQAPairsBySubSceneId(subSceneId)
  const [practiceOverlays, qaOverlays] = await Promise.all([
    loadUsableOverlays('practice_question', rows.map((r) => r.question.id), locale, new Map(rows.map((r) => [r.question.id, r.question as unknown as Record<string, any>]))),
    loadUsableOverlays('qa_pair', canonicalQas.map((q) => q.id), locale, new Map(canonicalQas.map((q) => [q.id, q as unknown as Record<string, any>]))),
  ])
  return rows.map(({ question: q, triggerText, dialogueMode, qaId }) => {
    const content = localizePracticeContent(q.content as Record<string, any>, locale, practiceOverlays.get(q.id))
    // 只有「对方先开口」才有对方台词可显示；user_asks 的 triggerText 是学习者自己的话，
    // 不能下发成 speakerText，否则前端会把它当「对方说」摆出来。
    if (dialogueMode === 'user_responds') {
      content.speakerText = triggerText
    } else {
      delete content.speakerText
    }
    if (translatesTarget(locale) && content.speakerText) content.speakerTextTranslation = supportTranslation(locale, qaOverlays.get(qaId)?.triggerTranslation, content.speakerText)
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
export async function getTrainData(subSceneId: string, locale: AppLocale = DEFAULT_LOCALE) {
  const [detailResult, questions] = await Promise.all([
    getSubSceneDetail(subSceneId, locale),
    getSubScenePractice(subSceneId, locale),
  ])
  if (!detailResult.data) return null
  return { detail: detailResult.data, questions }
}
