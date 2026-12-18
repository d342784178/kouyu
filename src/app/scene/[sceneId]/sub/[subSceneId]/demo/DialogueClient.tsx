'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import { ChatBubble, TypingBubble } from '@/components/chat/ChatBubble'
import BackButton from '@/components/ui/BackButton'
import Breadcrumb from '@/components/Breadcrumb'
import { getAudioUrl } from '@/lib/audioUrl'
import { playAudioUrl, stopSpeech } from '@/lib/scene-learning/speech-player'
import type { DemoDialogueAudioLine } from '@/lib/scene-learning/demo-dialogue'

/** 逐句展开节奏：打字指示 → 气泡出现并播音频 → 音频结束 → 下一句 */
const TYPING_MS = 420
const GAP_MS = 220
/** 这一句没有现成音频时，按阅读节奏停留，而不是瞬间跳过 */
const SILENT_READ_MS = 1300
/** 全局单一播放归属：同一时刻只可能有一句在发声 */
const OWNER = 'demo-dialogue'

type Phase = 'idle' | 'playing' | 'paused' | 'done'

interface DialogueClientProps {
  sceneId: string
  sceneName: string
  subSceneId: string
  subSceneName: string
  goal: string
  lines: DemoDialogueAudioLine[]
}

/**
 * 示范对话播放页（照抄自主练习的对话外观：无头像的左右气泡）。
 *
 * 第一性原理：这里没有「会话」——台词是数据库 qa_pair 的派生视图，整段是只读剧本。
 * 唯一随时间变化的量是「演到哪一句」，所以用 revealed 计数当游标，而不是再自持一份
 * 消息数组。这样既不会和会话内核的消息模型重复，也让暂停/续播/重播都只是游标运算。
 *
 * 音频是后端预生成的现成链接（qa_pairs.audio_url / follow_ups[].audio_url），
 * 经 getAudioUrl 解析后交给 speech-player 播放；本页不做任何实时 TTS 合成。
 */
