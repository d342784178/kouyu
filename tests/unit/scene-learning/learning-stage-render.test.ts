/**
 * 逐句精学页的渲染契约。
 *
 * 这里不用 @testing-library/react：仓库 vitest 跑 node 环境、include 只收
 * tests/unit 下的 .test.ts，为了几条渲染断言引入 jsdom + testing-library 是
 * 拿新依赖换一次检查。LearningStage 的初始渲染已经能钉住 v1.70 的四条硬边界：
 *   1. 我方句渲染「喇叭 + 跟读」，对方句只有喇叭、没有跟读入口；
 *      并列说法一律同级，没有暖底推荐句；
 *   2. 页面不存在「已通过 / 再练一次 / 跟读通过」这类结果回显；
 *   3. 底栏固定为「上一句 + 下一句 / 完成本节」，不再按通过态分叉；
 *   4. 跟读面板只在有选中句子时挂载，初始状态不预挂。
 * 交互行为（打开面板、关闭重开）由真实浏览器实测覆盖，纯渲染不假装能点。
 */
import React, { createElement } from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DictionaryContext } from '@/components/dict/dictionary-context'
import type { DictionaryValue } from '@/lib/dictionary/types'
import type { QAPair } from '@/types'
import LearningStage from '@/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/components/LearningStage'
import { withZhCatalog } from '../helpers/intl'

vi.mock('@/components/vocab/ClickableText', () => ({
  ClickableText: (props: { text: string }) => props.text,
  default: (props: { text: string }) => props.text,
}))

;(globalThis as unknown as { React: typeof React }).React = React

const ask = {
  id: 'qa1',
  dialogueMode: 'user_asks',
  triggerText: 'Excuse me, how do I get to the train station?',
  triggerTextCn: '打扰一下，请问去火车站怎么走？',
  audioUrl: 'COS:/scene/a.mp3',
  order: 1,
  followUps: [
    { text: 'Go straight for two blocks.', text_cn: '直走两个街区。' },
    { text: 'Take the subway.', text_cn: '坐地铁。', audio_url: 'COS:/scene/b.mp3' },
  ],
  vocabulary: [{ word: 'station', meaning: '车站', level: 'basic' }],
  alternatives: [
    { text: 'Sorry, could you tell me the way to the station?', text_cn: '不好意思，能告诉我去车站的路吗？', level: 'polite' },
  ],
} as unknown as QAPair

const respond = {
  id: 'qa2',
  dialogueMode: 'user_responds',
  triggerText: 'Do you have a reservation?',
  triggerTextCn: '您有预订吗？',
  audioUrl: 'COS:/scene/c.mp3',
  order: 1,
  followUps: [{ text: 'Yes, under Lee.', text_cn: '有，姓李。' }],
  vocabulary: [],
  alternatives: [
    { text: 'Yes, under Lee.', text_cn: '有，姓李。', level: 'natural' },
    { text: 'Yes, I booked online.', text_cn: '有，我在网上订的。', level: 'basic' },
  ],
} as unknown as QAPair

const renderStage = (qaPairs: QAPair[]) =>
  renderToStaticMarkup(
    withZhCatalog(createElement(
      DictionaryContext.Provider,
      {
        value: {
          status: 'ready',
          error: null,
          snapshot: {},
          t: (_type: string, key: string) => key,
          retry: () => {},
        } as unknown as DictionaryValue,
      },
      createElement(LearningStage, {
        qaPairs,
        subSceneId: 'sub1',
        sceneName: '问路',
        sceneId: 'transit.street.1',
        sceneHeader: { name: '机场值机与行李托运', category: 'travel', topicName: '机场与航班' },
        onProceed: () => {},
      }),
    )),
  )

const count = (html: string, needle: string) => html.split(needle).length - 1

