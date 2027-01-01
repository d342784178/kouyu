'use client'
import { useTranslations } from 'next-intl'
import { localizeRuntimeMessage } from '@/i18n/runtime-messages'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { getAudioUrl } from '@/lib/audioUrl'
import {
  ensureSpeechUrl,
  getPlaybackSnapshot,
  playAudioUrl,
  setPlaybackLoop,
  stopSpeech,
  subscribePlayback,
  type PlaybackSnapshot,
} from '@/lib/scene-learning/speech-player'
import { normalizeSpeechProfile, type SpeechProfile } from '@/lib/scene-learning/tts-client'

/**
 * 音频来源，只有两种。
 *
 * 第一性原理：界面上「放一段声音」永远是这两件事之一——播一段已经有地址的
 * 录音，或者把一段文字交给服务器合成再播。过去每个页面各自判断「有录音吗、
 * 录音坏了要不要兜底、什么时候停别人的」，于是同一套判断被复写了三遍，还各自
 * 有各自的 bug（录音 404 被渲染成「音频准备中」、停了再点没反应）。
 * 把来源收敛成判别联合，播放层只需要一个入口，判断只存在于这里。
 */
export type AudioSource =
  | { kind: 'url'; url: string | null | undefined; loop?: boolean }
  | { kind: 'tts'; text: string; profile?: SpeechProfile }

/** 一个音频按钮可能的四种界面事实。 */
export type AudioButtonState = 'idle' | 'loading' | 'playing' | 'error'

export interface AudioPlayback {
  /** 某一来源此刻的状态；按钮据此决定画什么。 */
  stateOf: (source: AudioSource) => AudioButtonState
  /** 播放 / 停止切换：同一来源再点一次即停，点别的来源会顶掉当前播放。 */
  toggle: (source: AudioSource) => void
  /** 停止一切播放（含正在合成中的请求）。 */
  stop: () => void
  /** 设置当前音频是否循环。 */
  setLoop: (loop: boolean) => void
  /** 最近一次失败的可读提示；成功开始播放后自动清除。 */
  error: string | null
  /** 当前正在加载或播放的元素（进度条、波形动画用）。 */
  activeElement: HTMLAudioElement | null
}

/**
 * 来源身份的稳定键。
 *
 * 身份必须包含「会改变声音内容的全部输入」：URL 不同是两段录音；文本或音色/难度
 * 不同是两段合成音频。只按文本判断，切到另一个音色仍会命中旧 key，按钮高亮就错位。
 */
export function audioSourceKey(source: AudioSource | null | undefined): string | null {
  if (!source) return null
  if (source.kind === 'url') {
    const raw = typeof source.url === 'string' ? source.url.trim() : ''
    return raw ? 'url:' + raw : null
  }
  const text = source.text.trim()
  if (!text) return null
  const profile = normalizeSpeechProfile(source.profile)
  return 'tts:' + profile.voice + '\u0000' + profile.difficultyLevel + '\u0000' + text
}

/** 场景页的常见写法：有录音就播录音，没有才合成。 */
export function sceneAudioSource(audioUrl: string | null | undefined, text: string): AudioSource {
  return audioUrl ? { kind: 'url', url: audioUrl } : { kind: 'tts', text }
}

const getServerSnapshot = () => null

const MESSAGES = {
  url: '这段音频播放失败，请检查网络后重试',
  unsupported: '这段录音暂不可用',
  tts: '发音暂时不可用，请稍后再试',
} as const

/**
 * 全局唯一的音频播放逻辑层。
 *
 * 「全局唯一」不是修饰词：浏览器里同时只该有一段声音。冲突检测必须落在
 * 播放层的单例上（模块级 activeAudio），而不是每个组件各存一个 playingId——
 * 后者只能保证自己内部互斥，跨组件必然叠音。
 */
