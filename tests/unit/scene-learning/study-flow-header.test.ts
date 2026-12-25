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

/**
 * 从 `start`（某个 `<div` 的下标）数到 `target` 之前，div 的开闭深度。
 * 用来判断某个标记是否仍处在同一层行容器内部——直接切字符串到 `</header>`
 * 会把「点阵被拆到下一个 div」也判成通过。
 */
function divDepthAt(html: string, start: number, target: number): number {
  const tag = /<\/?div\b[^>]*>/g
  tag.lastIndex = start
  let depth = 0
  let match: RegExpExecArray | null
  while ((match = tag.exec(html)) && match.index < target) {
    depth += match[0].startsWith('</') ? -1 : 1
  }
  return depth
}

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
    // v2.0 视觉得以 token 表达后，勾不再是浅蓝底圆点，而是苔绿对勾；
    // 这条仍钉「已完成步骤带勾、且勾只出现在已完成步骤上」。
    // current=practice ⇒ 示范对话、逐句精学两个已完成步骤各一个勾
    expect((html.match(/m2 6\.2 2\.5 2\.4L10 3/g) ?? []).length).toBe(2)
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

  it('无点阵时轨道行高不塌陷，避免加载完成时正文上跳', () => {
    // v1.81 起点阵与四阶段轨合成 30px 单行：行高写在行容器上，与 dots 传不传无关。
    const empty = renderHeader({ dots: undefined })
    expect(empty).toContain('h-[30px]')
    expect(empty).not.toContain('data-stage-dots')
  })

  it('四阶段轨与点阵在同一行容器内，点阵靠右而不另起一行', () => {
    const html = renderHeader({ dots: { states: ['done', 'current', 'upcoming'] } })
    const rowStart = html.lastIndexOf('<div', html.indexOf('data-study-flow-steps'))
    const rowOpenTag = html.slice(rowStart, html.indexOf('>', rowStart) + 1)
    // 行容器本身承担高度与居中：高度写在别的元素上（例如 header）不算数
    expect(rowOpenTag).toContain('h-[30px]')
    expect(rowOpenTag).toContain('items-center')
    // 关键断言：点阵出现时仍处在行容器内部（深度 ≥ 1）。若有人把点阵挪回
    // 行容器之后的独立 div，深度会先归零，这条立刻失败——旧写法切到 `</header>`
    // 才让「拆回两行」也能通过。
    const dotsStart = html.indexOf('data-stage-dots')
    expect(divDepthAt(html, rowStart, html.lastIndexOf('<div', dotsStart))).toBe(1)
  })
})

describe('FlowSteps / StageDots 独立契约', () => {
  it('FlowSteps 支持全部四个阶段，当前步骤为奶油 chip（原型 .stage.current）', () => {
    const html = renderToStaticMarkup(React.createElement(FlowSteps, { current: 'dialogue' }))
    const text = visibleText(html)
    for (const label of ['示范对话', '逐句精学', '练习', 'AI 对话']) {
      expect(text).toContain(label)
    }
    // 当前阶段 = chip 底 + 墨字 + 650 字重 + 7px 圆角；墨色只留给主行动，阶段标签不再抢它
    expect(html).toContain('bg-[var(--chip)]')
    expect(html).toContain('[font-weight:650]')
  })

  it('窄屏档位：≤419px 用短标签、≤359px 收起勾选，全称仍然渲染给宽屏', () => {
    const html = renderToStaticMarkup(React.createElement(FlowSteps, { current: 'practice' }))
    // 全称与短标签同时存在于 SSR，靠 CSS 断点切换（不引入 JS 测量，首帧不闪）
    expect(html).toContain('max-[389px]:hidden')
    expect(html).toContain('hidden max-[389px]:inline')
    expect(html).toContain('max-[359px]:hidden')
    for (const short of ['示范', '精学', '练习']) {
      expect(visibleText(html)).toContain(short)
    }
  })

  it('StageDots 用原型 .mini-dots 的 4px 圆点：当前点余烬色、其余半透明刻度色，且纯只读、无可见文本', () => {
    const html = renderToStaticMarkup(
      React.createElement(StageDots, { states: ['done', 'current', 'upcoming'] }),
    )
    // 原型 dawn.css:910 `.mini-dots i{width:4px;height:4px;border-radius:50%;background:var(--tick);opacity:.5}`
    // 与 `.mini-dots i.on{background:var(--ember);opacity:1}` —— 点阵是装饰，不承担进度语义。
    expect(html).toContain('h-1 w-1')
    expect(html).toContain('bg-[var(--ember)]')
    expect(html).toContain('bg-[var(--tick)] opacity-50')
    expect(visibleText(html)).toBe('')
    expect(html).toContain('aria-hidden="true"')
    expect(html).not.toContain('<button')
  })
})
