/**
 * Sub-scene data access. Canonical readers (English source of truth) are kept separate
 * from localized readers (canonical + published overlay). Judge/rubric builders must use
 * canonical functions; pages/APIs use localized functions with an explicit locale.
 */
import { and, asc, eq, sql } from 'drizzle-orm'
import { db } from './index'
import { cachedCatalog } from './cache'
import { qaPairs, practiceAttempts, practiceQuestions, subScenes } from './schema'
import type { NewPracticeAttempt, PracticeQuestion, QAPair, SubScene } from './schema'
import { DEFAULT_LOCALE, translatesTarget, type AppLocale } from '@/i18n/locales'
import { loadUsableOverlays } from './localizations'
import { localizeQaPair, localizePracticeContent, localizeSubScene, supportTranslation } from '@/lib/i18n/merge'
import { computeContentSourceHash } from '@/lib/i18n/content-hash'

function fail(scope: string, error: unknown): never {
  console.error(`[${scope}] database access failed:`, error)
  throw error instanceof Error ? error : new Error(`${scope} failed`)
}

async function loadCanonicalSubScenesBySceneId(sceneId: string): Promise<SubScene[]> {
  try { return await db.select().from(subScenes).where(eq(subScenes.sceneId, sceneId)).orderBy(asc(subScenes.order)) } catch (error) { fail(`getSubScenesBySceneId(${sceneId})`, error) }
}
const canonicalSubScenesByScene = cachedCatalog(['canonical-sub-scenes-by-scene'], loadCanonicalSubScenesBySceneId)
export const getCanonicalSubScenesBySceneId = (sceneId: string): Promise<SubScene[]> => canonicalSubScenesByScene(sceneId)

export async function getSubScenesBySceneId(sceneId: string, locale: AppLocale = DEFAULT_LOCALE): Promise<SubScene[]> {
  const rows = await getCanonicalSubScenesBySceneId(sceneId)
  const overlays = await loadUsableOverlays('sub_scene', rows.map((r) => r.id), locale, new Map(rows.map((r) => [r.id, r as unknown as Record<string, any>])))
  return rows.map((row) => localizeSubScene(row, locale, overlays.get(row.id)))
}

async function loadCanonicalSubSceneById(subSceneId: string): Promise<SubScene | null> {
  try { const result = await db.select().from(subScenes).where(eq(subScenes.id, subSceneId)).limit(1); return result[0] ?? null } catch (error) { fail(`getSubSceneById(${subSceneId})`, error) }
}
const canonicalSubSceneById = cachedCatalog(['canonical-sub-scene-by-id'], loadCanonicalSubSceneById)
export const getCanonicalSubSceneById = (subSceneId: string): Promise<SubScene | null> => canonicalSubSceneById(subSceneId)

export async function getSubSceneById(subSceneId: string, locale: AppLocale = DEFAULT_LOCALE): Promise<SubScene | null> {
  const row = await getCanonicalSubSceneById(subSceneId)
  if (!row) return null
  const overlays = await loadUsableOverlays('sub_scene', [row.id], locale, new Map([[row.id, row as unknown as Record<string, any>]]))
  return localizeSubScene(row, locale, overlays.get(row.id))
}

async function loadCanonicalQAPairsBySubSceneId(subSceneId: string): Promise<QAPair[]> {
  try { return await db.select().from(qaPairs).where(eq(qaPairs.subSceneId, subSceneId)).orderBy(asc(qaPairs.order)) } catch (error) { fail(`getQAPairsBySubSceneId(${subSceneId})`, error) }
}
const canonicalQABySubScene = cachedCatalog(['canonical-qa-pairs-by-subscene'], loadCanonicalQAPairsBySubSceneId)
export const getCanonicalQAPairsBySubSceneId = (subSceneId: string): Promise<QAPair[]> => canonicalQABySubScene(subSceneId)

