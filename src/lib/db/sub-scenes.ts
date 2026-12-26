/**
 * 子场景数据访问模块
 * 提供子场景（sub_scenes）、问答对（qa_pairs）、练习题与作答记录的数据库查询函数
 *
 * 一条贯穿全文件的约定：**读失败一律上抛，不返回空数组**。
 * 旧实现是 catch 里 return []，于是上层拿到的是"没有数据"这个业务结论，
 * 页面渲染成「这里还没有练习题，可以直接进入 AI 对话」——用户据此跳过练习，
 * 而日志里只有一行 console.error，网络面板全是 200，无法归因。
 * 现在空数组只表示"查到了 0 条"，失败由 throw 表达，由路由映射成 5xx。
 */
import { and, asc, eq, sql } from 'drizzle-orm'
import { db } from './index'
import { cachedCatalog } from './cache'
import { qaPairs, practiceAttempts, practiceQuestions, subScenes } from './schema'
import type { NewPracticeAttempt, PracticeQuestion, SubScene } from './schema'

/** 统一的上抛点：保留原始错误栈，同时补上"哪个查询失败了" */
function fail(scope: string, error: unknown): never {
  console.error(`[${scope}] 数据库访问失败:`, error)
  throw error instanceof Error ? error : new Error(`${scope} 失败`)
}

/**
 * 获取某场景下所有子场景，按 order 升序排列
 * @param sceneId - 场景ID
 */
export const getSubScenesBySceneId = cachedCatalog(['sub-scenes-by-scene'], loadSubScenesBySceneId)

async function loadSubScenesBySceneId(sceneId: string): Promise<SubScene[]> {
  try {
    return await db
      .select()
      .from(subScenes)
      .where(eq(subScenes.sceneId, sceneId))
      .orderBy(asc(subScenes.order))
  } catch (error) {
    fail(`getSubScenesBySceneId(${sceneId})`, error)
  }
}

/**
 * 获取单个子场景详情
 * @returns 不存在时返回 null；查询失败则抛出
 */
export const getSubSceneById = cachedCatalog(['sub-scene-by-id'], loadSubSceneById)

async function loadSubSceneById(subSceneId: string): Promise<SubScene | null> {
  try {
    const result = await db.select().from(subScenes).where(eq(subScenes.id, subSceneId)).limit(1)
    return result[0] ?? null
  } catch (error) {
    fail(`getSubSceneById(${subSceneId})`, error)
  }
}

/**
 * 获取某子场景下所有问答对，按 order 升序排列
 */
export const getQAPairsBySubSceneId = cachedCatalog(['qa-pairs-by-subscene'], loadQAPairsBySubSceneId)

async function loadQAPairsBySubSceneId(subSceneId: string) {
  try {
    return await db
      .select()
      .from(qaPairs)
      .where(eq(qaPairs.subSceneId, subSceneId))
      .orderBy(asc(qaPairs.order))
  } catch (error) {
    fail(`getQAPairsBySubSceneId(${subSceneId})`, error)
  }
}

/**
 * 一个场景下全部问答对（示范对话、练习配置、复盘共用的原料）。
 *
 * 取整行：消费方从台词、角色一路用到 vocabulary / alternatives，显式列清单
 * 每加一个消费字段就要同步一次，漏掉时 tsc 不报错、只静默返回 undefined。
 * 行数按场景收敛（数十条），整行 select 的代价远小于字段漂移。
 */
export const getQAPairsBySceneId = cachedCatalog(['qa-pairs-by-scene'], loadQAPairsBySceneId)

async function loadQAPairsBySceneId(sceneId: string) {
  try {
    const rows = await db
      .select({ qa: qaPairs })
      .from(qaPairs)
      .innerJoin(subScenes, eq(subScenes.id, qaPairs.subSceneId))
      .where(eq(subScenes.sceneId, sceneId))
      .orderBy(asc(subScenes.order), asc(qaPairs.order))
    return rows.map((row) => row.qa)
  } catch (error) {
    fail(`getQAPairsBySceneId(${sceneId})`, error)
  }
}

/** 子场景的语言资源条数（按 qa_pairs 聚合，不把整个 jsonb 拖到应用层） */
export interface SubSceneLanguageResourceCount {
  subSceneId: string
  vocabularyCount: number
  alternativeCount: number
}

