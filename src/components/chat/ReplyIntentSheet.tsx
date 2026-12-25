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
 * 朗读与发送因此只能是回调上抛：合成与播放住在 L1（useVoicePractice），
 * 本层自持任何播放实现都会被 boundary-check.sh 判红（见该脚本第 6 条）。
 *
 * 关闭四通道与 UndoLastTurnControl（src/components/chat/UndoLastTurnControl.tsx:100）
 * 同一 portal 样式：遮罩点击、右上角 X、Esc、下拉拖拽。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Loader2, Send, Volume2, X } from 'lucide-react'
import type { ReplyAngle, ReplyExample, ReplyIntent } from '@/lib/chat/reply-intent'

/**
 * 拖动关闭的位移阈值（px）。
 *
 * 取 88 而不是「一半高度」：抽屉最高 85vh，一半在手机上要滑 300px 以上，
 * 单手握持时拇指够不到——那样等于这条通道不存在。
 */
const DRAG_CLOSE_DISTANCE = 88
/**
 * 拖动关闭的速度阈值（px/ms）。
 *
 * 只有位移阈值会让「快速一甩」失效：甩 60px 只用了 40ms，用户明确表达了关闭，
 * 却因为没滑够 88px 弹回去。位移与速度取其一即可关闭。
 */
const DRAG_CLOSE_VELOCITY = 0.6

/**
 * 入场 / 退场时长（ms）。
 *
 * 入场比退场长：打开时用户要看清「这是什么」，关掉时只想它快点让开。
 * 两者都远短于 400ms——再长就会在连续操作里被感知成卡顿。
 */
const ENTER_MS = 260
const EXIT_MS = 200

export interface ReplyIntentSheetProps {
  /** 已就绪的分析结论。页面只在它非 null 时渲染本组件。 */
  intent: ReplyIntent
  /** 说话人标签（如「AI 前台」），缺省不显示。 */
  label?: string
  onClose: () => void
  /**
   * 朗读一句建议。页面传 useVoicePractice().speak —— 合成、互斥、播放全在 L1。
   * 不传则不渲染朗读按钮（不画一个点不动的按钮）。
   */
  onSpeak?: (text: string, id: string) => void
  /** 正在朗读的那一句（位置键 angle.key-i）。由页面的 playingId 透传，本层只比对。 */
  speakingKey?: string | null
  /** 正在合成的那一句（位置键）。合成期有 0.3–1s 真空档，不显示就是在装死。 */
  loadingKey?: string | null
  /**
   * 停掉当前朗读。传了才把朗读按钮做成 toggle。
   *
   * 没有它时，再点同一句只能「重新播一遍」——按钮亮着却停不下来，
   * 用户唯一的出路是关掉面板（而关面板并不保证停音频）。
   */
  onStopSpeak?: () => void
  /**
   * 把一句建议直接作为用户发言发出去。不传则不渲染发送按钮。
   *
   * 发送是不可撤销的副作用（会触发 AI 回复、消耗一轮），所以本组件只负责
   * 「确认」这一步，真正的发送语义（轮次闸门、单飞）仍在页面手里。
   */
  onSend?: (text: string) => void
  /** 非空时快速发送禁用，文案即原因（例如「本轮已达轮次上限」）。 */
  sendBlockedReason?: string | null
}

/** 角度标题行：点一次展开，再点收起；同一时刻只展开一个（手风琴）。 */
function AngleHeader({
  angle,
  open,
  panelId,
  onToggle,
}: {
  angle: ReplyAngle
  open: boolean
  panelId: string
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={panelId}
      className="flex w-full items-start justify-between gap-2 rounded-lg px-1 py-2 text-left transition-colors hover:bg-[var(--chip)]"
      data-testid="reply-intent-angle-toggle"
    >
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-gray-900">{angle.title}</span>
        {/* 副标留在标题行、不放进展开区：它回答「这个角度什么时候用」，
            正是用户决定展开哪一个的依据；藏进面板里等于先猜后看。 */}
        <span className="mt-0.5 block text-xs text-gray-500">{angle.hint}</span>
      </span>
      <ChevronDown
        className={
          'mt-0.5 h-4 w-4 shrink-0 text-[var(--faint)] transition-transform ' + (open ? 'rotate-180' : '')
        }
        aria-hidden
      />
    </button>
  )
}

/**
 * 一句建议：整块可点即复制，右侧两个动作按钮。
 *
 * 复制仍占整块（不是第三个图标）：这是这一栏最常用、最轻的动作，
 * 它不需要确认、不产生副作用，做成图标反而多一次瞄准。
 */
