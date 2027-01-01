import { withAuth } from '@/lib/auth/api-guard'
import { NextResponse } from 'next/server'
import { sql as neonSql } from '@/lib/db'
import { getSubScenesBySceneId, getLocalizedQAPairsBySceneId } from '@/lib/db/sub-scenes'
import { getSceneBasicInfo } from '@/lib/db/scenes'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import type { VocabularyItem } from '@/lib/db/schema'
import { resolveDictionaryText } from '@/lib/db/dictionary'
import { buildPracticeContent } from '@/lib/scene-learning/practice-content'
import { getServerT } from '@/i18n/messages'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/scenes/[id]/practice-content
 *
 * 自主 AI 练习的配置由已有场景数据派生，不再让 LLM 现编一套再写回 scenes。
 * 派生规则本身在 lib/scene-learning/practice-content.ts（纯函数，有单测），
 * 路由只负责取数与拼响应——规则写在路由里既没法测，也会被下一个路由复制一份。
 */
export const GET = withAuth<{ params: { id: string } }>(async (request, _user, { params }) => {
  const { id } = params
  const resolved = resolveRequestLocale(request as any)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request as any, resolved)
  const locale = resolved.locale
  const t = await getServerT(locale, 'server')

  try {
    const [scene, subScenes, qaPairs] = await Promise.all([
      getSceneBasicInfo(id, locale),
      getSubScenesBySceneId(id, locale),
      getLocalizedQAPairsBySceneId(id, locale),
    ])

    if (!scene) {
      return NextResponse.json({ error: t('api.scene.notFound'), code: 'SCENE_NOT_FOUND' }, { status: 404 })
    }
    if (subScenes.length === 0) {
      return NextResponse.json({ error: t('api.scene.noPracticeContent'), code: 'NO_PRACTICE_CONTENT' }, { status: 404 })
    }

    // 分类/难度在库里是字典 key；服务端另给一份中文名，供 LLM 提示词与角色选择页这类
    // 非字典消费者直接使用（行为与迁移前一致），前端展示仍走 useDict().t() 解析 key。
    const [categoryName, difficultyName] = await Promise.all([
      resolveDictionaryText('scene-category', scene.category, locale),
      resolveDictionaryText('scene-difficulty', scene.difficulty, locale),
    ])
    // 核心表达的真源是各 qa.vocabulary：按 qa 出现顺序汇总、按词去重，最多带 8 条进分析。
    const vocabulary: VocabularyItem[] = Array.from(
      new Map(
        qaPairs
          .flatMap((qa) => (Array.isArray(qa.vocabulary) ? qa.vocabulary : []))
          .filter((v) => v?.word?.trim())
          .map((v) => [v.word.trim().toLowerCase(), v] as const)
      ).values()
    ).slice(0, 8)
    const testContent = buildPracticeContent(
      scene,
      subScenes.map((s) => ({ name: s.name })),
      qaPairs,
      vocabulary,
      await getServerT(locale, 'practice')
    )

    return NextResponse.json(
      {
        scene: {
          id: scene.id,
          name: scene.name,
          category: scene.category,
          categoryName: categoryName ?? scene.category,
          difficulty: scene.difficulty,
          difficultyName: difficultyName ?? scene.difficulty,
          description: scene.description,
        },
        testContent,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (error) {
    console.error(`[GET /api/scenes/${id}/practice-content]`, error)
    return NextResponse.json(
      { error: t('api.scene.loadPracticeContentFailed'), code: 'PRACTICE_CONTENT_LOAD_FAILED' },
      { status: 503 }
    )
  }
})