/**
 * 一个场景下各子场景的词汇/替代表达条数（大纲页与 API 共用）。
 *
 * 口径：qa_pairs.vocabulary 与 qa_pairs.alternatives 的 jsonb 数组长度之和，
 * 按 sub_scene_id 分组；没有 qa 的子场景不出现在结果里，调用方按 0 补齐。
 */
export const getLanguageResourceCountsBySceneId = cachedCatalog(
  ['language-resource-counts'],
  loadLanguageResourceCountsBySceneId
)

async function loadLanguageResourceCountsBySceneId(
  sceneId: string
): Promise<SubSceneLanguageResourceCount[]> {
  try {
    const rows = await db
      .select({
        subSceneId: qaPairs.subSceneId,
        vocabularyCount: sql<number>`coalesce(sum(jsonb_array_length(${qaPairs.vocabulary})), 0)::int`,
        alternativeCount: sql<number>`coalesce(sum(jsonb_array_length(${qaPairs.alternatives})), 0)::int`,
      })
      .from(qaPairs)
      .innerJoin(subScenes, eq(subScenes.id, qaPairs.subSceneId))
      .where(eq(subScenes.sceneId, sceneId))
      .groupBy(qaPairs.subSceneId)
    return rows
  } catch (error) {
    fail(`getLanguageResourceCountsBySceneId(${sceneId})`, error)
  }
}

/**
 * 获取某子场景下所有练习题，按 order 升序排列
 */
export const getPracticeQuestionsBySubSceneId = cachedCatalog(['practice-questions-by-subscene'], loadPracticeQuestionsBySubSceneId)

async function loadPracticeQuestionsBySubSceneId(subSceneId: string): Promise<PracticeQuestion[]> {
  try {
    return await db
      .select()
      .from(practiceQuestions)
      .where(eq(practiceQuestions.subSceneId, subSceneId))
      .orderBy(asc(practiceQuestions.order))
  } catch (error) {
    fail(`getPracticeQuestionsBySubSceneId(${subSceneId})`, error)
  }
}

/**
 * 按 id 取单道练习题（判定时需要题目的判定契约）
 * @returns 不存在时返回 null；查询失败则抛出——否则路由会把 500 错报成 404「题目不存在」
 */
export const getPracticeQuestionById = cachedCatalog(['practice-question-by-id'], loadPracticeQuestionById)

async function loadPracticeQuestionById(questionId: string): Promise<PracticeQuestion | null> {
  try {
    const result = await db.select().from(practiceQuestions).where(eq(practiceQuestions.id, questionId)).limit(1)
    return result[0] ?? null
  } catch (error) {
    fail(`getPracticeQuestionById(${questionId})`, error)
  }
}

/**
 * 练习题 + 它所属 qa_pair 的实时台词。
 *
 * 为什么必须 join 而不是只读 practice_questions.content：出题脚本把 triggerText
 * 抄进了 content.speakerText 一起持久化，于是同一句话有了两份：qa_pairs 一份、
 * content 一份。编者在 qa_pair 上改一个字，跟读页与示范对话立刻变，练习页还是旧句——
 * 学习者会看到两屏说的是两句话。这里以 qa_pairs 为准，content 里的那份降级为快照。
 *
 * 音频不取 qa_pairs.audio_url：那 750 条是 COS:/... 的历史路径，实测全部 404。
 */
export const getPracticeQuestionsWithQaBySubSceneId = cachedCatalog(['practice-questions-with-qa'], loadPracticeQuestionsWithQaBySubSceneId)

async function loadPracticeQuestionsWithQaBySubSceneId(subSceneId: string) {
  try {
    return await db
      .select({
        question: practiceQuestions,
        triggerText: qaPairs.triggerText,
        triggerTextCn: qaPairs.triggerTextCn,
        dialogueMode: qaPairs.dialogueMode,
      })
      .from(practiceQuestions)
      .innerJoin(qaPairs, eq(qaPairs.id, practiceQuestions.qaId))
      .where(eq(practiceQuestions.subSceneId, subSceneId))
      .orderBy(asc(practiceQuestions.order))
  } catch (error) {
    fail(`getPracticeQuestionsWithQaBySubSceneId(${subSceneId})`, error)
  }
}

/** 子场景的练习进度：题量 / 练过 / 一次通过的题数 */
export interface SubScenePracticeProgress {
  subSceneId: string
  total: number
  attempted: number
  passed: number
  lastAttemptAt: string | null
}

