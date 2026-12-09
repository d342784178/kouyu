'use client'

/**
 * 单句分析的编排层（语用 / 语法 / 表达 + 发音）。
 *
 * 第一性原理：一次点评只回答三个互不替代的问题——该不该这么说（语用）、
 * 英语写对没有（语法）、母语者会怎么说（表达）。这三个判断需要同一份事实：
 * 这句之前聊了什么、对方在这句之后怎么回应。所以「什么时候能分析」不是界面选择，
 * 而是事实约束：对方回应落地之后才具备全部证据。
 *
 * 因此这个 Hook 的触发策略是写死的，不给开关：
 *  - 对方回应落地后自动调一次（此时 aiResponse 才可观测）；
 *  - 已有真实结论（evaluated !== false）直接返回旧值，不重复计费；
 *  - evaluated === false 是"上次没算出来"，必须允许重试，否则这句永远停在无结论；
 *  - 失败不写回：把失败缓存成记录，学生再点只会看到同一句"没有结果"，
 *    而重试本来可以成功。
 */
import { useCallback, useRef, useState } from 'react'
import type { UtteranceAnalysis } from '@/types'
import {
  buildPayloadForMessage,
  type DialogueContext,
} from '@/lib/scene-learning/utterance-context'
import { analyzeUtterance } from '@/lib/scene-learning/utterance-analysis-client'
import { attachPronunciation } from '@/lib/scene-learning/utterance-analysis'

/** analyzeCompletedTurn 的消息视图：只需要这四个字段，不需要 UI 全量。 */
export interface AnalysisMessageView {
  id: string
  role: 'user' | 'assistant'
  text: string
  pronunciationAssessment?: UtteranceAnalysis['pronunciation']
  recordingUrl?: string
  utteranceAnalysis?: UtteranceAnalysis
}

/**
 * ConversationMessage → 分析视图。
 *
 * 存在的理由：分析层读的是"这句话 + 它的音频侧结果"，与气泡渲染无关，
 * 但它和 store 的字段名（content）不同。让每个调用方各写一遍 map，
 * 就会出现某处漏传 recordingUrl 而"点开听不到自己"这类缺陷。所以只留这一个转换口。
 */
export function toAnalysisViews(
  messages: readonly {
    id: string
    role: 'user' | 'assistant'
    content: string
    pronunciationAssessment?: UtteranceAnalysis['pronunciation']
    recordingUrl?: string
    utteranceAnalysis?: UtteranceAnalysis
  }[],
): AnalysisMessageView[] {
  return messages.map((m) => ({
    id: m.id,
    role: m.role,
    text: m.content,
    pronunciationAssessment: m.pronunciationAssessment,
    recordingUrl: m.recordingUrl,
    utteranceAnalysis: m.utteranceAnalysis,
  }))
}

export interface AnalyzeCompletedTurnInput {
  messages: readonly AnalysisMessageView[]
  /** 要分析的那条用户消息 id。 */
  targetId: string
  context: DialogueContext
  /** 写回消息（通常是 store 的 patch）。 */
  patch: (id: string, patch: { utteranceAnalysis?: UtteranceAnalysis; isAnalyzing?: boolean }) => void
  /** 发音评估能力；不传表示这条没有音频侧结果。 */
  getPronunciation?: (message: AnalysisMessageView) => Promise<{
    pronunciation?: UtteranceAnalysis['pronunciation']
    recordingUrl?: string
  } | null>
}

/**
 * 幂等判定：这条消息现在还要不要请求分析。
 *
 * 抽成纯函数是因为它是"重复计费"的唯一闸门——三个分支（无结论 / 有结论 / 上次失败）
 * 必须有单测锁定，不能让页面在调用时各自判断一次（那样两边口径必然漂移）。
 */
export type AnalysisDecision = 'analyze' | 'reuse' | 'skip'

export function decideAnalysis(message: {
  role?: 'user' | 'assistant'
  utteranceAnalysis?: UtteranceAnalysis
}): AnalysisDecision {
  // 点评的对象只有学习者说的话。AI 的台词没有"该不该这么说"这回事，
  // 对它发起请求等于花钱买一个必然为空的结论。
  if (message.role && message.role !== 'user') return 'skip'
  const existing = message.utteranceAnalysis
  // 没有任何结论：这是第一次分析，或上次请求失败没写回。
  if (!existing) return 'analyze'
  // 上次没算出结论：允许重试，否则这句永远停在"无结论"。
  if (existing.evaluated === false) return 'analyze'
  // 已有真实结论：直接复用，不重复请求。
  return 'reuse'
}

