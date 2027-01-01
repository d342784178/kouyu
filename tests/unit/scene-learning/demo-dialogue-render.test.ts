/**
 * 示范对话气泡与 AI 对话页同源的源码守卫 + 渲染契约。
 *
 * 页面必须直接组合公共 `BubbleShell`（`ChatBubble` 的同一外壳），
 * 不能退回自写圆角 / 渐变 / 发光 / 头像气泡——否则两页样式会再次漂移。
 *
 * v1.87（用户反馈）：播放中不许再改变气泡内部（去掉「播放中」状态条），
 * 下一句出现前也不许再画「...」打字指示；有预生成录音的句子，音频入口挂在气泡下方，
 * 与 AI 对话页的重听按钮同一个 `MessageAction tone="audio"`，播放态由按钮自己表达。
 * v1.88 更正：音频只播后端预生成链接，**不做实时 TTS 合成**；没有 audioUrl 的句子
 * 跳过并继续下一句，也不渲染按钮（缺失录音走数据补全，不在页面兜底）。
 */
import React, { createElement } from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DictionaryContext } from '@/components/dict/dictionary-context'
import { VocabContext, type VocabContextValue } from '@/components/vocab/vocab-context'
import type { DictionaryValue } from '@/lib/dictionary/types'
import type { DemoDialogueAudioLine } from '@/lib/scene-learning/demo-dialogue'
import { withZhCatalog } from '../helpers/intl'

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/scene/s-coffee/sub/sub-1/demo',
  Link: () => null,
}))

import DialogueClient from '@/app/[locale]/scene/[sceneId]/sub/[subSceneId]/demo/DialogueClient'

;(globalThis as unknown as { React: typeof React }).React = React

const source = readFileSync(
  path.join(process.cwd(), 'src/app/[locale]/scene/[sceneId]/sub/[subSceneId]/demo/DialogueClient.tsx'),
  'utf8',
)

const LINE_TEXT = [
  'Do you have a reservation?',
  'Yes, a table for two under Lee.',
  'What time is breakfast?',
  'From seven in the morning.',
]
const LINES: DemoDialogueAudioLine[] = [
  { speaker: 'partner', en: LINE_TEXT[0], cn: '您有预订吗？', audioUrl: 'COS:/qa/q1.mp3', qaTitleCn: '餐厅订位' },
  { speaker: 'learner', en: LINE_TEXT[1], cn: '有，李订的两人桌。', audioUrl: null, qaTitleCn: '餐厅订位' },
  { speaker: 'partner', en: LINE_TEXT[2], cn: '早餐几点？', audioUrl: 'COS:/qa/q2.mp3', qaTitleCn: '早餐时间' },
  { speaker: 'partner', en: LINE_TEXT[3], cn: '早上七点。', audioUrl: 'COS:/qa/q2_follow.mp3', qaTitleCn: '早餐时间' },
]

const vocabValue = {
  openWord: () => {},
  closeWord: () => {},
  prefetch: () => {},
  bookedKeys: new Set<string>(),
  activeKey: null,
  bookItems: [],
  bookStats: { total: 0, today: 0 },
  bookLoading: false,
  addToBook: async () => ({ status: 'added' }),
  removeFromBook: async () => {},
  ensureBookKeys: async () => {},
  refreshBook: async () => {},
} as unknown as VocabContextValue

const renderDialogue = () =>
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
      createElement(
        VocabContext.Provider,
        { value: vocabValue },
        createElement(DialogueClient, {
          sceneId: 'travel.airport.1',
          subSceneId: 'travel.airport.1_sub_1',
          scene: { name: '机场值机与行李托运', category: 'travel', topicName: '机场与航班' },
          goal: '完成值机',
          lines: LINES,
        }),
      ),
    )),
  )

const count = (html: string, needle: string) => html.split(needle).length - 1
/** 点词后句子被 token 包进 button/span，纯文本断言需先去标签 */
const visibleText = (html: string) => html.replace(/<[^>]+>/g, '')

describe('示范对话气泡与 AI 对话页共用外壳', () => {
  it('直接使用公共 BubbleShell，不再自写气泡样式或头像', () => {
    expect(source).toContain("import { BubbleShell } from '@/components/chat/ChatBubble'")
    expect(source).toContain('<BubbleShell')
    expect(source).toContain('label={me ? __t("a_34f201bc507e") : __t("a_51c29d677d87")}')
    for (const banned of [
      'DemoAvatar',
      'GRADIENT_ME',
      'GLOW_ME',
      'GLOW_THEM',
      'bubbleRadius',
      'opacity-[0.86]',
      'opacity-[0.68]',
    ]) {
      expect(source).not.toContain(banned)
    }
  })

  it('双语译文沿用气泡内分隔样式，左右说话人配色由 surface 决定', () => {
    expect(source).toContain("surface={me ? 'user' : 'tone'}")
    // 译文分隔线与颜色只能走 token（原型 .bubble .zh / .bubble.me .zh）：
    // 之前写的是 border-gray-200/70 与 border-white/25，是旧配色遗留的裸灰/裸白
    expect(source).toContain("border-[var(--hairline)] text-[var(--muted)]")
    expect(source).toContain('border-[rgba(107,74,52,0.14)] text-[#8A6448]')
  })
})

