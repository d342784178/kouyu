/**
 * 子场景学习外壳页头开关的渲染契约。
 *
 * 练习答题阶段不需要再展示一遍子场景标题（顶部步骤条 + 题卡题号已说明位置），
 * AI 对话阶段仍保留页头承载右侧「本次目标」触发槽位。
 */
import React, { createElement } from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import SubSceneLearnShell from '@/app/scene/[sceneId]/sub/[subSceneId]/learn/components/SubSceneLearnShell'

;(globalThis as unknown as { React: typeof React }).React = React

const data = {
  subScene: { name: '在值机柜台出示证件并确认航班 / Check in at the counter and confirm your flight' },
  currentIndex: 1,
  totalSubScenes: 6,
} as never

const renderShell = (extra: { showHeader?: boolean; currentStage?: 2 | 3 } = {}) =>
  renderToStaticMarkup(
    createElement(
      SubSceneLearnShell,
      {
        data,
        isLoading: false,
        error: null,
        onRetry: () => {},
        currentStage: extra.currentStage ?? 2,
        showHeader: extra.showHeader,
        children: createElement('div', { 'data-test-card': true }, '题卡'),
      },
    ),
  )

describe('SubSceneLearnShell 页头开关', () => {
  it('默认渲染子场景页头与目标槽位', () => {
    const html = renderShell()
    expect(html).toContain('场景 1 / 6')
    expect(html).toContain('sub-scene-header-slot')
    expect(html).toContain('data-test-card')
  })

  it('showHeader=false 时只保留顶部步骤条与内容，不渲染场景标题', () => {
    const html = renderShell({ showHeader: false })
    expect(html).not.toContain('场景 1 / 6')
    expect(html).not.toContain('sub-scene-header-slot')
    expect(html).not.toContain('在值机柜台出示证件并确认航班')
    expect(html).toContain('练习')
    expect(html).toContain('data-test-card')
  })

  it('练习页只在练习阶段隐藏页头，进入 AI 对话阶段恢复', () => {
    const source = readFileSync(
      path.join(process.cwd(), 'src/app/scene/[sceneId]/sub/[subSceneId]/train/page.tsx'),
      'utf8',
    )
    expect(source).toContain('showHeader={stage !== 2}')
  })
})
