/** 调用 TTS API 生成老师发音，返回可播放的 audioUrl；失败返回 null */
export async function generateSpeech(text: string, voice = 'en-US-AriaNeural'): Promise<string | null> {
  try {
    const res = await fetch('/api/open-test/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice }),
    })
    if (!res.ok) return null
    const data = await res.json()
    return data.audioUrl || null
  } catch (err) {
    console.warn('[tts-client] TTS 请求失败:', err)
    return null
  }
}
