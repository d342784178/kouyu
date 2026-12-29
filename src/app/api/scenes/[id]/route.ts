/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server'
import { sql as neonSql } from '@/lib/db'
import { getSceneById } from '@/lib/db/scenes'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

// 禁用 Next.js 数据缓存
export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(
  request: Request,
  {
    params,
  }: {
    params: { id: string }
  }
) {
  const { id } = params
  const resolved = resolveRequestLocale(request as any)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request as any, resolved)
  const locale = resolved.locale
  const t = await getServerT(locale, 'server')

  try {
    // 使用共享 DB 客户端执行原始 SQL 查询
    const scene = await getSceneById(id, locale)
    if (!scene) {
      return NextResponse.json({ error: t('api.scene.notFound') }, { status: 404 })
    }
    
    return NextResponse.json(scene, { 
      status: 200,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0',
      }
    })
  } catch (error) {
    console.error('Error in GET /api/scenes/[id]:', error)
    return NextResponse.json({ error: t('api.common.internalError') }, { status: 500 })
  }
}
