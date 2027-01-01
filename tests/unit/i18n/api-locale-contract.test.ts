import { describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

// These branches must reject invalid input before touching a database or model.
vi.mock('@/lib/db/index', () => ({
  sql: vi.fn(async () => {
    throw new Error('database must not be queried for an invalid request')
  }),
  db: {
    select: vi.fn(() => {
      throw new Error('database must not be queried for an invalid request')
    }),
  },
}))

// sub-scenes 已改为登录后个人数据接口；这里只验证非法 locale 先于数据读取返回 400，
// 因此提供已登录用户避免会话解析依赖请求上下文。
vi.mock('@/lib/vocab/server/identity', () => ({
  getCurrentUser: async () => ({ id: 'locale-contract-test-user', name: 'Test User' }),
}))

import {
  applyLocaleCacheHeaders,
  invalidLocaleResponse,
  resolveRequestLocale,
} from '@/i18n/request-locale'

import { GET as getPracticeContent } from '@/app/api/scenes/[id]/practice-content/route'
import { GET as getSceneSubScenes } from '@/app/api/scenes/[id]/sub-scenes/route'
import { GET as getSubSceneDetail } from '@/app/api/sub-scenes/[subSceneId]/route'
import { GET as getScene } from '@/app/api/scenes/[id]/route'
import { GET as getSubScenePractice } from '@/app/api/sub-scenes/[subSceneId]/practice/route'
import { GET as getPhrases } from '@/app/api/phrases/route'
import { POST as evaluateSpeakingPractice } from '@/app/api/sub-scenes/[subSceneId]/speaking-practice/route'
import { POST as analyzeUtterance } from '@/app/api/utterance-analysis/route'
import { POST as initiateOpenTest } from '@/app/api/open-test/initiate/route'
import { POST as continueOpenTest } from '@/app/api/open-test/continue/route'

function request(url: string, init?: ConstructorParameters<typeof NextRequest>[1]) {
  return new NextRequest(url, init)
}

function jsonRequest(url: string, body: Record<string, unknown>) {
  return request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('请求 locale 的显式非法语义', () => {
  it('缺省时回落默认语言，合法显式 query 可进入公共缓存 key', () => {
    const fallback = resolveRequestLocale(request('http://localhost/api/scenes'))
    expect(fallback).toMatchObject({ locale: 'en', explicitPublic: false })
    expect(fallback.invalidExplicit).toBeUndefined()

    const explicit = resolveRequestLocale(request('http://localhost/api/scenes?locale=en'))
    expect(explicit).toEqual({ locale: 'en', explicitPublic: true })
  })

  it('不支持的 query 仍保留被拒绝值并标记为非公共缓存', () => {
    const resolved = resolveRequestLocale(request('http://localhost/api/scenes?locale=ru'))
    expect(resolved).toMatchObject({ locale: 'en', explicitPublic: false, invalidExplicit: 'ru' })
    const response = applyLocaleCacheHeaders(NextResponse.json({}), resolved, 'public, s-maxage=60')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    return invalidLocaleResponse(request('http://localhost/x?locale=ru'), resolved).then((rejected) => {
      expect(rejected.status).toBe(400)
    })
  })

  it('空 query 是显式非法，而不是缺省', async () => {
    const req = request('http://localhost/api/scenes?locale=')
    const resolved = resolveRequestLocale(req)
    expect(resolved.invalidExplicit).toBe('')
    expect(resolved.explicitPublic).toBe(false)
    const response = applyLocaleCacheHeaders(NextResponse.json({}), resolved, 'public, s-maxage=60')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const rejected = await invalidLocaleResponse(req, resolved)
    expect(rejected.status).toBe(400)
    expect(rejected.headers.get('cache-control')).toBe('private, no-store')
    const body = await rejected.json()
    expect(body.code).toBe('UNSUPPORTED_LOCALE')
    expect(body.error).toContain('(empty)')
  })

  it('空 body locale 与不支持的 header 同样判非法', async () => {
    const bodyResolved = resolveRequestLocale(request('http://localhost/api/x'), '')
    expect(bodyResolved.invalidExplicit).toBe('')
    const bodyResponse = await invalidLocaleResponse(request('http://localhost/api/x'), bodyResolved)
    const bodyRejected = await bodyResponse.json()
    expect(bodyRejected.code).toBe('UNSUPPORTED_LOCALE')

    const headerResolved = resolveRequestLocale(request('http://localhost/api/x', { headers: { 'x-app-locale': 'ru' } }))
    expect(headerResolved.invalidExplicit).toBe('ru')
    const headerResponse = await invalidLocaleResponse(request('http://localhost/api/x'), headerResolved)
    const headerRejected = await headerResponse.json()
    expect(headerRejected).toMatchObject({ code: 'UNSUPPORTED_LOCALE', error: 'Unsupported locale: ru' })

    const invalidEnglishQuery = resolveRequestLocale(request('http://localhost/api/x?locale=ru', { headers: { cookie: 'NEXT_LOCALE=en' } }))
    const englishResponse = await invalidLocaleResponse(request('http://localhost/api/x?locale=ru'), invalidEnglishQuery)
    const englishRejected = await englishResponse.json()
    // An unsupported explicit locale falls back to the default support locale for the error text.
    expect(englishRejected).toMatchObject({ code: 'UNSUPPORTED_LOCALE', error: 'Unsupported locale: ru' })
  })
})

describe('内容读取路由对显式非法 locale 统一 400', () => {
  const routes: { name: string; call: (id: string, req: NextRequest) => Promise<Response> }[] = [
    { name: 'practice-content', call: (id, req) => getPracticeContent(req, { params: { id } }) },
    { name: 'scene sub-scenes', call: (id, req) => getSceneSubScenes(req, { params: { id } }) },
    { name: 'sub-scene detail', call: (id, req) => getSubSceneDetail(req, { params: { subSceneId: id } }) },
    { name: 'scene detail', call: (id, req) => getScene(req, { params: { id } }) },
    { name: 'sub-scene practice', call: (id, req) => getSubScenePractice(req, { params: { subSceneId: id } }) },
  ]

  for (const locale of ['ru', '']) {
    for (const route of routes) {
      it(`${route.name} rejects locale=${JSON.stringify(locale)} before reading data`, async () => {
        const req = request(`http://localhost/api/test?locale=${locale}`)
        const response = await route.call('travel.airport.1', req)
        expect(response.status).toBe(400)
        expect(response.headers.get('cache-control')).toBe('private, no-store')
        expect(await response.json()).toMatchObject({ code: 'UNSUPPORTED_LOCALE' })
      })
    }
  }

  it('短语列表等既有路由也不再让空 locale 绕过校验', async () => {
    const response = await getPhrases(request('http://localhost/api/phrases?locale='))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'UNSUPPORTED_LOCALE' })
  })
})

