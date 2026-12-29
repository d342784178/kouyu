/**
 * L2 语义组件的 props 契约测试。
 *
 * 为什么用 renderToStaticMarkup 而不是 @testing-library/react：
 * 仓库的 vitest 跑在 node 环境、且 include 只收 tests/unit 下的 .test.ts；
 * 为了这几个纯渲染分支去新增一个 DOM 环境依赖（jsdom + testing-library）是拿新依赖
 * 换一句断言，属于本末倒置。这些组件本来就没有内部状态可交互——
 * 状态全部由 props 传入、动作全部是回调，所以"渲染出什么"就是它们的全部契约。
 *
 * 覆盖的重点不是"画得对不对"，而是三条硬边界：
 *   1. 状态由外部传入（replayState / analysisState），组件不自己算；
 *   2. 该出现/不该出现的动作（无录音不放录音键、空占位不画气泡）；
 *   3. 语气透传（goal / hint 必须在气泡文本里留下可辨识的角标）。
 */
import React, { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { UiMessage } from '@/lib/chat/types'
import AiMessage from '@/components/chat/message/AiMessage'
import UserMessage from '@/components/chat/message/UserMessage'
import MessageAction from '@/components/chat/MessageAction'
import { withZhCatalog } from '../helpers/intl'

function aiMessage(patch: Partial<UiMessage> = {}): UiMessage {
  return { id: 'a1', role: 'assistant', text: 'Hello there', ...patch }
}

function userMessage(patch: Partial<UiMessage> = {}): UiMessage {
  return { id: 'u1', role: 'user', text: 'I would like a coffee', ...patch }
}

/**
 * 测试侧补齐经典 JSX 运行时所需的全局 React。
 *
 * 为什么不改进组件或 vitest 配置：产品代码跑的是 Next 的 automatic runtime，
 * 源码里本来就不该出现 React 变量；vitest 的 esbuild 默认按 classic 转换，
 * 会去找全局 React。这个差异是"测试环境的转换配置"问题，应该由测试承担，
 * 而不是让产品代码为一个测试跑不起来的环境加 pragma（那是把测试的债写进产品）。
 */
;(globalThis as unknown as { React: typeof React }).React = React

const render = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(withZhCatalog(element))

describe('MessageAction 三态', () => {
  it('loading 时禁用按钮并换成 spinner，守卫重复计费', () => {
    const html = render(createElement(MessageAction, { ariaLabel: '播放 AI 语音', loading: true, onClick: () => {} }))
    // 只看真实属性：class 里恒有 disabled:opacity-50，用字符串包含判会永远通过。
    expect(html).toContain('disabled=""')
    expect(html).toContain('animate-spin')
    expect(html).toContain('aria-label="播放 AI 语音"')
  })

  it('active 时输出 aria-pressed=true，读屏软件才能知道"已经在播"', () => {
    const html = render(createElement(MessageAction, { ariaLabel: '播放 AI 语音', active: true, onClick: () => {} }))
    expect(html).toContain('aria-pressed="true"')
  })

  it('label 存在时渲染可见文字，纯图标时不渲染', () => {
    const withLabel = render(createElement(MessageAction, { ariaLabel: '重试', label: '分析失败，重试', onClick: () => {} }))
    expect(withLabel).toContain('分析失败，重试')
    const iconOnly = render(createElement(MessageAction, { ariaLabel: '翻译成中文', onClick: () => {} }))
    expect(iconOnly).not.toContain('<span>')
  })
})

describe('AiMessage', () => {
  it('有文本就渲染重听与翻译两个动作（重听门槛是"说过话"，不是"有没有现成音频"）', () => {
    const html = render(
      createElement(AiMessage, { message: aiMessage(), onReplay: () => {}, onTranslate: () => {} }),
    )
    expect(html).toContain('aria-label="播放 AI 语音"')
    expect(html).toContain('aria-label="翻译成中文"')
    expect(html).toContain('Hello there')
  })

  it('replayState 驱动文案与高亮，组件不自己判断播放中', () => {
    const loading = render(
      createElement(AiMessage, { message: aiMessage(), onReplay: () => {}, replayState: 'loading' }),
    )
    expect(loading).toContain('aria-label="正在准备 AI 语音"')
    const playing = render(
      createElement(AiMessage, { message: aiMessage(), onReplay: () => {}, replayState: 'playing' }),
    )
    expect(playing).toContain('aria-label="暂停 AI 语音"')
    expect(playing).toContain('aria-pressed="true"')
  })

  it('译文展开在气泡内部，未翻译时不渲染空容器', () => {
    const translated = render(
      createElement(AiMessage, { message: aiMessage(), onTranslate: () => {}, translation: '你好' }),
    )
    expect(translated).toContain('你好')
    expect(translated).toContain('border-t')
    const untranslated = render(createElement(AiMessage, { message: aiMessage(), onTranslate: () => {} }))
    expect(untranslated).not.toContain('border-t border-gray-200/70')
  })

  it('流式空占位不画气泡，避免与打字指示同时出现两个对话框', () => {
    const html = render(
      createElement(AiMessage, { message: aiMessage({ text: '' }), isStreaming: true }),
    )
    expect(html).toBe('')
  })

  it('语气透传：goal / hint 必须留下可辨识角标', () => {
    const goal = render(createElement(AiMessage, { message: aiMessage({ tone: 'goal' }) }))
    expect(goal).toContain('对话目标')
    const hint = render(createElement(AiMessage, { message: aiMessage({ tone: 'hint' }) }))
    expect(hint).toContain('提示')
    const plain = render(createElement(AiMessage, { message: aiMessage() }))
    expect(plain).not.toContain('对话目标')
    expect(plain).not.toContain('💡')
  })

  it('没有回调时不渲染动作条（AI 对话页尚未接入翻译时不该出现死按钮）', () => {
    const html = render(createElement(AiMessage, { message: aiMessage() }))
    expect(html).not.toContain('aria-label="翻译成中文"')
    expect(html).not.toContain('aria-label="播放 AI 语音"')
  })
})

describe('UserMessage', () => {
  it('idle 时分析键显示 ?，标签是"分析这句话"', () => {
    const html = render(
      createElement(UserMessage, { message: userMessage(), onOpenAnalysis: () => {}, analysisState: 'idle' }),
    )
    expect(html).toContain('aria-label="分析这句话"')
    expect(html).toContain('>?<')
  })

  it('ready 时按结论色调高亮：通过=✓，需改进=!，未评估=?', () => {
    const pass = render(
      createElement(UserMessage, {
        message: userMessage({ utteranceAnalysis: { id: 'u1', userText: 'x', semanticPass: true, expression: {}, status: 'pass' } as never }),
        onOpenAnalysis: () => {},
        analysisState: 'ready',
      }),
    )
    expect(pass).toContain('查看单句分析')
    expect(pass).toContain('>✓<')

    const warn = render(
      createElement(UserMessage, {
        message: userMessage({ utteranceAnalysis: { id: 'u1', userText: 'x', semanticPass: false, expression: {}, status: 'warn' } as never }),
        onOpenAnalysis: () => {},
        analysisState: 'ready',
      }),
    )
    expect(warn).toContain('查看纠错建议')
    expect(warn).toContain('>!<')
  })

  it('requesting 时挡住重复点击（重复点击等于重复扣费）', () => {
    const html = render(
      createElement(UserMessage, { message: userMessage(), onOpenAnalysis: () => {}, analysisState: 'requesting' }),
    )
    expect(html).toContain('disabled=""')
    expect(html).toContain('animate-spin')
  })

  it('failed 时必须可重试且说出来，不能只画一个黄色感叹号', () => {
    const html = render(
      createElement(UserMessage, { message: userMessage(), onOpenAnalysis: () => {}, analysisState: 'failed' }),
    )
    expect(html).toContain('分析失败，重试')
    // 注意：按钮的 class 里恒有 disabled:opacity-50，所以只能查真实属性，不能查字符串出现。
    expect(html).not.toContain('disabled=""')
    expect(html).not.toContain('animate-spin')
  })

  it('录音键只在有 recordingUrl 时出现（打字输入没有可听的东西）', () => {
    const withoutRecording = render(
      createElement(UserMessage, { message: userMessage(), onPlayRecording: () => {} }),
    )
    expect(withoutRecording).not.toContain('播放我的录音')

    const withRecording = render(
      createElement(UserMessage, { message: userMessage({ recordingUrl: '/a.mp3' }), onPlayRecording: () => {} }),
    )
    expect(withRecording).toContain('aria-label="播放我的录音"')
  })

  it('播放中由外部状态表达，组件不自持音频', () => {
    const html = render(
      createElement(UserMessage, {
        message: userMessage({ recordingUrl: '/a.mp3' }),
        onPlayRecording: () => {},
        playingRecording: true,
      }),
    )
    expect(html).toContain('aria-label="暂停我的录音"')
    expect(html).toContain('aria-pressed="true"')
  })
})

describe('分层边界', () => {
  it('语义组件源码里不出现网络、播放与滚动实现', async () => {
    const fs = await import('node:fs/promises')
    // MessageAction 是原子件，落在基础件同层（chat/），不随语义组件下沉——
    // 否则基础件 ChatBubble 会反向依赖语义层，目录层面就出现环。
    const files = [
      'src/components/chat/message/AiMessage.tsx',
      'src/components/chat/message/UserMessage.tsx',
      'src/components/chat/MessageAction.tsx',
    ]
    for (const file of files) {
      const raw = await fs.readFile(file, 'utf8')
      // 先去掉注释再判：边界约束的对象是代码，不是说明文字——
      // 注释里为了讲清"不要写 isPractice 这类开关"必须能写出这个名字。
      const source = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
      // 这三样一旦出现在语义层，就说明机制漏进了表现层：
      // 请求会重复计费、播放会有两套 owner、滚动会与 useAutoScroll 抢同一条容器。
      expect(source).not.toContain('fetch(')
      expect(source).not.toContain('new Audio(')
      expect(source).not.toContain('scrollIntoView')
      expect(source).not.toContain('localStorage')
      // 布尔式业务开关：差异只能经 actions 插槽与回调表达。
      expect(source).not.toMatch(/is(Practice|AIDialogue|SceneTest)/)
    }
  })
})