export async function getQAPairsBySubSceneId(subSceneId: string, locale: AppLocale = DEFAULT_LOCALE): Promise<QAPair[]> {
  const rows = await getCanonicalQAPairsBySubSceneId(subSceneId)
  const overlays = await loadUsableOverlays('qa_pair', rows.map((r) => r.id), locale, new Map(rows.map((r) => [r.id, r as unknown as Record<string, any>])))
  return rows.map((row) => localizeQaPair(row, locale, overlays.get(row.id)))
}

async function loadCanonicalQAPairsBySceneId(sceneId: string): Promise<QAPair[]> {
  try {
    const rows = await db.select({ qa: qaPairs }).from(qaPairs).innerJoin(subScenes, eq(subScenes.id, qaPairs.subSceneId)).where(eq(subScenes.sceneId, sceneId)).orderBy(asc(subScenes.order), asc(qaPairs.order))
    return rows.map((row) => row.qa)
  } catch (error) { fail(`getQAPairsBySceneId(${sceneId})`, error) }
}
const canonicalQAByScene = cachedCatalog(['canonical-qa-pairs-by-scene'], loadCanonicalQAPairsBySceneId)
/** Canonical only — for judging/rubric builders. */
export const getQAPairsBySceneId = (sceneId: string): Promise<QAPair[]> => canonicalQAByScene(sceneId)

/** Localized view for pages/APIs (never feed this into a judge). */
export async function getLocalizedQAPairsBySceneId(sceneId: string, locale: AppLocale = DEFAULT_LOCALE): Promise<QAPair[]> {
  const rows = await getQAPairsBySceneId(sceneId)
  const overlays = await loadUsableOverlays('qa_pair', rows.map((r) => r.id), locale, new Map(rows.map((r) => [r.id, r as unknown as Record<string, any>])))
  return rows.map((row) => localizeQaPair(row, locale, overlays.get(row.id)))
}

export interface SubSceneLanguageResourceCount { subSceneId: string; vocabularyCount: number; alternativeCount: number }
const languageResourceCounts = cachedCatalog(['language-resource-counts'], async (sceneId: string): Promise<SubSceneLanguageResourceCount[]> => {
  try {
    const rows = await db.select({
      subSceneId: qaPairs.subSceneId,
      vocabularyCount: sql<number>`coalesce(sum(jsonb_array_length(${qaPairs.vocabulary})), 0)::int`,
      alternativeCount: sql<number>`coalesce(sum(jsonb_array_length(${qaPairs.alternatives})), 0)::int`,
    }).from(qaPairs).innerJoin(subScenes, eq(subScenes.id, qaPairs.subSceneId)).where(eq(subScenes.sceneId, sceneId)).groupBy(qaPairs.subSceneId)
    return rows
  } catch (error) { fail(`getLanguageResourceCountsBySceneId(${sceneId})`, error) }
})
export const getLanguageResourceCountsBySceneId = (sceneId: string): Promise<SubSceneLanguageResourceCount[]> => languageResourceCounts(sceneId)

async function loadCanonicalPracticeQuestionsBySubSceneId(subSceneId: string): Promise<PracticeQuestion[]> {
  try { return await db.select().from(practiceQuestions).where(eq(practiceQuestions.subSceneId, subSceneId)).orderBy(asc(practiceQuestions.order)) } catch (error) { fail(`getPracticeQuestionsBySubSceneId(${subSceneId})`, error) }
}
const canonicalPracticeBySubScene = cachedCatalog(['canonical-practice-questions-by-subscene'], loadCanonicalPracticeQuestionsBySubSceneId)
export const getCanonicalPracticeQuestionsBySubSceneId = (subSceneId: string): Promise<PracticeQuestion[]> => canonicalPracticeBySubScene(subSceneId)

export async function getPracticeQuestionsBySubSceneId(subSceneId: string, locale: AppLocale = DEFAULT_LOCALE): Promise<PracticeQuestion[]> {
  const rows = await getCanonicalPracticeQuestionsBySubSceneId(subSceneId)
  const overlays = await loadUsableOverlays('practice_question', rows.map((r) => r.id), locale, new Map(rows.map((r) => [r.id, r as unknown as Record<string, any>])))
  return rows.map((row) => ({ ...row, content: localizePracticeContent(row.content as Record<string, any>, locale, overlays.get(row.id)) }))
}

