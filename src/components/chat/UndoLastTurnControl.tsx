'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Reply } from 'lucide-react'
import { EMPTY_ASSISTANT_TEXT, type UndoAvailability } from '@/lib/chat/undo-turn'

/**
 * 「撤销上一轮」入口（L2/L3）。
 *
 * 第一性原理：这个组件只负责「把可撤销性表达成一个可点的动作，并在确认前
 * 让用户看清要删什么」。它不持消息真源、不判断轮次、不猜测输入框草稿——
 * availability / preview / hasDraft 全部由装配层传入。
 */
export interface UndoLastTurnControlProps {
  availability: UndoAvailability
  preview: { userText: string; assistantText: string } | null
  /** 来自真实草稿状态的 hasDraft；确认文案据此追加替换提示。 */
  hasDraft?: boolean
  /**
   * 这条入口要回到第几轮开始（1 起）。不传 = 撤销最后一轮。
   *
   * 为什么用轮次号而不是消息 id：撤销的语义是「回到第 N 轮重新说」，
   * 而轮次号是用户能看懂的那个坐标（页面上就写着「第 3 / 7 轮」）。
   */
  targetTurn?: number
  /** 这一次会一起删掉几轮（含目标轮）：只用于确认层文案，不参与判定。 */
  removingTurns?: number
  onConfirm: (targetTurn?: number) => void
  /**
   * action = 挤进消息动作行（与「分析这句话 / 播放我的录音」并排，当前位置）；
   * notice = 轮次上限提交区；summary = 完成摘要卡。
   *
   * 为什么主形态是 action：撤销针对的是「我说的那一句」，它理所当然属于那条消息的
   * 动作组——用户刚说完，视线和手指都停在那条气泡下方，不该再去找屏幕另一端。
   */
  variant?: 'action' | 'notice' | 'summary'
  className?: string
}

const REASON_TEXT: Record<string, string> = {
  loading: '正在准备对话，稍后可撤销',
  generating: 'AI 正在回复，生成结束后可撤销',
  recording: '录音或识别中，结束后可撤销',
  call_active: '通话结束后可撤销',
  undoing: '正在撤销…',
  inconsistent: '当前会话状态需要刷新后才能撤销',
  opening_only: '还没有可撤销的发言',
  report_locked: '报告已提交，无法撤销',
}

export default function UndoLastTurnControl({
  availability,
  preview,
  hasDraft = false,
  targetTurn,
  removingTurns = 1,
  onConfirm,
  variant = 'action',
  className = '',
}: UndoLastTurnControlProps) {
  const [confirming, setConfirming] = useState(false)

  // 入口不可见（报告锁定/加载中）时不渲染，也不保留弹层。
  useEffect(() => {
    if (!availability.visible && confirming) setConfirming(false)
  }, [availability.visible, confirming])

  if (!availability.visible) return null

  const disabled = !availability.enabled
  const reason = availability.reason ? REASON_TEXT[availability.reason] : undefined

  const triggerClass =
    variant === 'summary'
      ? 'text-xs font-medium text-[#4F7CF0] underline-offset-2 hover:underline disabled:text-gray-300'
      : variant === 'notice'
        ? 'text-xs font-medium text-[#6B7280] underline-offset-2 hover:text-[#4F7CF0] hover:underline disabled:text-gray-300'
        // 与 MessageAction 的 neutral 同尺寸同圆角：同一行里不允许出现两种按钮语法。
        // 只有图标 + aria-label（名字在按钮上显式给出），动作行里塞四个字会把气泡撑到换行。
        : 'flex h-7 w-7 items-center justify-center rounded-full bg-gray-50 text-gray-500 transition-colors hover:bg-gray-100 hover:text-[#4F7CF0] disabled:cursor-not-allowed disabled:text-gray-300'

  return (
    <>
      <button
        type="button"
        data-testid="undo-turn-trigger"
        className={triggerClass + (className ? ' ' + className : '')}
        onClick={() => setConfirming(true)}
        disabled={disabled}
        aria-disabled={disabled}
        aria-label="撤销上一轮"
        title={reason}
      >
        <Reply className="h-3.5 w-3.5" aria-hidden="true" />
        {/* 图标态把文字交给读屏：动作行里只放图标，名字走 aria-label/title。 */}
        <span className={variant === 'action' ? 'sr-only' : undefined}>撤销上一轮</span>
      </button>

      {confirming && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 flex items-end justify-center bg-black/40 p-4 sm:items-center"
          // 全局 tabbar 是 z-50 且晚于页面渲染：同层级会被它盖住并吃掉点击。
          // 撤销确认是阻塞式决策，必须压在导航之上（与通话层同一口径，见 CallOverlay）。
          style={{ zIndex: 100 }}
          role="dialog"
          aria-modal="true"
          aria-label="确认撤销上一轮"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            {/* 多轮撤销必须把「会一起消失几轮」写进标题：用户点的是第 2 轮的按钮，
                但第 3–5 轮也会一起没——不写清楚就是一次意外删除。 */}
            <h2 className="text-base font-semibold text-gray-900">
              {removingTurns > 1 && targetTurn
                ? `撤销到第 ${targetTurn} 轮？`
                : '撤销上一轮？'}
            </h2>
            <p className="mt-1 text-xs text-gray-500">
              {removingTurns > 1
                ? `将从第 ${targetTurn} 轮重新开始，删除这一轮及之后共 ${removingTurns} 轮的用户消息、AI 回复，以及录音、发音评估、单句分析、朗读音频和目标进度。`
                : '将同时删除这一轮的用户消息、AI 回复，以及录音、发音评估、单句分析、朗读音频和本轮目标进度。'}
            </p>

            <div className="mt-4 space-y-2 rounded-xl bg-gray-50 p-3 text-xs">
              <div>
                <span className="text-gray-400">你说：</span>
                <span className="text-gray-800">{preview?.userText || '（无内容）'}</span>
              </div>
              <div>
                <span className="text-gray-400">AI 回复：</span>
                <span className="text-gray-800">{preview?.assistantText || EMPTY_ASSISTANT_TEXT}</span>
              </div>
            </div>

            {hasDraft && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
                {removingTurns > 1
                  ? '输入框现有内容会被第 ' + (targetTurn ?? 1) + ' 轮的原话替换。'
                  : '输入框现有内容会被这一轮的原话替换。'}
              </p>
            )}

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setConfirming(false)}
                className="flex-1 rounded-xl border border-gray-200 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-50"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="undo-turn-confirm"
                onClick={() => {
                  setConfirming(false)
                  onConfirm(targetTurn)
                }}
                className="flex-1 rounded-xl bg-[#EF4444] py-2.5 text-sm font-semibold text-white hover:bg-red-600"
              >
                撤销
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
