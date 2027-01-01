/**
 * Target speech is always English, independent from the UI/support locale.
 * This is the single source of truth for ASR, pronunciation assessment and TTS.
 */
export const TARGET_SPEECH = {
  language: 'en-US',
  defaultVoice: 'en-US-AriaNeural',
  voices: ['en-US-AriaNeural', 'en-US-JennyNeural', 'en-US-GuyNeural', 'en-US-DavisNeural', 'en-US-AvaNeural', 'en-US-AndrewNeural'],
} as const

export function isTargetSpeechLanguage(value: unknown): boolean {
  return typeof value === 'string' && value.toLowerCase().startsWith('en')
}

export function resolveTargetVoice(value: unknown): string {
  if (typeof value === 'string' && (TARGET_SPEECH.voices as readonly string[]).includes(value)) return value
  if (typeof value === 'string' && /^en-[A-Za-z]{2}-[A-Za-z]+Neural$/.test(value)) return value
  return TARGET_SPEECH.defaultVoice
}
