import { describe, expect, it } from 'vitest'
import { createNarration } from './streaming-narration'

/**
 * 合成是并发的（maxConcurrent=3），完成顺序 ≠ 句子顺序。
 * 这些用例守住两件事：播放按句序、synthesize 能拿到句子序号。
 */
function makeHarness(delays: number[] = []) {
  const synthArgs: Array<{ sentence: string; seq: number }> = []
  const played: string[] = []
  let i = 0
  const narration = createNarration({
    synthesize: async (sentence, seq) => {
      synthArgs.push({ sentence, seq })
      const delay = delays[i++] ?? 0
      if (delay === 0) return 'url:' + sentence
      await new Promise((r) => setTimeout(r, delay))
      return 'url:' + sentence
    },
    play: (url, onDone) => {
      played.push(url)
      // 立即播完，让队列继续推进，测试不必模拟真实时长。
      queueMicrotask(onDone)
      return true
    },
    clear: () => {},
  })
  return { narration, synthArgs, played }
}

describe('createNarration 分段与顺序', () => {
  it('synthesize 收到与句子一致的序号（从 0 起）', async () => {
    const { narration, synthArgs } = makeHarness()
    narration.push('One. Two. Three.')
    await narration.finish()
    expect(synthArgs.map((a) => a.seq)).toEqual([0, 1, 2])
  })

  it('后一句先合成完，播放仍按句序（乱序完成不改变语序）', async () => {
    // 第一句慢，第二句快：完成顺序是 2→1，播放必须仍是 1→2。
    const { narration, played } = makeHarness([40, 0, 0])
    narration.push('First sentence. Second sentence.')
    await narration.finish()
    expect(played).toEqual(['url:First sentence.', 'url:Second sentence.'])
  })
})