describe('示范对话音频状态只落在气泡下方的按钮上（v1.87，v1.88 只播预生成音频）', () => {
  it('气泡内不再画「播放中」状态条，也不再画三点打字指示', () => {
    for (const banned of [
      'PlayingBadge',
      'data-playing-badge',
      '播放中',
      'animate-bounce',
      'TYPING_MS',
      "setTyping",
      "'typing'",
    ]) {
      expect(source, `不该再出现 ${banned}`).not.toContain(banned)
    }
  })

  it('每句音频按钮复用 AI 对话页的重听按钮，走 BubbleShell 的 actions 插槽（气泡之下）', () => {
    expect(source).toContain("import MessageAction from '@/components/chat/MessageAction'")
    expect(source).toContain('tone="audio"')
    expect(source).toContain('actions={')
    expect(source).toContain('active={audioPlaying}')
    expect(source).toContain('loading={audioLoading}')
    // 播放态来自播放层快照，不是页面自己猜的 phase
    expect(source).toContain('useSyncExternalStore(subscribePlayback, getPlaybackSnapshot')
  })

  it('渲染结果：每句气泡下方都有音频按钮，没有预生成录音的那句是禁用态', () => {
    const html = renderDialogue()
    // 4 句台词 → 4 个入口。v1.98 起不再按「有没有 audioUrl」决定渲染与否：
    // 原型 `.bubble-actions` 每句一个圆钮，缺音频时整行消失会让气泡间距忽长忽短；
    // 没有录音的句子给禁用态（仍在无障碍树里，只是按不动）。
    expect(count(html, 'aria-label="播放这句示范音频"')).toBe(4)
    expect(count(html, 'aria-pressed="false"')).toBe(4)
    const line1 = html.slice(html.indexOf('data-line-index="1"'), html.indexOf('data-line-index="2"'))
    expect(visibleText(line1)).toContain(LINE_TEXT[1])
    // 这一句没有预生成录音：按钮存在但禁用，并带可读的说明
    expect(line1).toContain('这句还没有示范录音')
    expect(line1).toMatch(/<button[^>]*disabled/)
    // 不做实时 TTS 合成：没有按文本合成音频的入口
    expect(source).not.toContain('ensureSpeechUrl')
    expect(source).not.toContain('generateSpeech')
    expect(source).not.toContain('preparing')
    // 初始无任何「暂停 / 准备中」状态与状态条
    expect(count(html, 'aria-label="暂停这句示范音频"')).toBe(0)
    expect(count(html, 'aria-label="正在准备这句示范音频"')).toBe(0)
    expect(count(html, 'data-playing-badge')).toBe(0)
    // 未播放时不出现任何三点打字指示；无音频的句子也照常展示台词
    expect(count(html, 'animate-bounce')).toBe(0)
    for (const en of LINE_TEXT) expect(visibleText(html)).toContain(en)
  })

  it('双方气泡共用同一档纸面阴影：右侧学习者气泡也有 shadow-paper', () => {
    const html = renderDialogue()
    const them = html.slice(html.indexOf('data-line-index="0"'), html.indexOf('data-line-index="1"'))
    const me = html.slice(html.indexOf('data-line-index="1"'), html.indexOf('data-line-index="2"'))
    expect(them).toContain('shadow-paper')
    expect(them).toContain('bubble-partner')
    expect(me).toContain('shadow-paper')
    expect(me).toContain('bubble-me')
    expect(me).not.toContain('bubble-partner')
  })

  it('按钮排在气泡外壳之外（气泡容器闭合后才出现 actions 行）', () => {
    const html = renderDialogue()
    // BubbleShell 的 actions 行紧跟在气泡 div 之后，且与气泡同侧对齐
    expect(html).toMatch(/rounded-\[18px\][^>]*>.*?<\/div><div class="flex items-center gap-1\.5 px-0\.5 mt-1\.5 flex-wrap justify-start">/)
  })

  it('底部渐隐带挂在 footer 上、覆盖胶囊背后（与精学屏一致，不能截在滚动区上沿）', () => {
    // 挂在滚动容器里会在 footer 上沿截断，胶囊落在纯画布色横带上，看起来像贴底而非悬浮
    const footer = source.slice(source.indexOf('<footer'), source.indexOf('</footer>'))
    expect(footer).toContain('bottom-fade')
    expect(footer).toContain('data-dialogue-dock')
    expect(source.slice(0, source.indexOf('<footer'))).not.toContain('bottom-fade')
  })

  it('idle 底栏：主按钮「播放对话」+ 右侧小按钮「跳过」直达逐句精学', () => {
    const html = renderDialogue()
    const footer = html.slice(html.indexOf('data-dialogue-dock'))
    expect(footer).toContain('播放对话')
    expect(footer).not.toContain('开始播放这段对话')
    expect(footer).toContain('跳过')
    // 播放圆钮与「播放对话」重复，不再在 idle 底栏渲染第二个同义入口
    expect(source).not.toContain('CircleButton')
    expect(count(footer, 'aria-label="播放对话"')).toBe(0)
    // 跳过是退路，字级与高度都比主按钮小一档
    expect(source).toContain('text-[12px] font-medium leading-none text-[var(--muted)]')
    expect(source).toContain("router.push('/scene/' + sceneId + '/sub/' + subSceneId + '/learn')")
  })

  it('英文台词与 AI 对话页一样可点词：复用全站唯一入口 ClickableText', () => {
    expect(source).toContain("import { ClickableText } from '@/components/vocab/ClickableText'")
    const html = renderDialogue()
    // 四句英文的每个可查词都渲染成「查看 xxx 的释义」按钮，中文译文仍为纯文本
    expect(count(html, 'aria-label="查看 reservation 的释义"')).toBe(1)
    expect(count(html, 'aria-label="查看 breakfast 的释义"')).toBe(1)
    expect(count(html, 'aria-label="查看 table 的释义"')).toBe(1)
  })
})