/**
 * A human-readable explanation from a published overlay bound to this canonical question.
 * Returns null when no usable translation exists. Callers must not substitute canonical
 * English for feedback in another support locale; they own the localized fallback wording.
 */
export async function getUsablePracticeExplanation(question: PracticeQuestion, locale: AppLocale): Promise<string | null> {
  const overlays = await loadUsableOverlays(
    'practice_question',
    [question.id],
    locale,
    new Map([[question.id, question as unknown as Record<string, any>]]),
  )
  const explanation = overlays.get(question.id)?.explanation
  return typeof explanation === 'string' && explanation.trim() ? explanation : null
}

/** Canonical question — the only input allowed for judging. */
const canonicalPracticeById = cachedCatalog(['practice-question-by-id'], async (questionId: string): Promise<PracticeQuestion | null> => {
  try { const result = await db.select().from(practiceQuestions).where(eq(practiceQuestions.id, questionId)).limit(1); return result[0] ?? null } catch (error) { fail(`getPracticeQuestionById(${questionId})`, error) }
})
export const getPracticeQuestionById = (questionId: string): Promise<PracticeQuestion | null> => canonicalPracticeById(questionId)

/** Canonical questions joined with canonical QA trigger. */
async function loadCanonicalPracticeQuestionsWithQa(subSceneId: string) {
  try {
    return await db.select({
      question: practiceQuestions, triggerText: qaPairs.triggerText, dialogueMode: qaPairs.dialogueMode, qaId: qaPairs.id,
    }).from(practiceQuestions).innerJoin(qaPairs, eq(qaPairs.id, practiceQuestions.qaId)).where(eq(practiceQuestions.subSceneId, subSceneId)).orderBy(asc(practiceQuestions.order))
  } catch (error) { fail(`getPracticeQuestionsWithQaBySubSceneId(${subSceneId})`, error) }
}
const canonicalPracticeWithQa = cachedCatalog(['canonical-practice-with-qa'], loadCanonicalPracticeQuestionsWithQa)
export const getPracticeQuestionsWithQaBySubSceneId = (subSceneId: string): Promise<Awaited<ReturnType<typeof loadCanonicalPracticeQuestionsWithQa>>> => canonicalPracticeWithQa(subSceneId)

export interface SubScenePracticeProgress { subSceneId: string; total: number; attempted: number; passed: number; lastAttemptAt: string | null }
export async function getPracticeProgressBySceneId(sceneId: string, userId: string): Promise<SubScenePracticeProgress[]> {
  try {
    return await db.select({
      subSceneId: practiceQuestions.subSceneId,
      total: sql<number>`count(distinct ${practiceQuestions.id})::int`,
      attempted: sql<number>`count(distinct ${practiceAttempts.questionId})::int`,
      passed: sql<number>`count(distinct case when ${practiceAttempts.verdict} = 'correct' then ${practiceAttempts.questionId} end)::int`,
      lastAttemptAt: sql<string | null>`max(${practiceAttempts.createdAt})`,
    }).from(practiceQuestions).innerJoin(subScenes, eq(subScenes.id, practiceQuestions.subSceneId))
      .leftJoin(practiceAttempts, and(eq(practiceAttempts.questionId, practiceQuestions.id), eq(practiceAttempts.userId, userId)))
      .where(eq(subScenes.sceneId, sceneId)).groupBy(practiceQuestions.subSceneId)
  } catch (error) { fail(`getPracticeProgressBySceneId(${sceneId})`, error) }
}

/**
 * Attempts joined with canonical question + localized content for the reader's locale.
 * questionHash lets callers detect a question version mismatch before rendering overlay details.
 */