describe('逐句精学页 v1.70 渲染契约', () => {
  it('你问卡：我方主句与换一种说法都可听可跟读，对方可能这样答只听', () => {
    const html = renderStage([ask])
    // 跟读仅 1 主句 + 1 换一种说法；播放覆盖 1 主句 + 2 对方回答 + 1 换一种说法
    expect(count(html, 'data-practice-trigger="true"')).toBe(2)
    expect(count(html, 'aria-label="跟读：')).toBe(2)
    expect(count(html, 'aria-label="播放：')).toBe(4)
    expect(html).toContain('我该怎么说')
    expect(html).toContain('对方可能这样答')
    expect(html).toContain('换一种说法')
    expect(html).toContain('这句的词与短语 · 点词看释义')
    expect(html).toContain('aria-label="这句的 1 个词与短语"')
    expect(html).not.toContain('pullquote')
    // v1.138：左上恢复墨色「你问 / 你答」角色胶囊，右上保留进度
    expect(html).toContain('bg-[var(--ink)] px-[9px] text-[10px] font-semibold leading-none text-[var(--on-ink)]')
    expect(html).toContain('>你问<')
    expect(html).not.toContain('>你答<')
    expect(html).toContain('第 1 / 1 句')
    // 三级主次（v1.139 严格单调递减）：我该怎么说（唯一 .paper-tray 纸白托盘 + 24px 墨字）>
    // 对方可能这样答（裸纸面 15px --text-body）> 换一种说法（裸纸面 13px --muted + 轻控件）
    expect(html).not.toContain('focus-paper')
    expect(html).not.toContain('alt-note')
    expect(html).toMatch(/<div[^>]*class="paper-tray[^"]*"[^>]*data-emphasis="focus"[^>]*>[\s\S]*?我该怎么说/)
    expect(html).toMatch(/<section[^>]*aria-label="对方可能这样答"[^>]*data-emphasis="reference"/)
    expect(html).toMatch(/<section[^>]*aria-label="换一种说法"[^>]*data-emphasis="support"/)
    expect(count(html, 'paper-tray')).toBe(1)
    expect(html).toContain('text-[24px] leading-[1.24]')
    expect(html).toContain('text-[15px] leading-[1.36] text-[var(--text-body)]')
    expect(html).toContain('text-[13px] leading-[1.4] text-[var(--muted)]')
    expect(html.indexOf('aria-label="对方可能这样答"')).toBeLessThan(html.indexOf('aria-label="换一种说法"'))
  })

  it('你答卡：对方说只听，每条并列回答都可听可跟读且同级', () => {
    const html = renderStage([respond])
    // 跟读仅 2 条我方回答；播放覆盖 1 对方说 + 2 我方回答
    expect(count(html, 'data-practice-trigger="true"')).toBe(2)
    expect(count(html, 'aria-label="跟读：')).toBe(2)
    expect(count(html, 'aria-label="播放：')).toBe(3)
    expect(html).toContain('对方说')
    expect(html).toContain('我可以怎么答')
    expect(html).not.toContain('也可以这样说')
    expect(html).not.toContain('pullquote')
    expect(html).not.toContain('挑一句说')
    expect(html).toContain('bg-[var(--ink)] px-[9px] text-[10px] font-semibold leading-none text-[var(--on-ink)]')
    expect(html).toContain('>你答<')
    expect(html).not.toContain('>你问<')
    expect(html).toContain('第 1 / 1 句')
    // 「我可以怎么答」是唯一 focus 区块（白纸托盘 18px）；「对方说」降为参考（浅桃竖线引文，16px）
    expect(html).toMatch(/<div[^>]*aria-label="对方说"[^>]*data-emphasis="reference"/)
    expect(html).toMatch(/<section[^>]*class="paper-tray[^"]*"[^>]*aria-label="我可以怎么答"[^>]*data-emphasis="focus"/)
    expect(html).not.toContain('focus-paper')
    expect(html).toContain('border-[var(--peach-soft)]')
    expect(html).toContain('text-[18px] leading-[1.3]')
  })

  it('页面不渲染任何通过态或重练回显', () => {
    const html = renderStage([ask, respond])
    for (const text of ['已通过', '再练一次', '跟读通过', 'PassedBanner', 'passedResults']) {
      expect(html).not.toContain(text)
    }
    // 面板只在点击后条件挂载，初始不预挂
    expect(html).not.toContain('data-practice-sheet')
  })

  it('底栏只有返回 + 主按钮；单卡直接显示「完成本节」，没有跳过文字', () => {
    const first = renderStage([ask, respond])
    expect(first).toContain('aria-label="上一句"')
    expect(first).toContain('下一句')
    expect(first).not.toContain('完成本节')

    const only = renderStage([ask])
    expect(only).toContain('完成本节')
    expect(only).not.toContain('先跳过')
    expect(only).not.toContain('>跳过<')
  })

  it('源码守卫：页面不再保存跟读结果，也不把 onPassed 传给面板', () => {
    const source = readFileSync(
      path.resolve(
        process.cwd(),
        'src/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/components/LearningStage.tsx',
      ),
      'utf8',
    )
    expect(source).not.toContain('passedResults')
    expect(source).not.toContain('PassedBanner')
    expect(source).not.toContain('onPassed')
  })
})
