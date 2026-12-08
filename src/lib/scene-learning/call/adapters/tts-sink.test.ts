import { describe, expect, it } from 'vitest'
import { SpeechTtsSink, splitFirstClause, type TtsSinkDeps } from './tts-sink'
import type { TtsEndReason } from '../ports'

async function flush(times = 24): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve()
}

function setup(synthesize?: TtsSinkDeps['synthesize']) {
  const synthesized: string[] = []
  const played: Array<{ url: string; key: string; onDone: () => void; rate: number }> = []
  let cleared = 0
  let seq = 0

  const deps: TtsSinkDeps = {
    synthesize: synthesize ?? (async (text) => {
      synthesized.push(text)
      seq += 1
      return 'url://' + seq
    }),
    play: (url, onDone, key, rate) => {
      played.push({ url, key, onDone, rate })
      return true
    },
    clear: () => { cleared += 1 },
  }

  const sink = new SpeechTtsSink({ difficultyLevel: 'medium', deps })
  const handle = sink.open({ voice: 'en-US-AriaNeural' })
  const starts: number[] = []
  const ends: Array<{ reason: TtsEndReason; error?: Error }> = []
  handle.onStart(() => starts.push(1))
  handle.onEnd((reason, error) => ends.push({ reason, error }))

  return {
    handle, starts, ends, synthesized, played,
    cleared: () => cleared,
  }
}

describe('splitFirstClause', () => {
  it('在逗号处截断且不超过 12 字', () => {
    const split = splitFirstClause('Hello there, how are you today?')
    expect(split?.head).toBe('Hello there,')
    expect(Array.from(split!.head).length).toBeLessThanOrEqual(12)
  })

  it('中文顿号同样生效', () => {
    const split = splitFirstClause('你好、请问今天天气怎么样呢？')
    expect(split?.head).toBe('你好、')
  })

  it('整句已足够短时不切', () => {
    expect(splitFirstClause('Hi there.')).toBeNull()
  })
})

describe('SpeechTtsSink', () => {
  it('首句在逗号处提前开口，长度不超过 12 字', async () => {
    const t = setup()
    t.handle.push('Hello there, how are you today?')
    await flush()

    expect(t.synthesized[0]).toBe('Hello there,')
    expect(Array.from(t.synthesized[0]).length).toBeLessThanOrEqual(12)
  })

  it('abort 清空未开播队列，并且只收口一次', async () => {
    const t = setup()
    t.handle.push('First. Second. Third.')
    await flush()
    expect(t.played).toHaveLength(1)
    expect(t.starts).toHaveLength(1)

    t.handle.abort()
    expect(t.cleared()).toBeGreaterThanOrEqual(1)
    expect(t.ends).toEqual([{ reason: 'aborted', error: undefined }])

    // 当前播放项的 onDone 迟到：队列代数已变，不能推进到第二句。
    t.played[0].onDone()
    await flush()
    expect(t.played).toHaveLength(1)
    expect(t.ends).toHaveLength(1)
  })

  it('abort 之后不再触发 onStart', async () => {
    const t = setup(async (text) => {
      await Promise.resolve()
      return 'url://' + text
    })
    t.handle.push('One.')
    t.handle.abort()
    await flush()
    expect(t.starts).toHaveLength(0)
    expect(t.played).toHaveLength(0)
  })

  it('全部播完后 onEnd(ended) 恰好一次', async () => {
    const t = setup()
    t.handle.push('Only one. Second one.')
    t.handle.end()
    await flush()
    // 第二句已入队但还没开播：队列唯一真源保证不会并发播放。
    expect(t.played).toHaveLength(1)

    t.played[0].onDone()
    await flush()
    expect(t.ends).toHaveLength(0)
    expect(t.played).toHaveLength(2)
    t.played[1].onDone()
    await flush()
    expect(t.ends).toEqual([{ reason: 'ended', error: undefined }])
  })

  it('重复台词使用不同的播放 key，避免被 toggle 成暂停', async () => {
    // 同一句重复出现时合成 URL 相同，key 必须不同，否则会被 speech-player toggle 成暂停。
    const t = setup(async (text) => 'url://same-' + text.trim())
    t.handle.push('Same. Same.')
    t.handle.end()
    await flush()

    expect(t.played).toHaveLength(1)
    t.played[0].onDone()
    await flush()
    expect(t.played).toHaveLength(2)
    expect(t.played[0].url).toBe(t.played[1].url)
    expect(t.played[0].key).not.toBe(t.played[1].key)
  })

  it('合成失败映射为 failed', async () => {
    const t = setup(async () => null)
    t.handle.push('Boom.')
    t.handle.end()
    await flush()
    expect(t.ends).toHaveLength(1)
    expect(t.ends[0].reason).toBe('failed')
    expect(t.ends[0].error).toBeInstanceOf(Error)
  })
})
