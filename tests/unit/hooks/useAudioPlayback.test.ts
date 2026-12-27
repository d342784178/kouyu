/**
 * src/hooks/useAudioPlayback.ts + speech-player 阶段发布的单元测试
 * 覆盖：来源身份键（含音色/难度）、来源判别、loading→null 快照、失败回调与停止。
 * 环境 node：mock 全局 Audio。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { audioSourceKey, sceneAudioSource } from '@/hooks/useAudioPlayback'
import {
  getPlaybackSnapshot,
  playAudioUrl,
  stopSpeech,
  resetSpeechPlayerForTest,
} from '@/lib/scene-learning/speech-player'

class MockAudio {
  src: string
  playbackRate = 1
  loop = false
  paused = false
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  error: { code?: number } | null = null
  play = vi.fn(() => { this.paused = false; return Promise.resolve() })
  pause = vi.fn(() => { this.paused = true })
  constructor(src: string) {
    this.src = src
  }
}

describe('audioSourceKey：身份必须覆盖全部影响声音的输入', () => {
  it('录音地址原样进键；空白地址不是来源', () => {
    expect(audioSourceKey({ kind: 'url', url: 'COS:/qa/questions/a.mp3' })).toBe('url:COS:/qa/questions/a.mp3')
    expect(audioSourceKey({ kind: 'url', url: '   ' })).toBeNull()
    expect(audioSourceKey(null)).toBeNull()
  })

  it('同一文本不同音色 / 难度是不同来源', () => {
    const base = audioSourceKey({ kind: 'tts', text: 'party' })
    const otherVoice = audioSourceKey({ kind: 'tts', text: 'party', profile: { voice: 'en-GB-SoniaNeural' } })
    const otherLevel = audioSourceKey({ kind: 'tts', text: 'party', profile: { difficultyLevel: 'hard' } })
    expect(base).toBeTruthy()
    expect(otherVoice).not.toBe(base)
    expect(otherLevel).not.toBe(base)
  })

  it('文本首尾空白不影响身份；纯空白不是来源', () => {
    expect(audioSourceKey({ kind: 'tts', text: ' party ' })).toBe(audioSourceKey({ kind: 'tts', text: 'party' }))
    expect(audioSourceKey({ kind: 'tts', text: '   ' })).toBeNull()
  })
})

describe('sceneAudioSource：有录音只播录音', () => {
  it('有 audioUrl → url 来源（不再预设计 TTS 兜底）', () => {
    expect(sceneAudioSource('COS:/qa/questions/a.mp3', 'hello')).toEqual({ kind: 'url', url: 'COS:/qa/questions/a.mp3' })
  })

  it('没有 audioUrl → 合成文本', () => {
    expect(sceneAudioSource(null, 'hello')).toEqual({ kind: 'tts', text: 'hello' })
  })
})

describe('播放阶段快照', () => {
  beforeEach(() => {
    resetSpeechPlayerForTest()
    vi.stubGlobal('Audio', MockAudio)
  })
  afterEach(() => {
    stopSpeech()
    resetSpeechPlayerForTest()
    vi.unstubAllGlobals()
  })

  it('开始播放先发布 loading，停止发布 null', () => {
    const started = playAudioUrl('COS:/qa/questions/a.mp3', { key: 'k1', owner: 'o1' })
    expect(started).toBe(true)
    expect(getPlaybackSnapshot()).toMatchObject({ key: 'k1', owner: 'o1', phase: 'loading' })

    stopSpeech()
    expect(getPlaybackSnapshot()).toBeNull()
  })

  it('失败上报原因并把快照清空（按钮据此进入 error）', () => {
    const onError = vi.fn()
    playAudioUrl('COS:/qa/questions/a.mp3', { key: 'k1', owner: 'o1', onError })
    const el = getPlaybackSnapshot()?.element as unknown as MockAudio
    el.error = { code: 4 }
    el.onerror?.()
    expect(onError).toHaveBeenCalledWith('unsupported')
    expect(getPlaybackSnapshot()).toBeNull()
  })
})
