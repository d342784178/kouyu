/**
 * 学习流程统一页头的呈现契约（方向 D3）。
 *
 * 面包屑只展示两级中文；四阶段轨用真实 current 决定完成/当前/未来；
 * 二级点阵只读、不铺满、不出 button；只用于精学/练习；示范、AI 对话与复盘不画点阵，但目标槽位始终保留。
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FlowSteps, StageDots, StudyFlowHeader } from '@/app/scene/[sceneId]/sub/[subSceneId]/learn/components/StudyFlowBar'

;(globalThis as unknown as { React: typeof React }).React = React

const stripComments = (html: string) => html.replace(/<!--.*?-->/g, '')
const visibleText = (html: string) => stripComments(html).replace(/<[^>]+>/g, '')

const NAME = '在值机柜台出示证件并确认航班 / Check in at the counter and confirm your flight'

function renderHeader(extra: Partial<React.ComponentProps<typeof StudyFlowHeader>> = {}) {
  return renderToStaticMarkup(
    React.createElement(StudyFlowHeader, {
      current: 'learn',
      name: NAME,
      currentIndex: 1,
      totalSubScenes: 6,
      onBack: () => {},
      dots: { states: ['done', 'done', 'current', 'upcoming'], label: '第 3 / 8 句' },
      ...extra,
    }),
  )
}

describe('StudyFlowHeader 统一学习页头', () => {
  it('面包屑只展示中文两级：场景序号/总数 + qapair 中文', () => {
    const html = renderHeader()
    const text = visibleText(html)
    expect(text).toContain('场景 1/6')
    expect(text).toContain('/')
    expect(text).toContain('在值机柜台出示证件并确认航班')
    expect(text).not.toContain('Check in at the counter')
    expect(text).not.toContain('关于旅行')
    expect(html).toContain('data-flow-scene-index')
    expect(html).toContain('data-flow-title')
  })

  it('四阶段固定为 示范对话 → 逐句精学 → 练习 → AI 对话，并按 current 标记状态', () => {
    const demo = renderHeader({ current: 'demo', dots: { states: [], label: '' } })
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

  it('二级点阵按状态渲染且不是可点击控件', () => {
    const html = renderHeader()
    expect((html.match(/data-dot-state="done"/g) ?? []).length).toBe(2)
    expect((html.match(/data-dot-state="current"/g) ?? []).length).toBe(1)
    expect((html.match(/data-dot-state="upcoming"/g) ?? []).length).toBe(1)
    expect(visibleText(html)).toContain('第 3 / 8 句')
    const dots = html.slice(html.indexOf('data-stage-dots'))
    expect(dots).not.toContain('<button')
    expect(dots).not.toContain('<a ')
    expect(dots).not.toContain('tabindex')
  })

  it('返回键按页面给的回调渲染；目标槽位始终存在', () => {
    expect(renderHeader()).toContain('aria-label="返回"')
    expect(renderHeader()).toContain('sub-scene-header-slot')
    const noBack = renderHeader({ onBack: undefined })
    expect(noBack).not.toContain('aria-label="返回"')
    expect(noBack).not.toContain('<button')
    expect(noBack).toContain('sub-scene-header-slot')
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

  it('StageDots 对当前点拉长、已完成与未开始使用不同深浅，且输出纯只读', () => {
    const html = renderToStaticMarkup(
      React.createElement(StageDots, { states: ['done', 'current', 'upcoming'], label: '第 2 / 3 题' }),
    )
    expect(html).toContain('w-4 bg-[#3563E9]')
    expect(html).toContain('w-[6px] bg-[#A9BDF0]')
    expect(html).toContain('w-[6px] bg-[#D7E0EE]')
    expect(visibleText(html)).toContain('第 2 / 3 题')
    expect(html).not.toContain('<button')
  })
})