export function useAudioPlayback(): AudioPlayback {
  const snapshot = useSyncExternalStore(subscribePlayback, getPlaybackSnapshot, getServerSnapshot)
  const [pendingKey, setPendingKey] = useState<string | null>(null)
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 代数号：每次开始/停止自增，拦住迟到的合成结果（合成可能耗时数秒）。 */
  const genRef = useRef(0)
  const pendingRef = useRef<string | null>(null)

  const clearPending = useCallback(() => {
    pendingRef.current = null
    setPendingKey(null)
  }, [])

  /**
   * 别人开始播放时，本地「合成中」必须让位。
   *
   * 否则 A 句子合成还在路上、用户已经点了 B，A 的 Promise 回来会把 B 顶掉，
   * 听起来就是「点了 B 却念 A」。
   */
  useEffect(() => {
    const key = pendingRef.current
    if (!key || !snapshot || snapshot.key === key) return
    genRef.current += 1
    clearPending()
  }, [snapshot, clearPending])

  const fail = useCallback((key: string, message: string) => {
    clearPending()
    setErrorKey(key)
    setError(localizeRuntimeMessage(message))
  }, [clearPending])

  const stop = useCallback(() => {
    genRef.current += 1
    clearPending()
    stopSpeech()
  }, [clearPending])

  const toggle = useCallback((source: AudioSource) => {
    const key = audioSourceKey(source)
    if (!key) return
    const current = getPlaybackSnapshot()
    // 同一个来源：正在响、正在加载，或上次失败后重试——前两者是「停」，最后是「再来一次」。
    if ((current && current.key === key) || pendingRef.current === key) {
      stop()
      return
    }
    genRef.current += 1
    const gen = genRef.current
    pendingRef.current = key
    setPendingKey(key)
    setError(null)
    setErrorKey(null)

    const onDone = () => { if (genRef.current === gen) clearPending() }
    const onError = (reason: string) => {
      if (genRef.current !== gen) return
      fail(key, source.kind === 'url' && reason === 'unsupported' ? MESSAGES.unsupported : source.kind === 'url' ? MESSAGES.url : MESSAGES.tts)
    }

    if (source.kind === 'url') {
      const raw = typeof source.url === 'string' ? source.url.trim() : ''
      const url = raw ? getAudioUrl(raw) : ''
      if (!url) { fail(key, MESSAGES.url); return }
      const started = playAudioUrl(url, { key, owner: key, loop: source.loop, onDone, onError })
      // 开始后失败会走 onError，这里只处理「连播放器都没建起来」。
      if (!started && getPlaybackSnapshot()?.key !== key) fail(key, MESSAGES.url)
      return
    }

    void (async () => {
      const url = await ensureSpeechUrl(source.text, source.profile)
      if (genRef.current !== gen) return
      if (!url) { fail(key, MESSAGES.tts); return }
      const started = playAudioUrl(url, { key, owner: key, onDone, onError })
      if (!started && getPlaybackSnapshot()?.key !== key) fail(key, MESSAGES.tts)
    })()
  }, [stop, fail, clearPending])

  const stateOf = useCallback((source: AudioSource): AudioButtonState => {
    const key = audioSourceKey(source)
    if (!key) return 'idle'
    if (errorKey === key) return 'error'
    if (snapshot && snapshot.key === key) return snapshot.phase
    if (pendingKey === key) return 'loading'
    return 'idle'
  }, [snapshot, pendingKey, errorKey])

  return useMemo<AudioPlayback>(() => ({
    stateOf,
    toggle,
    stop,
    setLoop: setPlaybackLoop,
    error,
    activeElement: snapshot?.element ?? null,
  }), [stateOf, toggle, stop, error, snapshot])
}

export interface AudioProgress {
  currentTime: number
  duration: number
  /** 0–100，未知时长为 0。 */
  progress: number
}

/**
 * 订阅「当前音频」的播放进度。
 *
 * 与 useAudioPlayback 分开是刻意的：进度每 ~250ms 变一次，若塞进播放状态里，
 * 所有挂着的音频按钮都会跟着重渲染。需要进度的只有详情页的进度条与循环开关。
 */
export function useAudioProgress(): AudioProgress {
  const snapshot = useSyncExternalStore(subscribePlayback, getPlaybackSnapshot, getServerSnapshot)
  const element = snapshot?.element ?? null
  const [state, setState] = useState({ currentTime: 0, duration: 0 })

  useEffect(() => {
    if (!element) {
      setState({ currentTime: 0, duration: 0 })
      return
    }
    const read = () => setState({
      currentTime: element.currentTime || 0,
      duration: Number.isFinite(element.duration) ? element.duration : 0,
    })
    read()
    if (typeof element.addEventListener !== 'function') return
    element.addEventListener('timeupdate', read)
    element.addEventListener('loadedmetadata', read)
    element.addEventListener('ended', read)
    return () => {
      element.removeEventListener('timeupdate', read)
      element.removeEventListener('loadedmetadata', read)
      element.removeEventListener('ended', read)
    }
  }, [element])

  return {
    ...state,
    progress: state.duration > 0 ? (state.currentTime / state.duration) * 100 : 0,
  }
}

export type { PlaybackSnapshot }
