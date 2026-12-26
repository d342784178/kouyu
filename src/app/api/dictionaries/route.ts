import { NextRequest, NextResponse } from 'next/server'
import { listDictionaryEntries, listDictionaryEntriesByType } from '@/lib/db/dictionary'
import { isDictionaryType } from '@/lib/dictionary/types'

/**
 * GET /api/dictionaries?type=scene-category
 *
 * 回应形状严格等于 ApiResponse：成功只有 data，失败只有 error + code（docs/03-api）。
 * 不做 { data, grouped }：分组是客户端一行 reduce 的事，接口多一个形状就多一套消费约束。
 *
 * ?type 省略时返回全部条目；给了就必须是白名单里的类型，否则 400——
 * 静默返回空数组会让前端把"拼错了参数"当成"字典是空的"。
 */
export async function GET(request: NextRequest) {
  const type = request.nextUrl.searchParams.get('type')
  /** 告警条「重试」显式带 fresh=1：绕开 CDN 旧条目，真实回源校验字典是否恢复 */
  const fresh = request.nextUrl.searchParams.get('fresh') === '1'

  if (type !== null && !isDictionaryType(type)) {
    return NextResponse.json(
      { error: '不支持的字典类型', code: 'INVALID_DICTIONARY_TYPE', details: { type } },
      { status: 400 }
    )
  }

  try {
    const data = type ? await listDictionaryEntriesByType(type) : await listDictionaryEntries()
    return NextResponse.json(
      { data },
      {
        status: 200,
        headers: {
          // 只读全局配置：允许 CDN 缓存 5 分钟，过期后台刷新 1 天。
          // 迁移后最长 5 分钟生效，够用；比 no-store 每页多一个 RTT 划算。
          // ?fresh=1 是告警条的重试通道，必须绕开 CDN，否则 DB 仍故障时重试会命中旧缓存假装恢复。
          'Cache-Control': fresh
            ? 'no-store, no-cache, must-revalidate'
            : 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400',
        },
      }
    )
  } catch (error) {
    console.error('[GET /api/dictionaries]', error)
    return NextResponse.json(
      { error: '字典加载失败，请重试', code: 'DICTIONARY_LOAD_FAILED' },
      { status: 500 }
    )
  }
}