export async function getPracticeAttemptsWithQuestion(subSceneId: string, userId: string, locale: AppLocale = DEFAULT_LOCALE) {
  try {
    const rows = await db.select({
      id: practiceAttempts.id, questionId: practiceAttempts.questionId, rawAnswer: practiceAttempts.rawAnswer,
      verdict: practiceAttempts.verdict, hintLevel: practiceAttempts.hintLevel, attemptNo: practiceAttempts.attemptNo,
      reasoning: practiceAttempts.reasoning, createdAt: practiceAttempts.createdAt,
      questionHash: practiceAttempts.questionHash, completed: practiceAttempts.completed,
      missingSlots: practiceAttempts.missingSlots, evidence: practiceAttempts.evidence,
      feedbackLocale: practiceAttempts.feedbackLocale,
      questionType: practiceQuestions.type, questionOrder: practiceQuestions.order, questionContent: practiceQuestions.content,
      questionQaId: practiceQuestions.qaId,
    }).from(practiceAttempts).innerJoin(practiceQuestions, eq(practiceQuestions.id, practiceAttempts.questionId))
      .where(and(eq(practiceAttempts.subSceneId, subSceneId), eq(practiceAttempts.userId, userId))).orderBy(asc(practiceAttempts.createdAt))
    const qIds = [...new Set(rows.map((r) => r.questionId))]
    const qaIds = [...new Set(rows.map((r) => r.questionQaId))]
    const canonicalQuestions = await getCanonicalPracticeQuestionsBySubSceneId(subSceneId)
    const canonicalQuestionById = new Map(canonicalQuestions.map((q) => [q.id, q]))
    // Both locales compare against the same full canonical row that POST hashes.
    // Hashing only `questionContent` drops id/type/level and produces a hash that can
    // never match a recorded version.
    const rowsWithCurrentHash = rows.map((r) => {
      const canonical = canonicalQuestionById.get(r.questionId)
      return {
        ...r,
        currentQuestionHash: canonical
          ? computeContentSourceHash('practice_question', canonical as unknown as Record<string, any>)
          : null,
      }
    })
    if (!translatesTarget(locale)) return rowsWithCurrentHash.map((r) => ({ ...r, feedbackExplanation: null as string | null }))
    const canonicalQas = await getCanonicalQAPairsBySubSceneId(subSceneId)
    const [qOverlays, qaOverlays] = await Promise.all([
      loadUsableOverlays('practice_question', qIds, locale, new Map(canonicalQuestions.map((q) => [q.id, q as unknown as Record<string, any>]))),
      loadUsableOverlays('qa_pair', qaIds, locale, new Map(canonicalQas.map((q) => [q.id, q as unknown as Record<string, any>]))),
    ])
    const canonicalQaById = new Map(canonicalQas.map((q) => [q.id, q]))
    return rowsWithCurrentHash.map((r) => {
      const overlay = qOverlays.get(r.questionId)
      const localized = localizePracticeContent(r.questionContent as Record<string, any>, locale, overlay)
      const triggerTranslation = supportTranslation(locale, qaOverlays.get(r.questionQaId)?.triggerTranslation, canonicalQaById.get(r.questionQaId)?.triggerText)
      const overlayExplanation = overlay?.explanation
      return {
        ...r,
        questionContent: { ...localized, speakerTextTranslation: triggerTranslation },
        // Internal to the attempts read path: renderAttemptView needs provenance,
        // because questionContent.explanation above may be the canonical fallback.
        feedbackExplanation: typeof overlayExplanation === 'string' && overlayExplanation.trim()
          ? overlayExplanation
          : null,
      }
    })
  } catch (error) { fail(`getPracticeAttemptsWithQuestion(${subSceneId})`, error) }
}

export async function recordPracticeAttempt(attempt: NewPracticeAttempt): Promise<void> {
  try { await db.insert(practiceAttempts).values(attempt) } catch (error) { fail('recordPracticeAttempt', error) }
}

const hasPractice = cachedCatalog(['has-practice-questions'], async (subSceneId: string): Promise<boolean> => {
  try { const result = await db.select({ id: practiceQuestions.id }).from(practiceQuestions).where(eq(practiceQuestions.subSceneId, subSceneId)).limit(1); return result.length > 0 } catch (error) { fail(`hasPracticeQuestions(${subSceneId})`, error) }
})
export const hasPracticeQuestions = (subSceneId: string): Promise<boolean> => hasPractice(subSceneId)