function ExampleRow({
  example,
  slotKey,
  copied,
  speaking,
  loading,
  canSpeak,
  canSend,
  sendBlockedReason,
  onCopy,
  onSpeak,
  onRequestSend,
  onStop,
}: {
  example: ReplyExample
  /** 位置键（angle.key-i）：复制/朗读反馈按位置标识，不按文案。 */
  slotKey: string
  copied: boolean
  speaking: boolean
  loading: boolean
  canSpeak: boolean
  canSend: boolean
  sendBlockedReason?: string | null
  onCopy: (key: string, t: string) => void
  onSpeak: (text: string, key: string) => void
  onRequestSend: (example: ReplyExample) => void
  /** 停朗读；不传时朗读按钮只是「播一次」。 */
  onStop?: () => void
}) {
  const { text, translation } = example
  return (
    <div className="flex items-start gap-0.5 rounded-lg border border-gray-200 bg-[var(--card)] transition-colors hover:border-[var(--ember)]">
      <button
        type="button"
        onClick={() => onCopy(slotKey, text)}
        className="min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left hover:bg-blue-50/60"
        // 复制是纯本地交互：剪贴板写入不走网络，不碰 boundary-check 的禁令。
        aria-label={copied ? '已复制' : `复制这句话：${text}`}
        data-testid="reply-intent-chip"
      >
        <span className="block text-sm text-gray-700">{text}</span>
        {/*
          中文意思与英文同块、在下方一行：用户判断「这句能不能说」靠的是意思，
          不是单词。做成第二个可点区域会让「点哪里是复制」变得含糊——
          复制永远复制英文，译文只是解释。
        */}
        {translation ? (
          <span className="mt-0.5 block text-xs leading-relaxed text-gray-500" data-testid="reply-intent-example-zh">
            {translation}
          </span>
        ) : null}
        {copied && <span className="mt-1 block text-xs text-[var(--ember)]">已复制，去输入框粘贴吧</span>}
      </button>

      {canSpeak && (
        <button
          type="button"
          // 正在播这一句时是「停」，不是「再播一遍」：toggle 由这里判定，
          // 音频互斥在 L1，本层只表达用户意图。
          onClick={() => (speaking && onStop ? onStop() : onSpeak(text, slotKey))}
          aria-label={speaking ? '停止朗读这句话' : `朗读这句话：${text}`}
          aria-pressed={speaking}
          className={
            'mt-1 shrink-0 rounded-full p-1.5 transition-colors hover:bg-gray-100 ' +
            (speaking ? 'text-[var(--ember)]' : 'text-[var(--faint)] hover:text-[var(--muted)]')
          }
          data-testid="reply-intent-speak"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Volume2 className="h-4 w-4" aria-hidden />
          )}
        </button>
      )}

      {canSend && (
        <button
          type="button"
          onClick={() => onRequestSend(example)}
          disabled={!canSend || Boolean(sendBlockedReason)}
          // 禁用必须带原因：按钮灰着而没有任何解释，用户只会反复点。
          title={sendBlockedReason ?? undefined}
          aria-label={sendBlockedReason ? `发送这句话（${sendBlockedReason}）` : `发送这句话：${text}`}
          className="mt-1 mr-1 shrink-0 rounded-full p-1.5 text-[var(--faint)] transition-colors hover:bg-blue-50 hover:text-[var(--ember)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--faint)]"
          data-testid="reply-intent-send"
        >
          <Send className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  )
}