/**
 * 纯函数式核心：组装载荷 → 请求 → 合并发音 → 返回结论。
 *
 * 不做幂等短路（由 decideAnalysis 在上层判），因为"要不要重试"是策略，
 * 这里只负责"一次分析怎么做"。这样它会话状态无关，可以在 node 环境直接单测。
 */
export async function analyzeCompletedTurn(
  input: AnalyzeCompletedTurnInput,
): Promise<UtteranceAnalysis | null> {
  const { messages, targetId, context, patch, getPronunciation } = input
  const message = messages.find((m) => m.id === targetId)
  if (!message) return null

  const payload = buildPayloadForMessage({
    // 载荷只需要 id/role/content：它是分析层的输入契约，不是 UI 结构。
    messages: messages.map((m) => ({ id: m.id, role: m.role, content: m.text })),
    targetId,
    context,
  })
  if (!payload) return null

  patch(targetId, { isAnalyzing: true })
  /** 结论已经连同 isAnalyzing=false 一起写回，finally 里不要重复写。 */
  let settled = false
  try {
    // 发音与文本是两条时机不同的链路：音频采集那一刻就送评估（音频是瞬时资源），
    // 文本等对方回应落地才有判据。所以先补发音，再把结论挂到文本分析上。
    const pronunciation = getPronunciation ? await getPronunciation(message) : null
    const analysis = await analyzeUtterance(payload)
    // 没拿到结论不写回：失败是一次性事件，不该被缓存成永久结论。
    if (!analysis) return null
    const merged = attachPronunciation(
      analysis,
      {
        pronunciationAssessment:
          pronunciation?.pronunciation ?? message.pronunciationAssessment,
        recordingUrl: pronunciation?.recordingUrl ?? message.recordingUrl,
      },
      message.text,
    )
    patch(targetId, { utteranceAnalysis: merged, isAnalyzing: false })
    settled = true
    return merged
  } catch (err) {
    console.error('[analyzeCompletedTurn] 分析失败:', err)
    return null
  } finally {
    // 「分析中」是一个瞬态，不是结论：只要这次调用结束就必须收掉。
    // 泄漏在这里的表现是按钮永久转圈——学生既拿不到结论，也点不动重试。
    if (!settled) patch(targetId, { isAnalyzing: false })
  }
}

export interface UseTurnAnalysisOptions {
  context: DialogueContext
  /** 读当前会话（每次调用都读最新快照，不用闭包里的旧数组）。 */
  getMessages: () => readonly AnalysisMessageView[]
  patchMessage: AnalyzeCompletedTurnInput['patch']
  getPronunciation?: AnalyzeCompletedTurnInput['getPronunciation']
}

export interface TurnAnalysis {
  /** 分析一条用户发言；返回结论或 null（失败/消息不存在）。 */
  analyze: (messageId: string) => Promise<UtteranceAnalysis | null>
  /** 这条是否正在分析（按 id）。 */
  isAnalyzing: (messageId: string) => boolean
}

export function useTurnAnalysis(options: UseTurnAnalysisOptions): TurnAnalysis {
  const optionsRef = useRef(options)
  optionsRef.current = options
  const [analyzingIds, setAnalyzingIds] = useState<Record<string, boolean>>({})
  /**
   * 在途去重：同一个 id 被连点两次时只发一次请求。
   * 用 ref 而不是 state：它要在同一个同步块里立刻生效，state 更新是异步的。
   */
  const inflightRef = useRef<Map<string, Promise<UtteranceAnalysis | null>>>(new Map())

  const analyze = useCallback(async (messageId: string): Promise<UtteranceAnalysis | null> => {
    const inflight = inflightRef.current.get(messageId)
    if (inflight) return inflight

    const messages = optionsRef.current.getMessages()
    const message = messages.find((m) => m.id === messageId)
    if (!message) return null

    const decision = decideAnalysis(message)
    if (decision === 'reuse') return message.utteranceAnalysis ?? null
    if (decision === 'skip') return null

    const { context, patchMessage, getPronunciation } = optionsRef.current
    setAnalyzingIds((prev) => ({ ...prev, [messageId]: true }))
    const task = analyzeCompletedTurn({
      messages,
      targetId: messageId,
      context,
      patch: patchMessage,
      getPronunciation,
    })
    inflightRef.current.set(messageId, task)
    try {
      return await task
    } finally {
      inflightRef.current.delete(messageId)
      setAnalyzingIds((prev) => {
        if (!prev[messageId]) return prev
        const next = { ...prev }
        delete next[messageId]
        return next
      })
    }
  }, [])

  const isAnalyzing = useCallback((messageId: string) => Boolean(analyzingIds[messageId]), [analyzingIds])

  return { analyze, isAnalyzing }
}
