/**
 * 流式录音「点停止后没反应」的回归守卫。
 *
 * 根因（2026-12-25 用户实测）：stopRecording() 调用 streamAsr.stop() 后，服务端还要
 * 排空分片 + 封口 POST + 跑端点检测，final 通常 1s 后才回；而 STOP_COMMIT_GRACE_MS
 * 只有 250ms。旧实现到期就调 commitStreaming()，finalTranscriptRef 为空时静默 finish()
 * 并 abort 会话，把即将到达的 final 一并丢掉：界面回到 idle、回答为空、也没有任何报错。
 *
 * 正确契约：空文本时 commitNow 不结束会话，把定稿与「未检测到语音」都交给 onDone。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(path.join(process.cwd(), 'src/hooks/useSpeechRecognition.ts'), 'utf8')

describe('流式录音主动停止的收尾契约', () => {
  it('commitStreaming 在还没有 final 时不得静默 finish/abort 会话', () => {
    const commit = source.slice(source.indexOf('const commitStreaming ='), source.indexOf('// 主动停止时走这里'))
    expect(commit).toContain('if (!trimmed) {')
    // 空分支只允许 return，不能调用 finish()（那会 abort 掉在途的 SSE final）
    const emptyBranch = commit
      .slice(commit.indexOf('if (!trimmed) {'), commit.indexOf('hasResultRef.current = true'))
      .split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n')
    expect(emptyBranch).not.toContain('finish()')
  })

  it('onDone 在整轮无文本时给出明确失败提示，而不是静默收尾', () => {
    const done = source.slice(source.indexOf('onDone: () => {'), source.indexOf('onError: (message) => {'))
    expect(done).toContain('未检测到语音，请重试')
    // 对外提示统一走 emitError：回调收到的文字按当前界面语言呈现，原中文仍是内部事实。
    expect(done).toContain('emitError(msg)')
    expect(done).toContain('finish()')
  })

  it('stopRecording 的流式分支不提前作废会话身份，保留 onDone 的定稿权', () => {
    const stop = source.slice(source.indexOf("if (mode === 'streaming')"), source.indexOf('// 评估模式：停止录音即触发整段上传识别'))
    expect(stop).not.toContain('activeSessionRef.current = 0')
  })
})
