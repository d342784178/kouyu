import { describe, expect, it } from 'vitest'
import { describeCallError } from './describe-call-error'

describe('describeCallError', () => {
  it('NotAllowedError（Permission denied）映射为中文可操作提示', () => {
    const s = describeCallError(new DOMException('Permission denied', 'NotAllowedError'))
    expect(s).toContain('麦克风权限被拒绝')
    expect(s).toContain('网站设置')
    expect(s).not.toMatch(/permission denied/i)
  })

  it('仅靠英文 message 也能识别权限拒绝', () => {
    expect(describeCallError(new Error('Permission denied'))).toContain('麦克风权限被拒绝')
  })

  it('NotFoundError 映射为未检测到麦克风', () => {
    expect(describeCallError(new DOMException('Requested device not found', 'NotFoundError'))).toContain('未检测到麦克风')
  })

  it('NotReadableError 映射为麦克风被占用', () => {
    expect(describeCallError(new DOMException('Could not start audio source', 'NotReadableError'))).toContain('麦克风被占用')
  })

  it('NotSupportedError / Not supported 不再透出英文', () => {
    const a = describeCallError(new DOMException('Not supported', 'NotSupportedError'))
    const b = describeCallError(new Error('Not supported'))
    for (const s of [a, b]) {
      expect(s).toContain('不支持麦克风采集')
      expect(s).not.toMatch(/not supported/i)
    }
  })

  it('未知英文错误收敛为中文兜底，不直出实现细节', () => {
    const s = describeCallError(new Error('kaboom from lower layer'))
    expect(s).toContain('语音通话启动失败')
    expect(s).not.toContain('kaboom')
  })

  it('自家中文错误保留原文', () => {
    expect(describeCallError(new Error('无法开始语音通话'))).toBe('无法开始语音通话')
  })
})