export default function ReplyIntentSheet({
  intent,
  label,
  onClose,
  onSpeak,
  speakingKey = null,
  loadingKey = null,
  onStopSpeak,
  onSend,
  sendBlockedReason = null,
}: ReplyIntentSheetProps) {
  /**
   * 已复制的那一句用**位置键**（angle.key-i）标识，不用文案。
   *
   * 模型完全可能在不同角度给出同一句英文（尤其 "Sure." 这类短句）：按文案比对时
   * 两处会同时亮「已复制」，而用户只点了一处——反馈说了一件没发生的事。
   */
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const copyTimer = useRef<number | null>(null)

  /**
   * 手风琴：同时只展开一个角度，默认展开第一个。
   *
   * 默认展开而不是全收起：面板一打开就该有一句现成可抄的话，
   * 全收起会让这一屏退化成四个标题——用户得先猜「哪个是我要的」。
   */
  const [openKey, setOpenKey] = useState<string | null>(() => intent.angles[0]?.key ?? null)

  /**
   * 抽屉的物理阶段：入场中 / 停稳 / 退场中。
   *
   * 没有这一层时，组件是「挂载即出现在最终位置、卸载即消失」——那不是抽屉，
   * 是一张贴图。抽屉的全部语义在于「它从边缘滑进来、又滑回去」，
   * 所以关闭必须先播完退场动画再真正卸载（`onClose` 推迟到动画结束）。
   */
  const [phase, setPhase] = useState<'enter' | 'open' | 'exit'>('enter')

  /** 待确认发送的那一句。非 null 即确认层打开。 */
  const [pendingSend, setPendingSend] = useState<ReplyExample | null>(null)
  /** Esc 要先关确认层、再关面板：读的是最新值，所以走 ref。 */
  const pendingSendRef = useRef<ReplyExample | null>(null)
  pendingSendRef.current = pendingSend

  // Esc 关闭：抽屉与对话同为模态层，Esc 是这类浮层的通用退出键。
  // 监听只挂一次（[]），回调从 ref 取最新的 onClose：两页都传内联箭头函数，
  // 直接依赖 [onClose] 会让每次重渲染（例如复制芯片触发 setCopiedKey）都
  // remove + add 一次全局 keydown 监听——功能对，但是白抖，且是「同一次按键
  // 命中两个监听器」的温床。
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  /**
   * 关闭的唯一入口：先播退场，再通知页面卸载。
   *
   * 四条关闭通道（遮罩 / X / Esc / 拖拽）与「发送后收起」都必须走这里——
   * 任何一处直接调 `onClose` 都会让那一条路径变成瞬移消失，
   * 而其余三条是滑出的，用户会以为程序在两种行为之间抖。
   */
  const closingRef = useRef(false)
  const exitTimerRef = useRef<number | null>(null)
  const requestClose = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    setPhase('exit')
    // 系统开了「减少动态效果」时不播动画，但仍要走同一条路径（延迟 0），
    // 否则这里会变成第二个「直接卸载」的旁路。
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    exitTimerRef.current = window.setTimeout(() => onCloseRef.current(), reduced ? 0 : EXIT_MS)
  }, [])
  const requestCloseRef = useRef(requestClose)
  requestCloseRef.current = requestClose

  // 入场：挂载时在屏幕外，下一帧再切到 open 让过渡真的跑起来。
  // 必须**双帧**：单帧时浏览器常把「初始样式」和「改成终态」合并成一次样式计算，
  // 过渡直接被跳过——这是「动画写了却不出现」最常见的原因。
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    if (reduced) {
      setPhase('open')
      return
    }
    let inner = 0
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setPhase('open'))
    })
    return () => {
      cancelAnimationFrame(outer)
      cancelAnimationFrame(inner)
    }
  }, [])

  // 退场定时器必须在卸载时清掉：不清会在组件已经卸载后再调一次 onClose，
  // 而 onClose 通常是页面里的 setState（对已卸载组件 setState 的告警就是这么来的）。
  useEffect(
    () => () => {
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current)
    },
    [],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // 确认层在最上面：Esc 先退它。否则一次 Esc 会把「正在确认的发送」连面板一起关掉，
      // 用户会以为自己确认过了。
      if (pendingSendRef.current !== null) {
        setPendingSend(null)
        return
      }
      requestCloseRef.current()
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

  // ── 下拉关闭 ────────────────────────────────────────────────────────────
  // 顶部只有一根视觉拖拽条时，手势在用户脑子里是「可以拉」，手指拉下去却什么都没发生——
  // 那比不画这根条更糟。这里把它接成真的关闭通道：位移跟手、松手判定、不过阈值回弹。
  const [dragY, setDragY] = useState(0)
  const [dragging, setDragging] = useState(false)
  const dragStartRef = useRef<{ y: number; at: number } | null>(null)

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    // 标题行里有 X 按钮：从按钮上按下不是拖拽，否则「点关闭」会先被判成一次 0px 拖动。
    if ((e.target as HTMLElement).closest('button')) return
    dragStartRef.current = { y: e.clientY, at: Date.now() }
    setDragging(true)
    // 捕获指针：手指滑出这条 30px 高的拖拽条（几乎必然）后事件仍回到这里。
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current
    if (!start) return
    // 只跟手向下：向上拖没有对应语义（抽屉没有更大的展开态），别让面板浮起来。
    setDragY(Math.max(0, e.clientY - start.y))
  }

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current
    if (!start) return
    dragStartRef.current = null
    setDragging(false)
    const dy = Math.max(0, e.clientY - start.y)
    const velocity = dy / Math.max(1, Date.now() - start.at)
    if (dy >= DRAG_CLOSE_DISTANCE || velocity >= DRAG_CLOSE_VELOCITY) {
      // 走同一条关闭路径：从「已经拖下去的位置」继续滑出屏幕，
      // 而不是先弹回 0 再滑走（那会看到一帧回弹，手感很假）。
      requestClose()
      return
    }
    setDragY(0)
  }

  if (typeof document === 'undefined') return null

  const handleConfirmSend = () => {
    // 只发英文：译文是解释，不是要说的内容（发出去会被当成学习者发言再翻一次）。
    const text = pendingSend?.text
    setPendingSend(null)
    if (!text || !onSend) return
    onSend(text)
    // 发送后收起面板：接下来要看的是「AI 怎么回」，面板这时只会挡住对话。
    requestClose()
  }

  /**
   * 抽屉位移：入场/退场在屏幕外（100%），停稳后跟手拖拽。
   *
   * 用百分比而不是像素：抽屉高度随内容变（85vh 上限内），
   * 写死像素会在内容少时露出底部一条白边，内容多时又滑不到底。
   */
  const drawerOffset =
    phase === 'open' ? `translateY(${dragY}px)` : 'translateY(100%)'
  // 拖拽时不要过渡（要跟手）；入场/退场要过渡（要滑）；回弹也要过渡。
  const drawerTransition = dragging
    ? 'none'
    : `transform ${phase === 'exit' ? EXIT_MS : ENTER_MS}ms cubic-bezier(0.32, 0.72, 0, 1)`
  const backdropOpacity =
    phase === 'open' ? (dragY ? Math.max(0.15, 1 - dragY / 320) : 1) : 0

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center"
      onClick={requestClose}
      data-testid="reply-intent-sheet"
    >
      {/* 遮罩：与 UndoLastTurnControl 同款 bg-black/40；入场淡入、退场淡出、下拉时随位移变淡。 */}
      <div
        className="absolute inset-0 bg-black/40"
        aria-hidden
        style={{
          opacity: backdropOpacity,
          transition: `opacity ${phase === 'exit' ? EXIT_MS : ENTER_MS}ms ease-out`,
        }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="回复意图分析"
        className="relative flex max-h-[85vh] w-full max-w-lg flex-col rounded-t-2xl bg-[var(--card)] shadow-float"
        onClick={(e) => e.stopPropagation()}
        style={{ transform: drawerOffset, transition: drawerTransition }}
        // 阶段对外可见：E2E 要能断言「它是滑进来的、也是滑走的」，
        // 而不是只能靠截图肉眼判断。这也是把「假抽屉」变成可回归判据的唯一办法。
        data-phase={phase}
      >
        {/* 拖拽区：视觉条 + 标题行。触摸区比那根 4px 的条大得多，才够得着。 */}
        <div
          className="shrink-0 cursor-grab select-none active:cursor-grabbing"
          // touch-action:none 是拖拽能生效的前提：默认值会让浏览器把竖直手势判成滚动。
          style={{ touchAction: 'none' }}
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          data-testid="reply-intent-drag"
        >
          <div className="flex justify-center pb-1 pt-3" aria-hidden>
            <div className="h-1 w-10 rounded-full bg-gray-300" />
          </div>

          <div className="flex items-start justify-between px-5 pb-2 pt-1">
            <div>
              <h2 className="text-base font-semibold text-gray-900">这条回复在等什么</h2>
              {label && <p className="mt-0.5 text-xs text-gray-500">{label}</p>}
            </div>
            <button
              type="button"
              onClick={requestClose}
              aria-label="关闭分析面板"
              className="rounded-full p-1.5 text-[var(--faint)] transition-colors hover:bg-gray-100 hover:text-[var(--muted)]"
              data-testid="reply-intent-close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 pb-6 pt-1">
          {/*
            原句卡：先把「他在说什么」摆出来，再讲「他在等什么」。
            少了这一块，用户要在气泡和面板之间来回看——而气泡往往已经滚出屏幕，
            摘要里的「潜台词」就变成一句无从核对的判断。
            译文缺省（模型没给）时只显示原句：句子本身仍有价值，不能因此整块不渲染。
          */}
          {(intent.sourceText || intent.aiTranslation) && (
            <div className="rounded-lg bg-[var(--chip)] px-4 py-3" data-testid="reply-intent-source">
              {intent.sourceText && (
                <p className="text-sm leading-relaxed text-gray-700">{intent.sourceText}</p>
              )}
              {intent.aiTranslation && (
                <p
                  className="mt-1 text-xs leading-relaxed text-gray-500"
                  data-testid="reply-intent-source-zh"
                >
                  {intent.aiTranslation}
                </p>
              )}
            </div>
          )}

          {/* 意图摘要卡：蓝左框（手机稿第 12 步），tag 一句定性 + line 点破潜台词。 */}
          <div
            className="rounded-lg border-l-4 border-[var(--ember)] bg-blue-50/70 px-4 py-3"
            data-testid="reply-intent-summary"
          >
            <p className="text-sm leading-relaxed text-gray-800">
              <b className="font-semibold text-[var(--ember)]">{intent.summary.tag}</b>
              <span className="mx-1.5 text-[var(--faint)]">·</span>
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
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-[var(--faint)]">你可以这样回</p>
            <div className="space-y-1">
              {intent.angles.map((angle) => {
                const open = openKey === angle.key
                const panelId = 'reply-intent-panel-' + angle.key
                return (
                  <section key={angle.key} data-testid="reply-intent-angle">
                    <AngleHeader
                      angle={angle}
                      open={open}
                      panelId={panelId}
                      // 手风琴：点已展开的那个 = 收起（允许全收起，用户可能只想看标题）；
                      // 点别的 = 展开它并自动收起上一个（不需要先关再开）。
                      onToggle={() => setOpenKey(open ? null : angle.key)}
                    />
                    {open && (
                      <div id={panelId} className="space-y-1.5 pb-1 pt-1">
                        {angle.examples.map((example, i) => {
                          // 位置键同时做 React key、复制键与朗读键：模型在同一角度里给两句
                          // 一字不差的话时不会撞 key，跨角度重复句也不会一起亮/一起转。
                          const slotKey = angle.key + '-' + i
                          return (
                            <ExampleRow
                              key={slotKey}
                              example={example}
                              slotKey={slotKey}
                              copied={copiedKey === slotKey}
                              speaking={speakingKey === slotKey}
                              loading={loadingKey === slotKey}
                              canSpeak={Boolean(onSpeak)}
                              canSend={Boolean(onSend)}
                              sendBlockedReason={sendBlockedReason}
                              onCopy={handleCopy}
                              onSpeak={(text, key) => onSpeak?.(text, key)}
                              onRequestSend={setPendingSend}
                              onStop={onStopSpeak}
                            />
                          )
                        })}
                      </div>
                    )}
                  </section>
                )
              })}
            </div>
          </div>
        </div>
      </div>

      {/*
        发送确认层：发送是**不可撤销**的（会进对话、触发 AI 回复、消耗一轮），
        而这句话是模型给的、用户只是觉得合适——一次误触的代价是一整轮。
        层级压在面板之上（z-110），并自带遮罩点击关闭。
      */}
      {pendingSend !== null && createPortal(
        <div
          className="fixed inset-0 flex items-end justify-center bg-black/40 p-4 sm:items-center"
          style={{ zIndex: 110 }}
          role="dialog"
          aria-modal="true"
          aria-label="确认发送这句话"
          data-testid="reply-intent-send-dialog"
          onClick={() => setPendingSend(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[var(--card)] p-5 shadow-float"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-semibold text-gray-900">发送这句话？</h2>
            <p className="mt-2 rounded-lg bg-[var(--chip)] px-3 py-2 text-sm leading-relaxed text-gray-700">
              {pendingSend.text}
            </p>
            {/*
              确认层也要带中文：用户确认的是「说这句」，不是「发这串字母」。
              没有译文时他要自己在脑子里再翻一遍，等于把确认变成一次抽查。
            */}
            {pendingSend.translation ? (
              <p className="mt-1 px-3 text-xs leading-relaxed text-gray-500">{pendingSend.translation}</p>
            ) : null}
            <p className="mt-2 text-xs text-gray-500">
              发送后它就是你的发言，AI 会接着回复；这条建议面板会关闭。
            </p>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setPendingSend(null)}
                className="flex-1 rounded-xl border border-gray-200 py-2.5 text-sm font-medium text-[var(--muted)] hover:bg-[var(--chip)]"
                data-testid="reply-intent-send-cancel"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirmSend}
                className="flex-1 rounded-xl bg-[var(--ember)] py-2.5 text-sm font-semibold text-white hover:bg-blue-600"
                data-testid="reply-intent-send-confirm"
              >
                发送
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>,
    document.body,
  )
}
