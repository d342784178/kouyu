/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from 'next/server'
import { neon } from '@neondatabase/serverless'
import { parseCategoryFilter } from '@/lib/dictionary/filter'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(request: NextRequest) {
  try {
    const neonSql = neon(process.env.DATABASE_URL || '')
    
    const { searchParams } = new URL(request.url)
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10))
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') || '10', 10)))
    const filter = parseCategoryFilter(searchParams.get('category'))
    if (!filter.ok) {
      return NextResponse.json(
        { error: '不支持的分类参数', code: 'INVALID_CATEGORY', details: { category: filter.category } },
        { status: 400 }
      )
    }
    const category = filter.category
    const search = searchParams.get('search')
    const offset = (page - 1) * pageSize
    
    let totalCount = 0
    try {
      if (category) {
        if (search) {
          const searchPattern = '%' + search + '%'
          const countResult = await neonSql`
            SELECT COUNT(*) as count FROM scenes 
            WHERE category = ${category} 
            AND (
              name ILIKE ${searchPattern} OR 
              description ILIKE ${searchPattern} OR 
              tags::text ILIKE ${searchPattern}
            )
          `
          totalCount = parseInt(countResult[0]?.count || '0', 10)
        } else {
          const countResult = await neonSql`SELECT COUNT(*) as count FROM scenes WHERE category = ${category}`
          totalCount = parseInt(countResult[0]?.count || '0', 10)
        }
      } else {
        if (search) {
          const searchPattern = '%' + search + '%'
          const countResult = await neonSql`
            SELECT COUNT(*) as count FROM scenes 
            WHERE name ILIKE ${searchPattern} OR 
                  description ILIKE ${searchPattern} OR 
                  tags::text ILIKE ${searchPattern}
          `
          totalCount = parseInt(countResult[0]?.count || '0', 10)
        } else {
          const countResult = await neonSql`SELECT COUNT(*) as count FROM scenes`
          totalCount = parseInt(countResult[0]?.count || '0', 10)
        }
      }
    } catch (error) {
      console.error('Error fetching scenes count:', error)
      return NextResponse.json({ error: '场景加载失败，请重试', code: 'SCENES_LOAD_FAILED' }, { status: 500 })
    }
    
    let rawScenes
    try {
      if (category) {
        if (search) {
          const searchPattern = '%' + search + '%'
          rawScenes = await neonSql`
            SELECT * FROM scenes 
            WHERE category = ${category} 
            AND (
              name ILIKE ${searchPattern} OR 
              description ILIKE ${searchPattern} OR 
              tags::text ILIKE ${searchPattern}
            )
            ORDER BY name 
            LIMIT ${pageSize} OFFSET ${offset}
          `
        } else {
          rawScenes = await neonSql`
            SELECT * FROM scenes 
            WHERE category = ${category}
            ORDER BY name 
            LIMIT ${pageSize} OFFSET ${offset}
          `
        }
      } else {
        if (search) {
          const searchPattern = '%' + search + '%'
          rawScenes = await neonSql`
            SELECT * FROM scenes 
            WHERE name ILIKE ${searchPattern} OR 
                  description ILIKE ${searchPattern} OR 
                  tags::text ILIKE ${searchPattern}
            ORDER BY category, name 
            LIMIT ${pageSize} OFFSET ${offset}
          `
        } else {
          rawScenes = await neonSql`
            SELECT * FROM scenes 
            ORDER BY category, name 
            LIMIT ${pageSize} OFFSET ${offset}
          `
        }
      }
    } catch (error) {
      console.error('Error fetching scenes from database:', error)
      return NextResponse.json({ error: '场景加载失败，请重试', code: 'SCENES_LOAD_FAILED' }, { status: 500 })
    }
    
    const scenes = rawScenes.map((scene: any) => ({
      id: scene.id,
      name: scene.name,
      category: scene.category,
      description: scene.description,
      difficulty: scene.difficulty,
      duration: scene.duration,
      tags: scene.tags,
      createdAt: scene.created_at,
      updatedAt: scene.updated_at
    }))
    
    const totalPages = Math.ceil(totalCount / pageSize)
    
    return NextResponse.json({
      data: scenes,
      pagination: {
        page,
        pageSize,
        totalCount,
        totalPages,
        hasMore: page < totalPages
      }
    }, { 
      status: 200,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0',
      }
    })
  } catch (error) {
    console.error('Error fetching scenes:', error)
    return NextResponse.json({ error: '场景加载失败，请重试', code: 'SCENES_LOAD_FAILED' }, { status: 500 })
  }
}
