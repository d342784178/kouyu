/**
 * 底部抽屉下拉关闭的判定阈值：
 * 88px 距离或 0.6 px/ms 速度取其一即关闭，未过阈值回弹。
 */
import { describe, expect, it } from 'vitest'
import { SHEET_DRAG_CLOSE_DISTANCE, SHEET_DRAG_CLOSE_VELOCITY, shouldCloseSheetDrag } from '@/lib/sheet/drag'

describe('shouldCloseSheetDrag', () => {
  it('距离达到 88px 即关闭（慢拖也能关）', () => {
    expect(shouldCloseSheetDrag(SHEET_DRAG_CLOSE_DISTANCE, 1000)).toBe(true)
    expect(shouldCloseSheetDrag(87, 1000)).toBe(false)
  })

  it('快速轻扫即使不足 88px 也关闭', () => {
    expect(shouldCloseSheetDrag(60, 100)).toBe(true)
    expect(SHEET_DRAG_CLOSE_VELOCITY).toBe(0.6)
  })

  it('向上拖或短距离慢拖不关闭，时间分母有下界', () => {
    expect(shouldCloseSheetDrag(-200, 100)).toBe(false)
    expect(shouldCloseSheetDrag(20, 100)).toBe(false)
    expect(shouldCloseSheetDrag(0, 0)).toBe(false)
  })
})
