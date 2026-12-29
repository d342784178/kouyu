import { describe, expect, it } from 'vitest'
import { getServerT, loadMessages } from '@/i18n/messages'

/**
 * Guards the namespace boundary that UI hooks and API handlers both rely on.
 * A catalog that is accidentally flattened at the root only fails at runtime
 * as a raw message key, so it must be covered here rather than by a page test.
 */
describe('message catalogs preserve feature namespaces', () => {
  it('practice and runtime resolve through their own namespace', async () => {
    const [practice, runtime] = await Promise.all([
      getServerT('zh', 'practice'),
      getServerT('zh', 'runtime'),
    ])
    expect(practice('judge.purposeIncorrect')).toBe('这句话的目的不是这个，注意对方说的关键信息。')
    expect(runtime('speechRecognition.noSpeech')).toBe('未检测到语音，请重试')
    const enRuntime = await getServerT('en', 'runtime')
    expect(enRuntime('speechRecognition.noSpeech')).toBe('No speech detected. Please try again.')
  })

  it('replyIntent is mounted under camelCase namespace and falls back to English', async () => {
    const [en, zh] = await Promise.all([
      getServerT('en', 'replyIntent'),
      getServerT('zh', 'replyIntent'),
    ])
    expect(en('angles.direct.title')).toBe('Answer directly')
    expect(zh('angles.direct.title')).toBe('直接回答')
    const messages = await loadMessages('zh')
    expect(messages.replyIntent).toBeTruthy()
    expect(messages.replyintent).toBeUndefined()
  })

  it('does not leak feature keys into the root tree', async () => {
    const messages = await loadMessages('en')
    expect(messages).not.toHaveProperty('audio.playFailed')
    expect(messages).not.toHaveProperty('judge')
    expect(messages).not.toHaveProperty('angles')
  })
})
