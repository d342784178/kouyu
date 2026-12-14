import { NextResponse } from 'next/server'
import { getPracticeQuestionsWithQaBySubSceneId } from '@/lib/db/sub-scenes'
import type { PracticeQuestion } from '@/types'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/sub-scenes/[subSceneId]/practice
 *
 * 直接返回库里的题目。V5 之前这里有一层「改名垫片」：把 fill_blank 的
 * responseTemplate 改成 template、speakerText 改成 triggerText——那是旧数据
 * 字段名不统一的历史产物。新表的字段名就是最终名，垫片整段删除。
 *
 * 台词以 qa_pairs 为准（join 取值覆盖 content 里的快照）：出题时把 triggerText
 * 抄进了 content.speakerText，那等于同一句话两份真源，编者改一处另一处不会跟。
 *
 * 失败返回 5xx 且不带 questions 字段：把 { error, questions: [] } 混在一起返回，
 * 客户端分不清「没有题」和「查不到题」——旧实现就是因此把数据库故障渲染成了
 * 「这里还没有练习题，可以直接进入 AI 对话」，用户据此跳过练习。
 */
export async function GET(
  _request: Request,
  { params }: { params: { subSceneId: string } }
) {
  const { subSceneId } = params

  try {
    const rows = await getPracticeQuestionsWithQaBySubSceneId(subSceneId)
    const questions = rows.map(({ question: q, triggerText, triggerTextCn }) => ({
      ...(q.content as object),
      // qa_pair 的值优先；content 里的同名字段只作兜底
      speakerText: triggerText,
      speakerTextCn: triggerTextCn,
      id: q.id,
      subSceneId: q.subSceneId,
      qaId: q.qaId,
      type: q.type,
      order: q.order,
      level: q.level,
    })) as PracticeQuestion[]

    return NextResponse.json(
      { questions },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0',
        },
      }
    )
  } catch (error) {
    console.error(`[GET /api/sub-scenes/${subSceneId}/practice]`, error)
    return NextResponse.json({ error: '练习题加载失败，请重试', code: 'PRACTICE_LOAD_FAILED' }, { status: 503 })
  }
}
