'use client'

/**
 * ReplyIntentSheet —— LLM 回复「意图分析」结果面板（L2 展示件）。
 *
 * 这是 AiMessage 💡 按钮的展开形态：顶部一句话说清「这条回复在等什么」，
 * 下面给四个固定角度（直接答/反问确认/补充信息/追问）的可借鉴英文句。
 * 翻译说「对方说了什么」，这里说「对方想要什么、我怎么接」。
 *
 * L2 硬边界（message/index.ts:9-14 同源）：只渲染 props，不发请求、
 * 不持加载态、不碰播放/滚动机制。三值状态与请求全部由页面持有，
 * 本组件拿到的永远是已就绪的结论或 null（null = 页面根本不渲染它）。
 *
 * 关闭三通道与 UndoLastTurnControl（src/components/chat/UndoLastTurnControl.tsx:100）
 * 同一 portal 样式：遮罩点击、右上角 X、Esc。
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import type { ReplyIntent } from '@/lib/chat/reply-intent'

export interface ReplyIntentSheetProps {
  /** 已就绪的分析结论。页面只在它非 null 时渲染本组件。 */
  intent: ReplyIntent
  /** 说话人标签（如「AI 前台」），缺省不显示。 */
  label?: string
  onClose: () => void
}

/** 角度标题下的英文句芯片：点击复制到剪贴板，方便直接照抄进输入框。 */
function Chip({
  text,
  copied,
  onCopy,
  slotKey,
}: {
  text: string
  copied: boolean
  onCopy: (key: string, t: string) => void
  /** 位置键（angle.key-i）：复制反馈按位置标识，不按文案。 */
  slotKey: string
}) {
  return (
    <button
      type="button"
      onClick={() => onCopy(slotKey, text)}
      className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-left text-sm text-gray-700 transition-colors hover:border-[#4F7CF0] hover:bg-blue-50/60"
      // 复制是纯本地交互：剪贴板写入不走网络，不碰 boundary-check 的禁令。
      aria-label={copied ? '已复制' : `复制这句话：${text}`}
      data-testid="reply-intent-chip"
    >
      <span className="block">{text}</span>
      {copied && <span className="mt-1 block text-xs text-[#4F7CF0]">已复制，去输入框粘贴吧</span>}
    </button>
  )
}

export default function ReplyIntentSheet({ intent, label, onClose }: ReplyIntentSheetProps) {
  /**
   * 已复制的那一句用**位置键**（angle.key-i）标识，不用文案。
   *
   * 模型完全可能在不同角度给出同一句英文（尤其 "Sure." 这类短句）：按文案比对时
   * 两处会同时亮「已复制」，而用户只点了一处——反馈说了一件没发生的事。
   */
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const copyTimer = useRef<number | null>(null)

  // Esc 关闭：抽屉与对话同为模态层，Esc 是这类浮层的通用退出键。
  // 监听只挂一次（[]），回调从 ref 取最新的 onClose：两页都传内联箭头函数，
  // 直接依赖 [onClose] 会让每次重渲染（例如复制芯片触发 setCopiedKey）都
  // remove + add 一次全局 keydown 监听——功能对，但是白抖，且是「同一次按键
  // 命中两个监听器」的温床。
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 打开期间锁住背后页面滚动（手机稿第 11 步：读建议时不该串动底下的气泡）。
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [])

  // 复制反馈 1.5s 后自清；组件卸载时清掉定时器，避免对已卸载组件 setState。
  useEffect(() => () => {
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
  }, [])

  /**
   * 复制反馈只在**真的写进剪贴板之后**才亮。
   *
   * writeText 返回 Promise：非安全上下文（http 局域网调试、部分内嵌 WebView）里它是
   * reject 而不是 throw，try/catch 接不到——旧写法会同时产生两个后果：控制台一条
   * unhandled rejection，界面上却已经打出「已复制，去输入框粘贴吧」。用户粘贴出上一句
   * 旧内容时，会以为是自己复制错了。
   */
  const handleCopy = (key: string, text: string) => {
    const write = navigator.clipboard?.writeText(text)
    if (!write) {
      // 环境根本没有 clipboard API：静默降级，句子仍在屏上可手抄。
      return
    }
    void write.then(
      () => {
        setCopiedKey(key)
        if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
        copyTimer.current = window.setTimeout(() => setCopiedKey(null), 1500)
      },
      () => {
        // 拒绝也静默：不亮「已复制」，也不去清掉别的芯片已亮的反馈（那是另一句话的事实）。
      },
    )
  }

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center"
      onClick={onClose}
      data-testid="reply-intent-sheet"
    >
      {/* 遮罩：与 UndoLastTurnControl 同款 bg-black/40。 */}
      <div className="absolute inset-0 bg-black/40" aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="回复意图分析"
        className="relative flex max-h-[85vh] w-full max-w-lg flex-col rounded-t-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶部拖拽条：纯视觉提示可下滑关闭（真正关闭走遮罩/按钮/Esc）。 */}
        <div className="flex justify-center pt-3" aria-hidden>
          <div className="h-1 w-10 rounded-full bg-gray-300" />
        </div>

        <div className="flex items-start justify-between px-5 pb-2 pt-3">
          <div>
            <h2 className="text-base font-semibold text-gray-900">这条回复在等什么</h2>
            {label && <p className="mt-0.5 text-xs text-gray-500">{label}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭分析面板"
            className="rounded-full p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
            data-testid="reply-intent-close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 pb-6 pt-1">
          {/* 意图摘要卡：蓝左框（手机稿第 12 步），tag 一句定性 + line 点破潜台词。 */}
          <div
            className="rounded-lg border-l-4 border-[#4F7CF0] bg-blue-50/70 px-4 py-3"
            data-testid="reply-intent-summary"
          >
            <p className="text-sm leading-relaxed text-gray-800">
              <b className="font-semibold text-[#4F7CF0]">{intent.summary.tag}</b>
              <span className="mx-1.5 text-gray-400">·</span>
              <span>{intent.summary.line}</span>
            </p>
          </div>

          {/*
            四个角度：title/hint 一律读 angle 上的字段，不在这一层查 ANGLE_LABEL。
            回填发生在 L0（parseReplyIntent），数据里已经带着中文标题与副标；
            组件再查一次表就是两条真源——将来加第五个角度、或让标题随难度变化时，
            会出现「数据里是 A、界面上是 B」，而单测断言的字段 UI 根本不读。
          */}
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-400">你可以这样回</p>
            <div className="space-y-3">
              {intent.angles.map((angle) => (
                <section key={angle.key} data-testid="reply-intent-angle">
                  <h3 className="text-sm font-semibold text-gray-900">{angle.title}</h3>
                  <p className="mb-1.5 text-xs text-gray-500">{angle.hint}</p>
                  <div className="space-y-1.5">
                    {angle.examples.map((example, i) => {
                      // 位置键同时做 React key 与高亮键：模型在同一角度里给两句一字不差的话
                      // 时不会撞 key，跨角度重复句也不会一起亮。
                      const slotKey = angle.key + '-' + i
                      return (
                        <Chip
                          key={slotKey}
                          text={example}
                          copied={copiedKey === slotKey}
                          onCopy={handleCopy}
                          slotKey={slotKey}
                        />
                      )
                    })}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
