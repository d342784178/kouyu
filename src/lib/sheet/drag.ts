/**
 * 底部抽屉下拉关闭的判定（L0 纯函数，唯一真源）。
 *
 * 顶部的抓手条在用户脑子里是「可以拉」；拉下去没反应比不画这根条更糟。
 * 位移跟手、松手按「距离或速度」判定关闭、未过阈值回弹——
 * 所有带抓手条的抽屉共用同一套手感，不在各页另写阈值。
 */

/** 松手时向下拖过 88px 即关闭 */
export const SHEET_DRAG_CLOSE_DISTANCE = 88
/** 或瞬时速度 ≥ 0.6 px/ms（快速轻扫）即关闭 */
export const SHEET_DRAG_CLOSE_VELOCITY = 0.6

export function shouldCloseSheetDrag(dy: number, elapsedMs: number): boolean {
  const distance = Math.max(0, dy)
  const velocity = distance / Math.max(1, elapsedMs)
  return distance >= SHEET_DRAG_CLOSE_DISTANCE || velocity >= SHEET_DRAG_CLOSE_VELOCITY
}