/**
 * 一个场景下各子场景的练习进度。
 *
 * 为什么用一条 GROUP BY 而不是每个子场景查一次：大纲页要一次渲染全部子场景，
 * N 次往返会把首屏拖成 N×RTT。进度口径统一在这里算，页面与 API 都拿同一份。
 *
 * userId 是必填参数：作答记录按用户隔离，不传就等于把所有访客的作答合并成一份进度。
 * 过滤条件写在 left join 的 on 里而不是 where——写进 where 会把"这个用户还没作答"
 * 的子场景整行过滤掉，进度图里那些环节会凭空消失。
 */
export async function getPracticeProgressBySceneId(
  sceneId: string,
  userId: string
): Promise<SubScenePracticeProgress[]> {
  try {
    const rows = await db
      .select({
        subSceneId: practiceQuestions.subSceneId,
        total: sql<number>`count(distinct ${practiceQuestions.id})::int`,
        attempted: sql<number>`count(distinct ${practiceAttempts.questionId})::int`,
        passed: sql<number>`count(distinct case when ${practiceAttempts.verdict} = 'correct' then ${practiceAttempts.questionId} end)::int`,
        lastAttemptAt: sql<string | null>`max(${practiceAttempts.createdAt})`,
      })
      .from(practiceQuestions)
      .innerJoin(subScenes, eq(subScenes.id, practiceQuestions.subSceneId))
      .leftJoin(
        practiceAttempts,
        and(eq(practiceAttempts.questionId, practiceQuestions.id), eq(practiceAttempts.userId, userId))
      )
      .where(eq(subScenes.sceneId, sceneId))
      .groupBy(practiceQuestions.subSceneId)
    return rows
  } catch (error) {
    fail(`getPracticeProgressBySceneId(${sceneId})`, error)
  }
}

/**
 * 某子场景的作答明细（复盘用）：每次作答带上题目类型与顺序
 */
export async function getPracticeAttemptsWithQuestion(subSceneId: string, userId: string) {
  try {
    return await db
      .select({
        id: practiceAttempts.id,
        questionId: practiceAttempts.questionId,
        rawAnswer: practiceAttempts.rawAnswer,
        verdict: practiceAttempts.verdict,
        hintLevel: practiceAttempts.hintLevel,
        attemptNo: practiceAttempts.attemptNo,
        reasoning: practiceAttempts.reasoning,
        createdAt: practiceAttempts.createdAt,
        questionType: practiceQuestions.type,
        questionOrder: practiceQuestions.order,
        questionContent: practiceQuestions.content,
      })
      .from(practiceAttempts)
      .innerJoin(practiceQuestions, eq(practiceQuestions.id, practiceAttempts.questionId))
      .where(and(eq(practiceAttempts.subSceneId, subSceneId), eq(practiceAttempts.userId, userId)))
      .orderBy(asc(practiceAttempts.createdAt))
  } catch (error) {
    fail(`getPracticeAttemptsWithQuestion(${subSceneId})`, error)
  }
}

/**
 * 记录一次练习作答
 *
 * 为什么必须落库：outcome.ts 的 QAPairResult 只在 AI 对话阶段产生，
 * 练习阶段的失败若不留痕，复盘永远看不到「这一题你答错过」。
 *
 * 为什么失败要抛而不是返回 false：调用方目前都只是 await 一下就继续宣告成功，
 * 返回布尔值等于给了它们一个可以忽略的信号。写不进去就直接失败，界面不许说"已保存"。
 */
export async function recordPracticeAttempt(attempt: NewPracticeAttempt): Promise<void> {
  try {
    await db.insert(practiceAttempts).values(attempt)
  } catch (error) {
    fail('recordPracticeAttempt', error)
  }
}

/**
 * 检查某子场景是否已有练习题
 */
export const hasPracticeQuestions = cachedCatalog(['has-practice-questions'], loadHasPracticeQuestions)

async function loadHasPracticeQuestions(subSceneId: string): Promise<boolean> {
  try {
    const result = await db
      .select({ id: practiceQuestions.id })
      .from(practiceQuestions)
      .where(eq(practiceQuestions.subSceneId, subSceneId))
      .limit(1)
    return result.length > 0
  } catch (error) {
    fail(`hasPracticeQuestions(${subSceneId})`, error)
  }
}
