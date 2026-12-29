'use client'

/**
 * 消息面板的统一挂载（app 层装配件）。
 *
 * 第一性原理：两个抽屉（句子分析 / 💡 意图）属于页面域——sheet 自己要播「听自己」、
 * 要调老师慢读，按分层规则不能下沉到 components/chat。但「什么时候挂、怎么挂、
 * 退出动画谁来播」是两页完全相同的一段接线，抄两遍就会漂移：
 * 实测 AI 页漏了外层 AnimatePresence，exit 动画一直没生效，而单测与边界检查都不会报。
 *
 * 这里的约束：只做装配，不持状态、不发请求、不碰播放。状态与关闭回调由页面的
 * useMessageActions 给出；打开哪条由 key 决定（每条结论一个实例）。
 */
import { AnimatePresence } from 'framer-motion'
import UtteranceAnalysisSheet from '@/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/components/UtteranceAnalysisSheet'
import ReplyIntentSheet from '@/components/chat/ReplyIntentSheet'
import type { UtteranceAnalysis } from '@/types'
import type { ReplyIntent } from '@/lib/chat/reply-intent'
import type { DialogueContext } from '@/lib/scene-learning/utterance-context'

export interface MessagePanelsProps {
  /** 当前打开的句子分析（null = 不渲染）。 */
  analysis: UtteranceAnalysis | null
  /** 当前打开的回复意图（null = 不渲染）。 */
  intent: ReplyIntent | null
  onCloseAnalysis(): void
  onCloseIntent(): void
  /** 场景目标，替代表达的语境之一。 */
  sceneGoal?: string
  /** 身份上下文（角色 / 目的 / 难度），决定「谁对谁说」的更好说法。 */
  analysisContext?: DialogueContext
  /** 意图面板的说话人标签，缺省不显示。 */
  intentLabel?: string
  /**
   * 意图面板内「读这一句」的接线。合成与播放住在页面域（L1），组件只表达意图；
   * 不传则不渲染朗读按钮。
   */
  intentVoice?: {
    onSpeak(text: string, key: string): void
    onStopSpeak?: () => void
    speakingKey?: string | null
    loadingKey?: string | null
  }
  /**
   * 意图面板内「快速发送」的接线。发送会开一轮对话、推进覆盖与轮次，
   * 闸门在页面；blockedReason 非空时按钮禁用并把它作为原因。
   */
  intentSend?: {
    onSend(text: string): void
    blockedReason?: string | null
  }
}

export default function MessagePanels({
  analysis,
  intent,
  onCloseAnalysis,
  onCloseIntent,
  sceneGoal,
  analysisContext,
  intentLabel,
  intentVoice,
  intentSend,
}: MessagePanelsProps) {
  return (
    <AnimatePresence>
      {analysis && (
        // 每个分析一条独立实例：替代表达、选中的 tab 都只对当前这句成立。
        // 复用同一个实例会让「上一条发言的更地道说法」留在这一条下面。
        <UtteranceAnalysisSheet
          key={analysis.id}
          analysis={analysis}
          onClose={onCloseAnalysis}
          sceneGoal={sceneGoal}
          context={analysisContext}
        />
      )}
      {intent && (
        // 每条结论一个独立实例：复制反馈只对当前这条成立。
        <ReplyIntentSheet
          key={intent.id}
          intent={intent}
          label={intentLabel}
          onClose={onCloseIntent}
          onSpeak={intentVoice?.onSpeak}
          onStopSpeak={intentVoice?.onStopSpeak}
          speakingKey={intentVoice?.speakingKey}
          loadingKey={intentVoice?.loadingKey}
          onSend={intentSend?.onSend}
          sendBlockedReason={intentSend?.blockedReason}
        />
      )}
    </AnimatePresence>
  )
}
