import { describe, expect, it } from 'vitest'
import { HttpTurnRunner } from './turn-runner'
import type { TurnEvent } from '../ports'

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

async function collect(iterable: AsyncIterable<TurnEvent>): Promise<TurnEvent[]> {
  const out: TurnEvent[] = []
  for await (const event of iterable) out.push(event)
  return out
}

describe('HttpTurnRunner', () => {
  it('解析 delta / done，isEnd 取自服务端字段', async () => {
    const runner = new HttpTurnRunner({
      request: { difficultyLevel: 'medium', round: 3, maxRounds: 7 },
      fetchImpl: async () => sseResponse([
        'event: delta\ndata: 你\n\n',
        'event: delta\ndata: 好\n\n',
        'event: done\ndata: {"message":"你好","isEnd":true,"round":4}\n\n',
      ]),
    })

    const events = await collect(runner.run({ text: 'hi', history: [] }, new AbortController().signal))
    expect(events).toEqual([
      { type: 'delta', text: '你' },
      { type: 'delta', text: '好' },
      { type: 'done', isEnd: true },
    ])
  })

  it('请求体沿用现有 continue 协议字段', async () => {
    let body: any = null
    const runner = new HttpTurnRunner({
      request: {
        sceneId: 's1',
        scene: '餐厅',
        aiRole: '服务员',
        userRole: '顾客',
        dialogueGoal: '点餐',
        difficultyLevel: 'easy',
        round: () => 2,
        maxRounds: 7,
      },
      fetchImpl: async (_input, init) => {
        body = JSON.parse(String(init?.body))
        return sseResponse(['event: done\ndata: {"isEnd":false}\n\n'])
      },
    })

    await collect(runner.run({
      text: 'hello',
      history: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hello' },
      ],
    }, new AbortController().signal))

    expect(body).toMatchObject({
      sceneId: 's1',
      scene: '餐厅',
      difficultyLevel: 'easy',
      round: 2,
      maxRounds: 7,
      conversation: [{ role: 'user', content: 'hello' }],
    })
  })

  it('读取过程中中止：停止产出并取消响应流', async () => {
    let cancelled = false
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: delta\ndata: a\n\n'))
      },
      cancel() {
        cancelled = true
      },
    })
    const runner = new HttpTurnRunner({
      request: { difficultyLevel: 'medium' },
      fetchImpl: async () => new Response(stream, { status: 200 }),
    })

    const controller = new AbortController()
    const iterator = runner.run({ text: 'hi', history: [] }, controller.signal)[Symbol.asyncIterator]()
    const first = await iterator.next()
    expect(first.value).toEqual({ type: 'delta', text: 'a' })

    controller.abort()
    const second = await iterator.next()
    expect(second.done).toBe(true)
    expect(cancelled).toBe(true)
  })

  it('signal 已中止时不发起请求', async () => {
    let called = false
    const runner = new HttpTurnRunner({
      request: { difficultyLevel: 'medium' },
      fetchImpl: async () => {
        called = true
        return sseResponse([])
      },
    })
    const controller = new AbortController()
    controller.abort()
    const events = await collect(runner.run({ text: 'hi', history: [] }, controller.signal))
    expect(events).toEqual([])
    expect(called).toBe(false)
  })
})
