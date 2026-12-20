/**
 * 示范对话气泡与 AI 对话页同源的源码守卫。
 *
 * 页面必须直接组合公共 `BubbleShell`（`ChatBubble` 的同一外壳），
 * 不能退回自写圆角 / 渐变 / 发光 / 头像气泡——否则两页样式会再次漂移。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(
  path.join(process.cwd(), 'src/app/scene/[sceneId]/sub/[subSceneId]/demo/DialogueClient.tsx'),
  'utf8',
)

describe('示范对话气泡与 AI 对话页共用外壳', () => {
  it('直接使用公共 BubbleShell，不再自写气泡样式或头像', () => {
    expect(source).toContain("import { BubbleShell } from '@/components/chat/ChatBubble'")
    expect(source).toContain('<BubbleShell')
    expect(source).toContain("label={me ? '我' : '对方'}")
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
    expect(source).toContain('border-gray-200/70 text-[#6B7280]')
    expect(source).toContain('border-white/25 text-white/80')
  })
})
