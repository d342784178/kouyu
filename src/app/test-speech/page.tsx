'use client'

/**
 * 流式 ASR 真机验证页（临时夹具）
 *
 * 验证的不是某个函数，而是"用户按下麦克风到看到字"这条链路：
 *  - 边说话边出 interim（说话未结束就出词 = 流式成立）
 *  - 句尾由 ASR 端点检测给出 final，不由前端静音定时器
 *  - 停止按钮在录音中可用，停止后能立刻重开
 *  - 录着音离开页面，麦克风轨道被释放（SPA 切换 / 整页导航 两条路径）
 */

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useSpeechRecognition } from '@/hooks/useSpeechRecognition'
import AudioInputBar from '@/components/AudioInputBar'

interface Line {
  t: number
  kind: 'interim' | 'final' | 'error' | 'event'
  text: string
}

export default function TestSpeechPage() {
  const [lines, setLines] = useState<Line[]>([])
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const router = useRouter()

  const push = (kind: Line['kind'], text: string) => {
    const t = startedAt ? Math.round(performance.now() - startedAt) : 0
    setLines((prev) => [...prev, { t, kind, text }])
  }

  // 音序断言：onAudioCaptured 必须先于 onResult 到达，且带非空 PCM + 真实采样率。
  // 这两件事只要有一件不成立，页面侧按 transcript 取 PCM 就必然错位/取空。
  const seqRef = useRef<string[]>([])

  const {
    isRecording,
    isRecognizing,
    interimTranscript,
    startRecording,
    stopRecording,
    error,
    audioLevel,
    useAzureFallback,
    browserCompatibility,
    recordingMode,
  } = useSpeechRecognition({
    onResult: (text) => {
      seqRef.current = [...seqRef.current, 'result']
      // seq 用 [] 包起来：日志是多个 div 直接拼接的，没有分隔符就无法从文本里切出序列
      push('final', text + ' [seq=' + seqRef.current.join('>') + ']')
    },
    onError: (message) => push('error', message),
    onAudioCaptured: (blob, _transcript, url, rate) => {
      seqRef.current = [...seqRef.current, 'audio']
      push('event', 'audio bytes=' + blob.size + ' rate=' + rate + ' url=' + !!url + ' [seq=' + seqRef.current.join('>') + ']')
    },
    lang: 'en-US',
    silenceTimeout: 800,
    asrEndpointMs: 500,
    maxRecordingTime: 30000,
    enablePronunciationAssessment: true,
  })

  useEffect(() => {
    if (!interimTranscript) return
    const t = startedAt ? Math.round(performance.now() - startedAt) : 0
    setLines((prev) => {
      const last = prev[prev.length - 1]
      if (last && last.kind === 'interim') {
        const next = prev.slice(0, -1)
        next.push({ t, kind: 'interim', text: interimTranscript })
        return next
      }
      return [...prev, { t, kind: 'interim', text: interimTranscript }]
    })
  }, [interimTranscript, startedAt])

  // onError 已经 push 过一次；这里只兜住"error state 变化但没走 onError"的情况，
  // 否则同一句会显示两遍（看起来像重试了两次）。
  useEffect(() => {
    if (!error) return
    if (lines.length && lines[lines.length - 1].kind === 'error' && lines[lines.length - 1].text === error) return
    push('error', error)
  }, [error])

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [lines])

  const handleStart = () => {
    setLines([])
    setStartedAt(performance.now())
    void startRecording()
  }

  return (
    <div style={{ padding: 20, maxWidth: 720, margin: '0 auto', fontFamily: 'system-ui' }}>
      <h2 data-testid="title">流式 ASR 真机验证</h2>
      <div data-testid="engine" style={{ fontSize: 13, color: '#666' }}>
        模式：{recordingMode}｜原生可用：{String(!useAzureFallback)}
        ｜能力：nativeApi={String(browserCompatibility.hasSpeechRecognition)} getUserMedia={String(browserCompatibility.hasGetUserMedia)} secure={String(browserCompatibility.isSecureContext)}
      </div>
      <div data-testid="state" data-recording={String(isRecording)} data-recognizing={String(isRecognizing)} style={{ fontSize: 13, margin: '8px 0' }}>
        recording={String(isRecording)} recognizing={String(isRecognizing)} level={audioLevel}
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
        <button data-testid="nav-spa" onClick={() => router.push('/test')}>SPA 切走</button>
        <button data-testid="nav-hard" onClick={() => { window.location.href = '/test' }}>整页跳走</button>
      </div>

      <div
        ref={logRef}
        data-testid="log"
        style={{ background: '#f5f5f5', padding: 12, borderRadius: 8, minHeight: 260, maxHeight: 420, overflowY: 'auto', fontFamily: 'monospace', fontSize: 13, whiteSpace: 'pre-wrap' }}
      >
        {lines.map((l, i) => (
          <div key={i} data-kind={l.kind} style={{ color: l.kind === 'error' ? '#c62828' : l.kind === 'final' ? '#1b5e20' : '#555' }}>
            {l.t}ms [{l.kind}] {l.text}
          </div>
        ))}
      </div>

      <div style={{ marginTop: 12 }}>
        <AudioInputBar
          isRecording={isRecording}
          isRecognizing={isRecognizing}
          onStartRecording={handleStart}
          onStopRecording={stopRecording}
          onSendText={() => {}}
          isGeneratingResponse={false}
          interimTranscript={interimTranscript}
          audioLevel={audioLevel}
        />
      </div>

      <div data-testid="interim" style={{ marginTop: 8, fontStyle: 'italic', color: '#666', minHeight: 20 }}>
        {interimTranscript}
      </div>
    </div>
  )
}
