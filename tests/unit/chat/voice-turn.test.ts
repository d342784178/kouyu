/**
 * 语音轮次机制：三条最贵的边界只能在这里验证，浏览器手测算不到。
 *  1) 取用即删——同一 key 第二次取必须拿不到，否则同一段音频会被评估两次（重复计费）。
 *  2) 未采集不请求——没有录音时不能凭空发一次评估请求，也不能因此阻塞对话。
 *  3) 采样率透传——评估接口按 sampleRate 解释 PCM，丢了时长与音高整体失真。
 */
import { describe, it, expect, vi } from 'vitest'
import { assessCapturedOnce, createVoiceTurnBuffer } from '@/lib/chat/useVoiceTurn'

const audio = (sampleRate?: number) => ({
  pcmBlob: new Blob([new Uint8Array([1, 2, 3])]),
  playableUrl: 'blob:fake',
  sampleRate,
})

describe('createVoiceTurnBuffer', () => {
  it('按 key 归档后能取到，且取用即删：第二次取返回 undefined', () => {
    const buffer = createVoiceTurnBuffer()
    buffer.capture(audio(16000), 'hello')
    expect(buffer.take('hello')?.sampleRate).toBe(16000)
    // 这一条就是「同一段音频不会被评估两次」的全部保证
    expect(buffer.take('hello')).toBeUndefined()
    expect(buffer.size()).toBe(0)
  })

  it('先挂 pending、再 bindPending 到消息 id：音频跟着消息走，不按文本串音', () => {
    const buffer = createVoiceTurnBuffer()
    buffer.capture(audio(48000))
    expect(buffer.size()).toBe(1)
    const bound = buffer.bindPending('msg_1')
    expect(bound?.sampleRate).toBe(48000)
    // 绑定后 pending 清空，不会挂到第二条消息上
    expect(buffer.bindPending('msg_2')).toBeNull()
    expect(buffer.take('msg_1')?.sampleRate).toBe(48000)
    expect(buffer.take('msg_2')).toBeUndefined()
  })

  it('没有 pending 时 bindPending 返回 null：文字输入不该被当成有录音', () => {
    const buffer = createVoiceTurnBuffer()
    expect(buffer.bindPending('msg_1')).toBeNull()
    expect(buffer.size()).toBe(0)
  })

  it('clear 清空 pending 与全部归档：卸载后不得留下可取用的旧音频', () => {
    const buffer = createVoiceTurnBuffer()
    buffer.capture(audio(16000), 'a')
    buffer.capture(audio(16000))
    expect(buffer.size()).toBe(2)
    buffer.clear()
    expect(buffer.size()).toBe(0)
    expect(buffer.take('a')).toBeUndefined()
    expect(buffer.bindPending('b')).toBeNull()
  })
})

describe('assessCapturedOnce', () => {
  it('未采集到音频时不发请求，直接返回 null', async () => {
    const buffer = createVoiceTurnBuffer()
    const assess = vi.fn()
    const result = await assessCapturedOnce(buffer, 'missing', { transcript: 'hi', assess })
    expect(result).toBeNull()
    expect(assess).not.toHaveBeenCalled()
  })

  it('评估只发一次：第二次调用同一 key 不再请求', async () => {
    const buffer = createVoiceTurnBuffer()
    buffer.capture(audio(16000), 'hello')
    const assess = vi.fn(async () => ({ pronunciation: {}, recordingUrl: '/r.mp3' }))
    await assessCapturedOnce(buffer, 'hello', { transcript: 'hello', assess })
    await assessCapturedOnce(buffer, 'hello', { transcript: 'hello', assess })
    expect(assess).toHaveBeenCalledTimes(1)
  })

  it('采集采样率原样透传，参考表达与文本一并交给评估接口', async () => {
    const buffer = createVoiceTurnBuffer()
    buffer.capture(audio(44100), 'key')
    const assess = vi.fn(async () => null)
    await assessCapturedOnce(buffer, 'key', { transcript: 'good morning', references: ['Hello'], assess })
    expect(assess).toHaveBeenCalledWith(
      expect.objectContaining({ transcript: 'good morning', references: ['Hello'], sampleRate: 44100 }),
    )
  })

  it('未给参考表达时补空数组：评估接口不该区分「没传」和「空」', async () => {
    const buffer = createVoiceTurnBuffer()
    buffer.capture(audio(), 'key')
    const assess = vi.fn(async () => null)
    await assessCapturedOnce(buffer, 'key', { transcript: 'hi', assess })
    expect(assess).toHaveBeenCalledWith(expect.objectContaining({ references: [] }))
  })

  it('卸载后丢弃结果：页面拿不到可写回的值，避免对已离开的消息 patch', async () => {
    const buffer = createVoiceTurnBuffer()
    buffer.capture(audio(16000), 'key')
    let alive = true
    const assess = vi.fn(async () => {
      alive = false // 模拟请求在途时组件已卸载
      return { pronunciation: {}, recordingUrl: '/r.mp3' }
    })
    const result = await assessCapturedOnce(buffer, 'key', {
      transcript: 'hi',
      assess,
      isAlive: () => alive,
    })
    expect(result).toBeNull()
  })
})

describe('VoiceTurnBuffer.discard / discardPending', () => {
  it('discard 后 take 返回 undefined；不存在的 key 无副作用', () => {
    const buffer = createVoiceTurnBuffer()
    buffer.capture(audio(16000), 'hello')
    buffer.discard('missing')
    expect(buffer.size()).toBe(1)
    buffer.discard('hello')
    expect(buffer.take('hello')).toBeUndefined()
    expect(buffer.size()).toBe(0)
  })

  it('discardPending 丢弃未绑定音频，size 归零', () => {
    const buffer = createVoiceTurnBuffer()
    buffer.capture(audio(16000))
    expect(buffer.size()).toBe(1)
    buffer.discardPending()
    expect(buffer.size()).toBe(0)
    expect(buffer.bindPending('m1')).toBeNull()
  })

  it('同文本两轮：键是消息 id，所以丢一轮不会误删另一轮的在用录音', () => {
    // 这就是 v1.28 把练习页从 'transcript' 改成 'pending' + bindPending 的原因。
    // 按文本归档时两条同文本轮次写同一个键，撤销其中一轮会把另一轮的音频一起删掉，
    // 评估侧只看到 take() 返回 undefined，静默跳过——没有任何报错。
    const buffer = createVoiceTurnBuffer()
    const first = buffer.bindPending.bind(buffer)
    buffer.capture(audio(16000))
    expect(first('msg_1')?.sampleRate).toBe(16000)
    buffer.capture(audio(48000))
    expect(first('msg_2')?.sampleRate).toBe(48000)
    expect(buffer.size()).toBe(2)

    buffer.discard('msg_1')
    expect(buffer.take('msg_2')?.sampleRate).toBe(48000)
  })

  it('AI 语义：按 userMessageId 丢弃；pending 未 bind 时先 discardPending', () => {
    const buffer = createVoiceTurnBuffer()
    buffer.capture(audio(16000))
    buffer.discardPending()
    buffer.capture(audio(16000), 'msg_1')
    buffer.discard('msg_1')
    expect(buffer.take('msg_1')).toBeUndefined()
  })
})
