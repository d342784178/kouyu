/**
 * 底部抽屉的两条空间/交互契约：
 * 1. 带抓手条的抽屉共用 useSheetDrag，下拉可关闭（不再画不能拉的假抓手）；
 * 2. 遮罩统一用 BOTTOM_SHEET_SCRIM_CLASS（普通透明黑），不得用品牌橙褐色染色。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (relative: string) => readFileSync(path.join(process.cwd(), relative), 'utf8')

const SHEETS = [
  'src/components/vocab/WordSheet.tsx',
  'src/components/practice/SpeakingPracticeSheet.tsx',
  'src/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/components/UtteranceAnalysisSheet.tsx',
  'src/components/chat/ReplyIntentSheet.tsx',
]

describe('底部抽屉下拉关闭与遮罩契约', () => {
  it('四个带抓手条的抽屉都接同一套 useSheetDrag 手势', () => {
    for (const file of SHEETS) {
      const source = read(file)
      expect(source, file).toContain('useSheetDrag')
      expect(source, file).toContain('{...handlers}')
      expect(source, file).toContain('dragAreaStyle')
    }
  })

  it('遮罩统一为透明黑，无橙色遮罩或模糊染底', () => {
    expect(read('src/components/ui/BottomSheet.tsx')).toContain(
      "export const BOTTOM_SHEET_SCRIM_CLASS = 'bg-black/40'",
    )
    for (const file of SHEETS) {
      const source = read(file)
      expect(source, file).toContain('BOTTOM_SHEET_SCRIM_CLASS')
      expect(source, file).not.toMatch(/bg-ember-ink\//)
      expect(source, file).not.toContain('backdrop-blur')
    }
  })
})
