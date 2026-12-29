/**
 * 学习流程统一页头契约：与场景大纲页 TopBar 完全同源。
 *
 * 四个学习阶段的页头 = 44px 返回圆钮 + 眉标「分类 / 主题」+ 衬线场景名，
 * 逐像素对齐大纲页；不再出现子场景 / qapair 面包屑、四阶段轨道与二级点阵。
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DictionaryContext } from '@/components/dict/dictionary-context'
import TopBar from '@/components/ui/TopBar'
import { StudyFlowHeader } from '@/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/components/StudyFlowBar'
import type { DictionaryValue } from '@/lib/dictionary/types'
import type { SceneHeaderInfo } from '@/types'
import { withZhCatalog } from '../helpers/intl'

;(globalThis as unknown as { React: typeof React }).React = React

const dict = {
  status: 'ready',
  error: null,
  snapshot: {},
  t: (_type: string, key: string) => (key === 'travel' ? '出国旅行' : key),
  retry: () => {},
} as unknown as DictionaryValue

const SCENE: SceneHeaderInfo = {
  name: '机场值机与行李托运',
  category: 'travel',
  topicName: '机场与航班',
}

const visibleText = (html: string) =>
  html.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, '')

function renderHeader(scene: SceneHeaderInfo = SCENE) {
  return renderToStaticMarkup(
    withZhCatalog(React.createElement(
      DictionaryContext.Provider,
      { value: dict },
      React.createElement(StudyFlowHeader, { scene, onBack: () => {} }),
    )),
  )
}

describe('StudyFlowHeader 与场景大纲页 TopBar 一致', () => {
  it('渲染结果与同参数 TopBar 完全一致（只有 data-study-flow-header 标记除外）', () => {
    const header = renderHeader()
    const topBar = renderToStaticMarkup(
      withZhCatalog(React.createElement(TopBar, {
        onBack: () => {},
        kicker: '出国旅行 / 机场与航班',
        title: SCENE.name,
      })),
    )
    expect(header.replace(' data-study-flow-header=""', '')).toBe(topBar)
  })

  it('眉标为「分类 / 主题」、标题为场景名，无子场景 / 句子 / 英文 / 序号', () => {
    const html = renderHeader()
    const text = visibleText(html)
    expect(text).toContain('出国旅行 / 机场与航班')
    expect(text).toContain('机场值机与行李托运')
    expect(text).not.toContain('在值机柜台出示证件并确认航班')
    expect(text).not.toContain('你好，我想办理值机手续。')
    expect(text).not.toContain('示范对话')
    expect(text).not.toContain('逐句精学')
    expect(text).not.toContain('AI 对话')
    expect(html).toContain('data-study-flow-header=""')
    expect(html).toContain('serif')
  })

  it('主题名为空时眉标只有分类，不留悬空斜杠', () => {
    const text = visibleText(renderHeader({ ...SCENE, topicName: null }))
    expect(text).toContain('出国旅行')
    expect(text).not.toContain('/')
  })

  it('返回键为大纲页同款 44px 圆钮，去向由调用方注入', () => {
    const html = renderHeader()
    expect(html).toContain('aria-label="返回"')
    expect(html).toContain('grid-cols-[44px_1fr_44px]')
    expect(html).not.toContain('h-[30px]')
    expect(html).not.toContain('data-study-flow-steps')
    expect(html).not.toContain('data-stage-dots')
    expect(html).not.toContain('data-flow-qapair')
    expect(html).not.toContain('sub-scene-header-slot')

    // L2 呈现件不直接触碰浏览器历史：回退策略只由 L1 useHistoryBack 注入
    const source = readFileSync(
      path.join(
        process.cwd(),
        'src/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/components/StudyFlowBar.tsx',
      ),
      'utf8',
    )
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).not.toContain('window.history')
    expect(source).toContain('onBack: () => void')
  })

  it('API 响应的 scene 与大纲页同源，供所有学习阶段复用', () => {
    const api = readFileSync(
      path.join(process.cwd(), 'src/app/api/sub-scenes/[subSceneId]/route.ts'),
      'utf8',
    )
    const sharedSource = readFileSync(
      path.join(process.cwd(), 'src/lib/db/sub-scene-detail.ts'),
      'utf8',
    )
    expect(api).toContain('getSubSceneDetail')
    expect(sharedSource).toContain('getSceneOverviewScene(subScene.sceneId, locale)')
    expect(sharedSource).toContain('scene: { name: scene.name, category: scene.category, topicName: scene.topicName }')
  })
})
