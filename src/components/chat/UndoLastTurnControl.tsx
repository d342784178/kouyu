'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Reply } from 'lucide-react'
import type { UndoAvailability } from '@/lib/chat/undo-turn'

/**
 * 「撤销上一轮」入口（L2/L3）。
 *
 * 第一性原理：这个组件只负责「把可撤销性表达成一个可点的动作，并在确认前
 * 让用户知道会删掉多少」。它不持消息真源、不判断轮次——availability / targetTurn /
 * removingTurns 全部由装配层传入。
 *
 * 确认层刻意保持最小（2026-12-11 按用户要求收敛）：标题说清「撤到第几轮」，
 * 一行副文案说清「一共删几轮」，然后是取消/撤销。原来的「你说：… / AI 回复：…」
 * 预览块与六类被删数据的清单已删除——用户点的是自己刚看过的那条气泡，
 * 复述一遍不会增加信息，只让每次确认多读五行字。
 */
export interface UndoLastTurnControlProps {
  availability: UndoAvailability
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
  loading: 'a_2814891a0bc7',
  generating: 'a_35c0cb60dea3',
  recording: 'a_3ddb775ffefd',
  call_active: 'a_b20fec986155',
  undoing: 'a_d2a19bc7ca19',
  inconsistent: 'a_4e98f3a83018',
  opening_only: 'a_024161779c25',
  report_locked: 'a_a4f941111075',
}

export default function UndoLastTurnControl({
  availability,
  targetTurn,
  removingTurns = 1,
  onConfirm,
  variant = 'action',
  className = '',
}: UndoLastTurnControlProps) { const __t = useAutoT();
  const [confirming, setConfirming] = useState(false)

  // 入口不可见（报告锁定/加载中）时不渲染，也不保留弹层。
  useEffect(() => {
    if (!availability.visible && confirming) setConfirming(false)
  }, [availability.visible, confirming])

  if (!availability.visible) return null

  const disabled = !availability.enabled
  const reasonKey = availability.reason ? REASON_TEXT[availability.reason] : undefined
  const reason = reasonKey ? __t(reasonKey) : undefined

  const triggerClass =
    variant === 'summary'
      ? 'text-xs font-medium text-[var(--ember)] underline-offset-2 hover:underline disabled:text-gray-300'
      : variant === 'notice'
        ? 'text-xs font-medium text-[var(--muted)] underline-offset-2 hover:text-[var(--ember)] hover:underline disabled:text-gray-300'
        // 与 MessageAction 的 neutral 同尺寸同圆角：同一行里不允许出现两种按钮语法。
        // 只有图标 + aria-label（名字在按钮上显式给出），动作行里塞四个字会把气泡撑到换行。
        : 'flex h-7 w-7 items-center justify-center rounded-full bg-[var(--chip)] text-gray-500 transition-colors hover:bg-gray-100 hover:text-[var(--ember)] disabled:cursor-not-allowed disabled:text-gray-300'

  return (
    <>
      <button
        type="button"
        data-testid="undo-turn-trigger"
        className={triggerClass + (className ? ' ' + className : '')}
        onClick={() => setConfirming(true)}
        disabled={disabled}
        aria-disabled={disabled}
        aria-label={__t("a_c36ec1020389")}
        title={reason}
      >
        <Reply className="h-3.5 w-3.5" aria-hidden="true" />
        {/* 图标态把文字交给读屏：动作行里只放图标，名字走 aria-label/title。 */}
        <span className={variant === 'action' ? 'sr-only' : undefined}>{__t("a_c36ec1020389")}</span>
      </button>

      {confirming && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 flex items-end justify-center bg-black/40 p-4 sm:items-center"
          // 全局 tabbar 是 z-50 且晚于页面渲染：同层级会被它盖住并吃掉点击。
          // 撤销确认是阻塞式决策，必须压在导航之上（与通话层同一口径，见 CallOverlay）。
          style={{ zIndex: 100 }}
          role="dialog"
          aria-modal="true"
          aria-label={__t("a_8ae786cb8c57")}
        >
          <div className="w-full max-w-md rounded-2xl bg-[var(--card)] p-5 shadow-float">
            {/* 多轮撤销必须把「会一起消失几轮」写进标题：用户点的是第 2 轮的按钮，
                但第 3–5 轮也会一起没——不写清楚就是一次意外删除。 */}
            <h2 className="text-base font-semibold text-gray-900">
              {removingTurns > 1 && targetTurn
                ? __t("a_96a08a618cb2", targetTurn)
                : __t("a_673032e05f4b")}
            </h2>
            <p className="mt-1 text-xs text-gray-500">
              {removingTurns > 1
                ? __t("a_7eb7687b1aad", targetTurn, removingTurns)
                : __t("a_b767861f36e7")}
            </p>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setConfirming(false)}
                className="flex-1 rounded-xl border border-gray-200 py-2.5 text-sm font-medium text-[var(--muted)] hover:bg-[var(--chip)]"
              >
                {__t("a_4d0b4688c787")}</button>
              <button
                type="button"
                data-testid="undo-turn-confirm"
                onClick={() => {
                  setConfirming(false)
                  onConfirm(targetTurn)
                }}
                className="flex-1 rounded-xl bg-[var(--err)] py-2.5 text-sm font-semibold text-white hover:bg-red-600"
              >
                {__t("a_9fcefd8dc81e")}</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
