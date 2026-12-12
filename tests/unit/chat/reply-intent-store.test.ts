/**
 * store 的时序约束必须钉在纯逻辑层（仓库无 hook 渲染先例）：
 * fail-closed（forget 后晚到不写回）、失败不写缓存、在途去重、接管 delete 作废标记。
 */
import { describe, it, expect } from 'vitest'
import { createReplyIntentStore, decideReplyIntent } from '@/lib/chat/useReplyIntent'
import type { RawReplyIntent, ReplyIntentRequest } from '@/lib/chat/reply-intent'

const REQUEST: ReplyIntentRequest = { aiText: 'Would you like a room?', history: [] }

function raw(tag = '是非问句'): RawReplyIntent {
  return {
    aiTranslation: '您要订房吗？',
    summary: { tag, line: '他在等你确认。' },
    angles: [
      {
        key: 'direct',
        title: '直接回答',
        hint: '正面答',
        examples: [{ text: 'Yes, please.', translation: '好的，麻烦了。' }],
      },
      {
        key: 'confirm',
        title: '确认澄清',
        hint: '先确认',
        examples: [{ text: 'Do you mean tonight?', translation: '你是指今晚吗？' }],
      },
    ],
  }
}

describe('decideReplyIntent 幂等三分支', () => {
  it('无结论无在途 → fetch', () => {
    expect(decideReplyIntent({})).toBe('fetch')
  })
  it('已有结论 → reuse（不重复请求）', () => {
    const cached = { id: 'm1', ...raw() }
    expect(decideReplyIntent({ cached })).toBe('reuse')
  })
  it('在途 → wait（连点不发第二次）', () => {
    expect(decideReplyIntent({ inflight: true })).toBe('wait')
  })
  it('cached 优先于 inflight（结论在手就不用等）', () => {
    const cached = { id: 'm1', ...raw() }
    expect(decideReplyIntent({ cached, inflight: true })).toBe('reuse')
  })
})

describe('fail-closed：forget 后晚到的响应不写回（M3）', () => {
  it('resolve 前 forget → 返回 null、缓存不落、失败态也不落', async () => {
    let release!: (value: RawReplyIntent) => void
    const store = createReplyIntentStore({
      request: () => new Promise((resolve) => { release = resolve }),
    })
    const pending = store.analyze('m1', REQUEST)
    expect(store.isLoading('m1')).toBe(true)
    store.forget(['m1'])
    release(raw())
    expect(await pending).toBeNull()
    expect(store.get('m1')).toBeNull()
    expect(store.isFailed('m1')).toBe(false)
    expect(store.isLoading('m1')).toBe(false)
  })

  it('forget 后再次 analyze：接管标记被清，新请求正常写回', async () => {
    let calls = 0
    const store = createReplyIntentStore({
      request: async () => { calls++; return raw() },
    })
    store.forget(['m1'])
    const intent = await store.analyze('m1', REQUEST)
    expect(intent?.id).toBe('m1')
    // 原文由 store 从请求体回填：页面不再单独传一份，否则译文可能与原句错配。
    expect(intent?.sourceText).toBe(REQUEST.aiText)
    expect(store.get('m1')).not.toBeNull()
    expect(calls).toBe(1)
  })
})

describe('失败态：不写缓存、可重试', () => {
  it('请求抛错 → null + isFailed，缓存不落', async () => {
    const store = createReplyIntentStore({ request: async () => { throw new Error('boom') } })
    expect(await store.analyze('m1', REQUEST)).toBeNull()
    expect(store.isFailed('m1')).toBe(true)
    expect(store.get('m1')).toBeNull()
    expect(store.isLoading('m1')).toBe(false)
  })

  it('失败后重试成功 → 结论落缓存、失败态清除、真的又请求了一次', async () => {
    let calls = 0
    const store = createReplyIntentStore({
      request: async () => {
        calls++
        if (calls === 1) throw new Error('boom')
        return raw()
      },
    })
    expect(await store.analyze('m1', REQUEST)).toBeNull()
    expect(store.isFailed('m1')).toBe(true)
    const retried = await store.analyze('m1', REQUEST)
    expect(retried?.id).toBe('m1')
    expect(store.isFailed('m1')).toBe(false)
    expect(calls).toBe(2)
  })
})

