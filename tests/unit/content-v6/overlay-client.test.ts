import { describe, expect, it } from 'vitest'
import { overlayClientFromV5Env } from '../../../prepare/scene-v6/cli'

describe('overlay client factory', () => {
  it('defaults to Claude Haiku 5.5 via codekey using V5_API_TOKEN', () => {
    const client = overlayClientFromV5Env({ V5_API_TOKEN: 'test-token' })
    expect(client.model).toBe('claude-haiku-5-5')
    expect(client.reviewer).toBe(false)
  })
  it('falls back to GLM-4-flash when only GLM_API_KEY is present', () => {
    expect(overlayClientFromV5Env({ GLM_API_KEY: 'test-key' }).model).toBe('glm-4-flash')
  })
  it('honors explicit V5_OVERLAY_* overrides', () => {
    const client = overlayClientFromV5Env({
      V5_OVERLAY_API_BASE: 'https://example.test/v1', V5_OVERLAY_API_KEY: 'k', V5_OVERLAY_MODEL: 'glm-4.5',
    })
    expect(client.model).toBe('glm-4.5')
  })
  it('fails closed when no API key is configured', () => {
    expect(() => overlayClientFromV5Env({})).toThrow(/MISSING_OVERLAY_API_KEY/)
  })
})
