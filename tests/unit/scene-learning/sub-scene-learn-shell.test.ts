/**
 * 子场景学习外壳只负责加载/错误/内容三态与高度口径。
 *
 * 页头已经归各阶段共享的 StudyFlowHeader 所有（与大纲页 TopBar 同源），
 * 外壳不再持有步骤条、场景标题或目标槽位，避免练习阶段再出现一套旧页头。
 */
import React, { createElement } from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { withZhCatalog } from '../helpers/intl'

vi.mock('@/i18n/navigation', () => ({
  usePathname: () => '/scene/s1/sub/sub1/learn',
}))
import SubSceneLearnShell from '@/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/components/SubSceneLearnShell'

;(globalThis as unknown as { React: typeof React }).React = React

const data = {
  subScene: { name: '在值机柜台出示证件并确认航班 / Check in at the counter and confirm your flight' },
  currentIndex: 1,
  totalSubScenes: 6,
} as never

const renderShell = (extra: { isLoading?: boolean; error?: string | null } = {}) =>
  renderToStaticMarkup(
    withZhCatalog(createElement(SubSceneLearnShell, {
      data,
      isLoading: extra.isLoading ?? false,
      error: extra.error ?? null,
      onRetry: () => {},
      children: createElement('div', { 'data-test-card': true }, '题卡'),
    })),
  )

const readStage = (relative: string) =>
  readFileSync(path.join(process.cwd(), 'src/app/[locale]/scene/[sceneId]/sub/[subSceneId]', relative), 'utf8')

describe('SubSceneLearnShell 只负责内容状态与高度', () => {
  it('加载完成时渲染 children，不自行渲染页头', () => {
    const html = renderShell()
    expect(html).toContain('data-test-card')
    expect(html).not.toContain('data-study-flow-header')
    expect(html).not.toContain('sub-scene-header-slot')
    expect(html).not.toContain('场景 ')
  })

  it('加载中与错误态不渲染业务内容，错误态可重试', () => {
    const loading = renderShell({ isLoading: true })
    expect(loading).not.toContain('data-test-card')
    expect(loading).toContain('animate-pulse')

    const failed = renderShell({ error: '加载失败，请重试' })
    expect(failed).not.toContain('data-test-card')
    expect(failed).toContain('加载失败，请重试')
    expect(failed).toContain('重试')
  })

  it('四个学习阶段与复盘页统一渲染 StudyFlowHeader', () => {
    expect(readStage('demo/DialogueClient.tsx')).toContain('<StudyFlowHeader')
    expect(readStage('learn/components/LearningStage.tsx')).toContain('<StudyFlowHeader')
    expect(readStage('learn/components/PracticeStage.tsx')).toContain('<StudyFlowHeader')
    expect(readStage('learn/components/AIDialogueStage.tsx')).toContain('<StudyFlowHeader')
    // 复盘与 AI 对话同页：页头由 dialogue/page.tsx 在复盘视图渲染；练习页只承载练习题。
    expect(readStage('dialogue/page.tsx')).toContain('<StudyFlowHeader')
    expect(readStage('train/page.tsx')).not.toContain('<StudyFlowHeader')
    expect(readStage('train/page.tsx')).not.toContain('AIDialogueStage')
    expect(readStage('train/page.tsx')).not.toContain('ReviewStage')

    for (const file of [
      'demo/DialogueClient.tsx',
      'learn/components/LearningStage.tsx',
      'learn/components/PracticeStage.tsx',
      'learn/components/AIDialogueStage.tsx',
      'dialogue/page.tsx',
    ]) {
      const source = readStage(file)
      expect(source, file).not.toContain('qapairTitle=')
      expect(source, file).not.toContain('dots=')
      expect(source, file).toMatch(/scene=\{[a-zA-Z.]+\}|<StudyFlowHeader scene=/)
    }
  })

  it('旧的步骤条、页头壳与旧导出不再被页面引用', () => {
    const legacyFiles = [
      'demo/DialogueClient.tsx',
      'learn/components/LearningStage.tsx',
      'learn/components/PracticeStage.tsx',
      'learn/components/AIDialogueStage.tsx',
      'learn/components/SubSceneLearnShell.tsx',
      'train/page.tsx',
      'dialogue/page.tsx',
      'learn/page.tsx',
    ]
    for (const file of legacyFiles) {
      const source = readStage(file)
      expect(source, file).not.toContain('FlowSteps')
      expect(source, file).not.toContain('SegmentProgress')
      expect(source, file).not.toContain('StageProgressBar')
      expect(source, file).not.toContain('showHeader=')
      expect(source, file).not.toContain('currentStage=')
    }
  })
})
