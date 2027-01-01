import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { localizeRuntimeMessage } from '@/i18n/runtime-messages'
import { buildPracticeVerdict } from '@/lib/scene-learning/practice-result'
import { practiceT, runtimeT } from '../../helpers/catalog-translator'

describe('运行时提示的展示语言', () => {
  it('中文界面保持 Hook 的原文，不引入额外词表差异', () => {
    expect(localizeRuntimeMessage('未检测到语音，请重试', runtimeT.zh)).toBe('未检测到语音，请重试')
  })

  it('英文界面翻译语音、麦克风与音频错误', () => {
    expect(localizeRuntimeMessage('未检测到语音，请重试', runtimeT.en)).toBe('No speech detected. Please try again.')
    expect(localizeRuntimeMessage('这段音频播放失败，请检查网络后重试', runtimeT.en)).toContain('connection')
  })

  it('带动态细节的错误保留状态码或浏览器事件名', () => {
    expect(localizeRuntimeMessage('语音识别失败 (HTTP 502)', runtimeT.en)).toBe('Speech recognition failed (HTTP 502)')
    expect(localizeRuntimeMessage('语音识别失败: network', runtimeT.en)).toBe('Speech recognition failed: network')
  })

  it('未登记的浏览器/服务端原因原样透出，不伪装成通用错误', () => {
    expect(localizeRuntimeMessage('Azure returned 429', runtimeT.en)).toBe('Azure returned 429')
    expect(localizeRuntimeMessage('语音识别失败: network')).toBe('Speech recognition failed: network')
  })
})

describe('跟读结果文案跟随界面语言', () => {
  const result = (score: number) => ({ pronunciationScore: score, wordFeedback: [] }) as never

  it('中文目录返回中文口径，默认（未注入）返回英文', () => {
    expect(buildPracticeVerdict(result(59), 60, practiceT.zh).title).toBe('差一点，再试一次')
    expect(buildPracticeVerdict(result(59)).title).toBe('Almost there — give it another go')
  })

  it('英文界面不返回中文结论', () => {
    for (const score of [90, 70, 50, 20]) {
      const verdict = buildPracticeVerdict(result(score), 60, practiceT.en)
      expect(`${verdict.title} ${verdict.comment}`).not.toMatch(/[\u4e00-\u9fff]/)
    }
  })
})

describe('自动抽取词表的占位符完整性', () => {
  const read = (locale: string) =>
    JSON.parse(readFileSync(path.join(process.cwd(), 'messages', locale, 'auto.json'), 'utf8')) as Record<string, string>
  const zh = read('zh')
  const en = read('en')
  const vars = (value: string) => [...value.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]).sort()

  it('中英文拥有相同的键集合', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })

  it('每个模板的 ICU 变量一一对应，英文词表不含未翻译的中文', () => {
    for (const [key, source] of Object.entries(zh)) {
      expect(vars(en[key] ?? ''), key).toEqual(vars(source))
      expect(en[key], key).not.toMatch(/[\u3400-\u9fff]/)
    }
  })
})
