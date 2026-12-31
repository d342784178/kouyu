import { describe, expect, it } from 'vitest'
import { overlayClientFromV5Env } from '../../../prepare/scene-v6/cli'

describe('overlay client factory (pinned to Claude Haiku 5.5)', () => {
  it('defaults to claude-haiku-5-5 via codekey using V5_API_TOKEN', () => {
    const client = overlayClientFromV5Env({ V5_API_TOKEN: 'test-token' })
    expect(client.model).toBe('claude-haiku-5-5')
    expect(client.reviewer).toBe(false)
  })
  it('does not fall back to GLM_API_KEY', () => {
    expect(() => overlayClientFromV5Env({ GLM_API_KEY: 'test-key' })).toThrow(/MISSING_OVERLAY_API_KEY/)
  })
  it('honors explicit V5_OVERLAY_* overrides', () => {
    const client = overlayClientFromV5Env({ V5_OVERLAY_API_BASE: 'https://example.test/v1', V5_OVERLAY_API_KEY: 'k', V5_OVERLAY_MODEL: 'custom-model' })
    expect(client.model).toBe('custom-model')
  })
  it('fails closed when no token is configured', () => {
    expect(() => overlayClientFromV5Env({})).toThrow(/MISSING_OVERLAY_API_KEY/)
  })
})