describe('在途去重与缓存复用', () => {
  it('连点两次只发一次请求，两个调用拿到同一结论', async () => {
    let calls = 0
    let release!: (value: RawReplyIntent) => void
    const store = createReplyIntentStore({
      request: () => { calls++; return new Promise((resolve) => { release = resolve }) },
    })
    const first = store.analyze('m1', REQUEST)
    const second = store.analyze('m1', REQUEST)
    expect(calls).toBe(1)
    release(raw())
    const [a, b] = await Promise.all([first, second])
    expect(a).not.toBeNull()
    expect(b).toBe(a)
    expect(calls).toBe(1)
  })

  it('已有结论后再 analyze → 直接复用，不再请求', async () => {
    let calls = 0
    const store = createReplyIntentStore({ request: async () => { calls++; return raw() } })
    await store.analyze('m1', REQUEST)
    const again = await store.analyze('m1', REQUEST)
    expect(again?.summary.tag).toBe('是非问句')
    expect(calls).toBe(1)
  })
})

describe('forget 与订阅', () => {
  it('forget 同时摘掉在途条目：撤销后 isLoading 立刻为 false，再点发的是新请求', async () => {
    let calls = 0
    // 每次请求各留一个 resolve：只有一个变量时第二次会覆盖第一次，首个 promise 永远悬着。
    const releases: ((value: RawReplyIntent) => void)[] = []
    const store = createReplyIntentStore({
      request: () => { calls++; return new Promise((resolve) => { releases.push(resolve) }) },
    })
    const pending = store.analyze('m1', REQUEST)
    expect(store.isLoading('m1')).toBe(true)
    store.forget(['m1'])
    // 不摘 inflight 的后果：这里仍是 true，且下一次 analyze 会走 'wait' 分支，
    // 拿到那个注定返回 null 的旧 promise——界面表现为「点了没反应」。
    expect(store.isLoading('m1')).toBe(false)
    const again = store.analyze('m1', REQUEST)
    expect(calls).toBe(2)
    releases[0](raw('旧'))
    releases[1](raw('新'))
    expect(await pending).toBeNull()          // 旧的作废响应不写回
    expect((await again)?.summary.tag).toBe('新') // 新的照常落缓存
    expect(store.get('m1')?.summary.tag).toBe('新')
  })

  it('forget 删除结论与失败态', async () => {
    const store = createReplyIntentStore({ request: async () => { throw new Error('x') } })
    await store.analyze('m1', REQUEST)
    expect(store.isFailed('m1')).toBe(true)
    store.forget(['m1'])
    expect(store.isFailed('m1')).toBe(false)
    expect(store.get('m1')).toBeNull()
  })

  it('状态变化递增版本号并通知订阅者；退订后不再通知', async () => {
    const store = createReplyIntentStore({ request: async () => raw() })
    let ticks = 0
    const unsubscribe = store.subscribe(() => { ticks++ })
    const before = store.snapshot()
    await store.analyze('m1', REQUEST)
    expect(store.snapshot()).toBeGreaterThan(before)
    expect(ticks).toBeGreaterThanOrEqual(2)
    unsubscribe()
    const afterUnsub = store.snapshot()
    const ticksAtUnsub = ticks
    store.forget(['m1'])
    // 版本号照旧递增（通知与快照是两件事），但**已退订的监听器不能再被回调**。
    // 只断言「版本号涨了」是恒真的：forget 里 notify() 失效也满足，等于没测。
    // 这条断言守的是监听器泄漏——useReplyIntent 卸载后 store 仍持有闭包，
    // 长会话里会累积无主重渲染。
    expect(store.snapshot()).toBeGreaterThan(afterUnsub)
    expect(ticks).toBe(ticksAtUnsub)
  })
})