export default function DialogueClient({
  sceneId,
  sceneName,
  subSceneId,
  subSceneName,
  goal,
  lines,
}: DialogueClientProps) {
  const router = useRouter()
  const [phase, setPhase] = useState<Phase>('idle')
  const [revealed, setRevealed] = useState(0)
  const [typing, setTyping] = useState(false)
  const [exitConfirm, setExitConfirm] = useState(false)

  const linesRef = useRef(lines)
  linesRef.current = lines
  const revealedRef = useRef(0)
  revealedRef.current = revealed
  const cursorRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 代数：暂停/重播/卸载都 +1，让旧的回调自然失效，避免竞态推进 */
  const runRef = useRef(0)
  const aliveRef = useRef(true)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const popHandlerRef = useRef<(() => void) | null>(null)

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const later = useCallback((fn: () => void, ms: number, run: number) => {
    clearTimer()
    timerRef.current = setTimeout(() => {
      if (run === runRef.current && aliveRef.current) fn()
    }, ms)
  }, [clearTimer])

  /** 演到第 index 句：先显示打字指示，再出气泡并播这句的音频，播完自动推进 */
  const advance = useCallback((index: number, skipTyping: boolean) => {
    const all = linesRef.current
    if (index >= all.length) {
      setPhase('done')
      setTyping(false)
      return
    }
    const run = runRef.current
    cursorRef.current = index

    const reveal = () => {
      if (run !== runRef.current || !aliveRef.current) return
      setRevealed(index + 1)
      revealedRef.current = index + 1
      setTyping(false)

      const line = all[index]
      const url = line.audioUrl ? getAudioUrl(line.audioUrl) : ''
      const next = () => later(() => advance(index + 1, false), GAP_MS, run)
      const noSound = () => later(() => advance(index + 1, false), SILENT_READ_MS, run)

      if (!url) { noSound(); return }
      const started = playAudioUrl(url, {
        key: 'demo-line-' + index,
        owner: OWNER,
        onDone: next,
        onError: noSound,
      })
      if (!started) noSound()
    }

    if (skipTyping) reveal()
    else {
      setTyping(true)
      later(reveal, TYPING_MS, run)
    }
  }, [later])

  const start = useCallback(() => {
    runRef.current += 1
    setPhase('playing')
    advance(0, false)
  }, [advance])

  const pause = useCallback(() => {
    runRef.current += 1
    clearTimer()
    stopSpeech()
    setTyping(false)
    setPhase('paused')
  }, [clearTimer])

  const resume = useCallback(() => {
    setPhase('playing')
    // 已经出过气泡的那一句不再显示打字指示，只把它的音频从头播一遍
    advance(cursorRef.current, revealedRef.current > cursorRef.current)
  }, [advance])

  const replay = useCallback(() => {
    runRef.current += 1
    clearTimer()
    stopSpeech()
    setRevealed(0)
    revealedRef.current = 0
    cursorRef.current = 0
    setTyping(false)
    setPhase('playing')
    advance(0, false)
  }, [advance, clearTimer])

  // 新气泡出现后滚到底；容器是播放专用滚动区，不复用聊天消息区的自动滚动机制
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [revealed, typing])

  // 卸载即停播、清计时器、撤历史拦截
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      runRef.current += 1
      if (timerRef.current) clearTimeout(timerRef.current)
      stopSpeech()
      if (popHandlerRef.current) window.removeEventListener('popstate', popHandlerRef.current)
    }
  }, [])

  // 回退拦截：进页面压一条哨兵历史；浏览器后退被拦下时再压回并弹确认框
  useEffect(() => {
    const handler = () => {
      window.history.pushState(null, '', window.location.href)
      setExitConfirm(true)
    }
    popHandlerRef.current = handler
    window.history.pushState(null, '', window.location.href)
    window.addEventListener('popstate', handler)
    return () => {
      window.removeEventListener('popstate', handler)
      popHandlerRef.current = null
    }
  }, [])

  const requestExit = useCallback(() => {
    pause()
    setExitConfirm(true)
  }, [pause])

  const confirmExit = useCallback(() => {
    setExitConfirm(false)
    if (popHandlerRef.current) {
      window.removeEventListener('popstate', popHandlerRef.current)
      popHandlerRef.current = null
    }
    // 栈顶始终是「哨兵 + 本页原条目」两条，go(-2) 回到进页前的场景大纲
    window.history.go(-2)
    // 历史 API 在个别浏览器不触发导航时兜底，避免点「退出」却卡在原页
    setTimeout(() => {
      if (aliveRef.current) router.replace('/scene/' + sceneId + '/overview')
    }, 350)
  }, [router, sceneId])

  const cancelExit = useCallback(() => setExitConfirm(false), [])

  const nextLine = lines[revealed]
  const typingLabel = nextLine?.speaker === 'learner' ? '我' : '对方'

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#FAFBFC] to-[#F0F4F8] flex flex-col">
      <div className="max-w-[430px] mx-auto w-full px-4 pt-6 flex-1 min-h-0 flex flex-col">
        <div className="flex items-center mb-4">
          <BackButton onClick={requestExit} />
          <div className="ml-3 min-w-0">
            <Breadcrumb items={[{ label: '场景学习' }, { label: sceneName }]} />
          </div>
        </div>

        <div className="mb-2">
          <h1 className="text-xl font-bold text-gray-900">{subSceneName} · 示范对话</h1>
          <p className="text-xs text-gray-500 mt-1">{goal} · 共 {lines.length} 句</p>
        </div>

        <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto space-y-3 py-3">
          {phase === 'idle' && revealed === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <button
                type="button"
                onClick={start}
                className="w-16 h-16 rounded-full bg-white shadow-md border border-gray-100 flex items-center justify-center text-[#4F7CF0] active:scale-95 transition-transform"
                aria-label="播放这段对话"
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M8 5.5v13a1 1 0 0 0 1.53.85l10-6.5a1 1 0 0 0 0-1.7l-10-6.5A1 1 0 0 0 8 5.5Z" />
                </svg>
              </button>
              <p className="text-sm text-gray-600 font-medium mt-4">播放这段对话</p>
              <p className="text-xs text-gray-400 mt-1">逐句展开，边听边看</p>
            </div>
          )}

          {lines.slice(0, revealed).map((line, i) => (
            <ChatBubble
              key={i}
              role={line.speaker === 'learner' ? 'user' : 'assistant'}
              text={line.en}
              label={line.speaker === 'learner' ? '我' : '对方'}
            >
              {line.cn && <p className="text-xs opacity-70 mt-1 leading-relaxed">{line.cn}</p>}
            </ChatBubble>
          ))}

          {typing && <TypingBubble label={typingLabel} />}

          {phase === 'done' && (
            <div className="pt-4 flex justify-center">
              <button
                type="button"
                onClick={() => router.push('/scene/' + sceneId + '/sub/' + subSceneId + '/learn')}
                className="px-6 py-2.5 rounded-xl text-sm font-semibold text-white shadow-md active:shadow-sm"
                style={{ background: 'linear-gradient(135deg, #4F7CF0, #6366F1)' }}
              >
                听完了，去练这一节
              </button>
            </div>
          )}
        </div>

        {phase !== 'idle' && (
          <div className="shrink-0 py-3 mt-auto border-t border-gray-200 bg-[#F5F6FA]/90 backdrop-blur">
            <div className="flex items-center gap-3">
              <span className="text-xs text-gray-500 tabular-nums w-12">
                {Math.min(revealed, lines.length)}/{lines.length}
              </span>
              {phase === 'playing' ? (
                <button
                  type="button"
                  onClick={pause}
                  className="px-4 py-1.5 rounded-full text-xs font-medium bg-[#EEF2FF] text-[#3563E9]"
                >
                  暂停
                </button>
              ) : phase === 'paused' ? (
                <button
                  type="button"
                  onClick={resume}
                  className="px-4 py-1.5 rounded-full text-xs font-medium bg-[#4F7CF0] text-white"
                >
                  继续
                </button>
              ) : null}
              <button
                type="button"
                onClick={replay}
                className="px-4 py-1.5 rounded-full text-xs font-medium bg-white border border-gray-200 text-gray-600"
              >
                重播
              </button>
            </div>
          </div>
        )}
      </div>

      <AnimatePresence>
        {exitConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={cancelExit}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-[340px] rounded-2xl bg-white p-5 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 className="text-base font-semibold text-gray-900">退出示范对话？</h2>
              <p className="text-sm text-gray-500 mt-2 leading-relaxed">
                {phase === 'done' ? '确定要离开这一节吗？' : '这段对话还没听完，确定要离开吗？'}
              </p>
              <div className="flex gap-2 mt-5">
                <button
                  type="button"
                  onClick={cancelExit}
                  className="flex-1 py-2.5 rounded-xl text-sm font-medium bg-gray-100 text-gray-700"
                >
                  {phase === 'done' ? '取消' : '继续听'}
                </button>
                <button
                  type="button"
                  onClick={confirmExit}
                  className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white"
                  style={{ background: 'linear-gradient(135deg, #4F7CF0, #6366F1)' }}
                >
                  退出
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
