/**
 * 学习流程统一页头的呈现契约（方向 D3）。
 *
 * 面包屑只展示两级中文：子场景中文 / 当前 qapair 中文，不出现场景序号；
 * 四阶段轨用真实 current 决定完成/当前/未来；
 * 二级点阵只读、不铺满、不出 button，且不输出任何可见文本（计数副标题已移除）；
 * 只用于精学/练习；示范、AI 对话与复盘不画点阵，但目标槽位始终保留。
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FlowSteps, StageDots, StudyFlowHeader } from '@/app/scene/[sceneId]/sub/[subSceneId]/learn/components/StudyFlowBar'

;(globalThis as unknown as { React: typeof React }).React = React

const stripComments = (html: string) => html.replace(/<!--.*?-->/g, '')
const visibleText = (html: string) => stripComments(html).replace(/<[^>]+>/g, '')

const SUB_SCENE_NAME = '在值机柜台出示证件并确认航班 / Check in at the counter and confirm your flight'
const QAPAIR_TITLE = '你好，我想办理值机手续。'

function renderHeader(extra: Partial<React.ComponentProps<typeof StudyFlowHeader>> = {}) {
  return renderToStaticMarkup(
    React.createElement(StudyFlowHeader, {
      current: 'learn',
      subSceneName: SUB_SCENE_NAME,
      qapairTitle: QAPAIR_TITLE,
      dots: { states: ['done', 'done', 'current', 'upcoming'] },
      onBack: () => {},
      ...extra,
    }),
  )
}

describe('StudyFlowHeader 统一学习页头', () => {
  it('面包屑只展示中文两级：子场景中文 / qapair 中文，不出现场景序号与英文', () => {
    const html = renderHeader()
    const text = visibleText(html)
    expect(text).toContain('在值机柜台出示证件并确认航班')
    expect(text).toContain('/')
    expect(text).toContain(QAPAIR_TITLE)
    expect(text.indexOf('在值机柜台出示证件并确认航班')).toBeLessThan(text.indexOf(QAPAIR_TITLE))
    expect(text).not.toContain('场景')
    expect(text).not.toContain('1/6')
    expect(text).not.toContain('Check in at the counter')
    expect(text).not.toContain('关于旅行')
    expect(html).toContain('data-flow-subscene')
    expect(html).toContain('data-flow-qapair')
    expect(html).not.toContain('data-flow-scene-index')
    expect(html).not.toContain('data-flow-title')
  })

  it('没有 qapair 中文标题时只显示子场景中文，不留悬空斜杠', () => {
    const html = renderHeader({ qapairTitle: '' })
    const text = visibleText(html)
    expect(text).toContain('在值机柜台出示证件并确认航班')
    expect(text).not.toContain('/')
    expect(html).not.toContain('data-flow-qapair')
  })

  it('面包屑随当前 qapair 切换', () => {
    const html = renderHeader({ qapairTitle: '早上好！请给我看一下您的护照好吗？' })
    const text = visibleText(html)
    expect(text).toContain('在值机柜台出示证件并确认航班')
    expect(text).toContain('早上好！请给我看一下您的护照好吗？')
    expect(text).not.toContain(QAPAIR_TITLE)
  })

  it('四阶段固定为 示范对话 → 逐句精学 → 练习 → AI 对话，并按 current 标记状态', () => {
    const demo = renderHeader({ current: 'demo', dots: { states: [] } })
    expect((demo.match(/data-step-state=/g) ?? []).length).toBe(4)
    expect(demo).toContain('data-step-state="current"')
    expect(demo.match(/data-step-state="done"/g)).toBeNull()
    expect(demo).toContain('data-step="dialogue"')

    const dialogue = renderHeader({ current: 'dialogue', dots: undefined })
    expect((dialogue.match(/data-step-state="done"/g) ?? []).length).toBe(3)
    expect((dialogue.match(/data-step-state="current"/g) ?? []).length).toBe(1)
    expect(dialogue).toContain('data-step-state="current"')
    expect(dialogue).toMatch(/data-step="dialogue" data-step-state="current"/)
  })

  it('阶段轨里当前阶段是唯一 aria-current="step"，已完成步骤带勾', () => {
    const html = renderHeader({ current: 'practice' })
    expect((html.match(/aria-current="step"/g) ?? []).length).toBe(1)
    expect(html).toContain('aria-label="学习流程"')
    expect((html.match(/bg-\[#D9E5FF\]/g) ?? []).length).toBe(2)
  })

  it('二级点阵按状态渲染、不输出可见计数副标题、不是可点击控件', () => {
    const html = renderHeader()
    expect((html.match(/data-dot-state="done"/g) ?? []).length).toBe(2)
    expect((html.match(/data-dot-state="current"/g) ?? []).length).toBe(1)
    expect((html.match(/data-dot-state="upcoming"/g) ?? []).length).toBe(1)
    expect(visibleText(html)).not.toContain('第 3 / 8 句')
    expect(visibleText(html)).not.toMatch(/第\s*\d+\s*\/\s*\d+\s*[句题]/)
    const dotsStart = html.indexOf('data-stage-dots')
    const dots = html.slice(html.lastIndexOf('<div', dotsStart))
    expect(dots).not.toContain('<button')
    expect(dots).not.toContain('<a ')
    expect(dots).not.toContain('tabindex')
    expect(dots).toContain('aria-hidden="true"')
    // 点阵容器里只有点，没有任何文本节点
    const dotsMarkup = dots.slice(0, dots.indexOf('</div>'))
    expect(dotsMarkup.replace(/<[^>]+>/g, '').trim()).toBe('')
  })

  it('返回键始终渲染、去向由调用方注入；目标槽位始终存在', () => {
    const html = renderHeader()
    expect(html).toContain('aria-label="返回"')
    expect(html).toContain('sub-scene-header-slot')
    expect(renderHeader({ dots: undefined })).toContain('aria-label="返回"')
    expect(renderHeader({ current: 'dialogue' })).toContain('aria-label="返回"')
    // L2 呈现件不直接触碰浏览器历史：回退策略只由 L1 useHistoryBack 注入
    const source = readFileSync(
      path.join(
        process.cwd(),
        'src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/StudyFlowBar.tsx',
      ),
      'utf8',
    )
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).not.toContain('window.history')
    expect(source).toContain('onBack: () => void')
  })

  it('无点阵时仍保留二级行高度，避免加载完成时正文上跳', () => {
    const empty = renderHeader({ dots: undefined })
    expect(empty).toContain('min-h-[22px]')
    expect(empty).not.toContain('data-stage-dots')
  })
})

describe('FlowSteps / StageDots 独立契约', () => {
  it('FlowSteps 支持全部四个阶段，当前步骤为淡蓝底', () => {
    const html = renderToStaticMarkup(React.createElement(FlowSteps, { current: 'dialogue' }))
    expect(visibleText(html)).toContain('示范对话逐句精学练习AI 对话')
    expect(html).toContain('bg-[#E9EEFF]')
  })

  it('StageDots 对当前点拉长、已完成与未开始使用不同深浅，且输出纯只读、无可见文本', () => {
    const html = renderToStaticMarkup(
      React.createElement(StageDots, { states: ['done', 'current', 'upcoming'] }),
    )
    expect(html).toContain('w-4 bg-[#3563E9]')
    expect(html).toContain('w-[6px] bg-[#A9BDF0]')
    expect(html).toContain('w-[6px] bg-[#D7E0EE]')
    expect(visibleText(html)).toBe('')
    expect(html).toContain('aria-hidden="true"')
    expect(html).not.toContain('<button')
  })
})
