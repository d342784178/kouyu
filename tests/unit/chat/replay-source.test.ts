/**
 * 重听来源选择：决定"会不会重复计费"的唯一开关。
 * audioUrls 非空 → sequence（按序播现成录音，不合成）
 * audioUrl 单段   → sequence（开场白是已生成音频，同样不该重新合成）
 * 只有文本        → text（兜底现合成）
 */
import { describe, it, expect } from 'vitest'
import { resolveReplayState, selectReplaySource } from '@/lib/chat/useMessageReplay'

describe('resolveReplayState', () => {
  it('playing 优先于 loading：同一条不可能既在播又在合成，但播放态必须先赢', () => {
    expect(resolveReplayState('m1', 'm1', 'm1')).toBe('playing')
  })

  it('playing 与 loading 各指一条时互不串台', () => {
    expect(resolveReplayState('m1', 'm1', 'm2')).toBe('playing')
    expect(resolveReplayState('m2', 'm1', 'm2')).toBe('loading')
  })

  it('undefined 入参按未命中处理', () => {
    expect(resolveReplayState('m1', undefined, undefined)).toBe('idle')
  })

  it('只有当前 id 命中才亮，其它消息一律 idle', () => {
    expect(resolveReplayState('m1', null, 'm1')).toBe('loading')
    expect(resolveReplayState('m1', 'm2', 'm2')).toBe('idle')
    expect(resolveReplayState('m1', null, null)).toBe('idle')
  })
})

describe('selectReplaySource', () => {
  it('audioUrls 非空时按序播现成分段，不触发合成', () => {
    const source = selectReplaySource({
      text: 'Hello there. How can I help?',
      audioUrls: ['/a1.mp3', '/a2.mp3'],
    })
    expect(source).toEqual({ kind: 'sequence', urls: ['/a1.mp3', '/a2.mp3'] })
  })

  it('只有单段 audioUrl 时也走 sequence：已付款的合成结果不该再合成一次', () => {
    const source = selectReplaySource({ text: 'Welcome.', audioUrl: '/open.mp3' })
    expect(source).toEqual({ kind: 'sequence', urls: ['/open.mp3'] })
  })

  it('audioUrls 优先于 audioUrl', () => {
    const source = selectReplaySource({
      text: 'x',
      audioUrl: '/single.mp3',
      audioUrls: ['/s1.mp3', '/s2.mp3'],
    })
    expect(source.kind).toBe('sequence')
    expect((source as { urls: string[] }).urls).toEqual(['/s1.mp3', '/s2.mp3'])
  })

  it('没有任何音频时退回文本现合成', () => {
    const source = selectReplaySource({ text: 'Old message without audio.' })
    expect(source).toEqual({ kind: 'text', text: 'Old message without audio.' })
  })

  it('空字符串分段被过滤：无效地址不能占掉"有现成音频"的判断', () => {
    const source = selectReplaySource({ text: 'hi', audioUrls: ['', ''] })
    expect(source).toEqual({ kind: 'text', text: 'hi' })
  })
})