describe('提到的错误分支按最终界面语言返回', () => {
  it('speaking-practice 缺少参数时 en/zh 各自返回对应语言', async () => {
    const en = await evaluateSpeakingPractice(
      jsonRequest('http://localhost/api/sub-scenes/s1/speaking-practice', { userText: '', targetText: 'Hello', locale: 'en' }),
      { params: { subSceneId: 's1' } },
    )
    expect(en.status).toBe(400)
    expect(await en.json()).toMatchObject({ error: 'Missing required parameters' })

    const zh = await evaluateSpeakingPractice(
      jsonRequest('http://localhost/api/sub-scenes/s1/speaking-practice', { userText: '', targetText: 'Hello', locale: 'zh' }),
      { params: { subSceneId: 's1' } },
    )
    expect(await zh.json()).toMatchObject({ error: '缺少必要参数' })
  })

  it('utterance-analysis 缺少 userText 时按 body locale 返回错误', async () => {
    const en = await analyzeUtterance(jsonRequest('http://localhost/api/utterance-analysis', { userText: '  ', locale: 'en' }))
    expect(en.status).toBe(400)
    expect(await en.json()).toMatchObject({ error: 'userText is required' })
    const zh = await analyzeUtterance(jsonRequest('http://localhost/api/utterance-analysis', { userText: '  ', locale: 'zh' }))
    expect(await zh.json()).toMatchObject({ error: '缺少 userText' })
  })

  it('open-test initiate 缺参时错误消息与 details 使用同一语言', async () => {
    const en = await initiateOpenTest(jsonRequest('http://localhost/api/open-test/initiate', { locale: 'en' }))
    expect(en.status).toBe(400)
    expect(await en.json()).toEqual({
      error: 'Missing required parameters',
      details: 'Provide the scene, AI role, user role, dialogue goal and difficulty level.',
    })
    const zh = await initiateOpenTest(jsonRequest('http://localhost/api/open-test/initiate', { locale: 'zh' }))
    expect(await zh.json()).toEqual({
      error: '缺少必要的参数',
      details: '请提供场景、AI角色、用户角色、对话目标和难度等级',
    })
  })

  it('open-test continue 缺参时按 locale 返回英文或中文', async () => {
    const en = await continueOpenTest(jsonRequest('http://localhost/api/open-test/continue', { locale: 'en', conversation: [] }))
    expect(en.status).toBe(400)
    expect(await en.json()).toMatchObject({ error: 'Missing required parameters' })
    const zh = await continueOpenTest(jsonRequest('http://localhost/api/open-test/continue', { locale: 'zh', conversation: [] }))
    expect(await zh.json()).toMatchObject({ error: '缺少必要的参数' })
  })

  it('空 body locale 不能因回退默认 zh 而绕过 400', async () => {
    const response = await continueOpenTest(jsonRequest('http://localhost/api/open-test/continue', {
      locale: '', conversation: [],
    }))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'UNSUPPORTED_LOCALE' })
  })
})
