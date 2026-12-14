/**
 * src/lib/audioUrl.ts 单元测试
 *
 * 钉住音频来源分流规则（用户口径：只有我们自己的音频文件走服务端代理）：
 *  - 外部完整 http(s) URL（如有道 CDN）浏览器直连，不包 /api/audio/proxy
 *  - 自有相对路径（COS:/…）按代理配置走 /api/audio/proxy
 */
import { describe, it, expect } from 'vitest'
import { buildYoudaoAudioUrl, getAudioUrl } from '@/lib/audioUrl'

describe('audioUrl 音频来源分流', () => {
  it('有道 CDN 完整 URL 浏览器直连，不包代理', () => {
    const url = buildYoudaoAudioUrl('window', 'us')
    expect(url).toBe('https://dict.youdao.com/dictvoice?audio=window&type=2')
    expect(getAudioUrl(url)).toBe(url)
  })

  it('任意外部 http(s) URL 都直连', () => {
    expect(getAudioUrl('https://example.com/a.mp3')).toBe('https://example.com/a.mp3')
    expect(getAudioUrl('http://example.com/a.mp3')).toBe('http://example.com/a.mp3')
  })

  it('自有相对路径（COS:）走服务端代理', () => {
    expect(getAudioUrl('COS:/qa/questions/daily_001_sub_1_qa_1.mp3'))
      .toBe('/api/audio/proxy?path=COS%3A%2Fqa%2Fquestions%2Fdaily_001_sub_1_qa_1.mp3')
  })

  it('空值返回空串', () => {
    expect(getAudioUrl(null)).toBe('')
    expect(getAudioUrl(undefined)).toBe('')
  })
})
