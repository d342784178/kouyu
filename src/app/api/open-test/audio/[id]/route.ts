import { withAuth } from '@/lib/auth/api-guard'
import { NextResponse } from 'next/server'
import { join } from 'path'
import { readFileSync } from 'fs'
import { tmpdir } from 'os'
import { parseByteRange } from '@/lib/audio-range'

/** 只接受 speech_<ts>_<seq>.mp3 的 id 形态，挡住路径穿越与任意文件读取。 */
const AUDIO_ID = /^[0-9]+_[0-9]+$/

export const runtime = 'nodejs'

/**
 * 对话音频下载。

 * 三个响应头都是为了「播放不等下载」：
 *  - Accept-Ranges + 206：浏览器可分段读，seek 与首字节更快；
 *  - Cache-Control private+immutable：同一 URL 只传一次，重听/切页命中内存缓存；
 *    ID 含时间戳但可枚举，因此用 private 交给浏览器缓存，不进共享缓存；
 *  - Content-Disposition inline：让 <audio> 直接消费，而不是按附件处理。
 *
 * 注意：文件落在容器本地 /tmp，多实例部署下换实例会 404。那是持久化问题，
 * 不是本路由的缓存问题——Cache-Control 只解决「同一实例的重复下载」。
 */
export const GET = withAuth<{ params: { id: string } }>(async (request, _user, { params }) => {
  const { id } = params
  if (!AUDIO_ID.test(id)) {
    return NextResponse.json(
      { error: '音频文件不存在' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  let audioBuffer: Buffer
  try {
    audioBuffer = readFileSync(join(tmpdir(), `speech_${id}.mp3`))
  } catch {
    // ENOENT / 无权限统一按 404 处理：调用方只知道「这段不在」。
    return NextResponse.json(
      { error: '音频文件不存在' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const total = audioBuffer.length
  const headers: Record<string, string> = {
    'Content-Type': 'audio/mpeg',
    'Accept-Ranges': 'bytes',
    'Content-Disposition': `inline; filename="speech_${id}.mp3"`,
    'Cache-Control': 'private, max-age=86400, immutable',
  }

  const range = parseByteRange(request.headers.get('range'), total)
  if (range === 'unsatisfiable') {
    // 416 不缓存：内容本身没变，只是这个区间非法。
    return new NextResponse(null, {
      status: 416,
      headers: { ...headers, 'Cache-Control': 'no-store', 'Content-Range': `bytes */${total}` },
    })
  }

  if (range) {
    const chunk = audioBuffer.subarray(range.start, range.end + 1)
    // Buffer 的 ArrayBufferLike 不被 BodyInit 接受，转成纯 Uint8Array 视图。
    return new NextResponse(new Uint8Array(chunk), {
      status: 206,
      headers: {
        ...headers,
        'Content-Range': `bytes ${range.start}-${range.end}/${total}`,
        'Content-Length': String(chunk.length),
      },
    })
  }

  return new NextResponse(new Uint8Array(audioBuffer), {
    status: 200,
    headers: { ...headers, 'Content-Length': String(total) },
  })
})
