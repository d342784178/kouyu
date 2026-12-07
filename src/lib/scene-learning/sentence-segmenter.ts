/**
 * 流式句子切分器。
 *
 * 第一性原理：TTS 的最小有意义单元是「完整句子」。逐 token 送 TTS 无法断句、
 * 请求数爆炸；整段等 LLM 生成完才合成又放弃全部流式收益。按句末标点切分
 * 同时满足「尽早开始」与「语气自然」。
 *
 * 这是纯逻辑（无 React / DOM / IO），把「文本流 → 句子流」收拢为单一真源，
 * 便于独立单测，供流式语音链路复用。
 *
 * 职责边界：这是给 TTS 切句的轻量分词器，不是完美 NLP 断句器。
 * 缩写只保证一件事——不把 "U." / "S." 这类单字母碎片单独送进 TTS。
 */

const SENTENCE_END_SOURCE = '[.!?。！？；;…]+'

/** 常见标题/拉丁缩写：命中后其点号不是句末。 */
const ABBREVIATIONS = new Set([
  'dr', 'mr', 'mrs', 'ms', 'prof', 'sr', 'jr', 'st', 'vs', 'etc',
  'fig', 'no', 'inc', 'ltd', 'co',
])

const DEFAULT_MIN_LENGTH = 2
const DEFAULT_MAX_LENGTH = 200

export interface SegmenterOptions {
  minLength?: number
  maxLength?: number
}

export interface SegmentResult {
  sentences: string[]
  rest: string
}

/**
 * 点号是否为缩写点（非句末）。只认点号，中文标点一律是句末。
 * 规则：① 点前词命中缩写词表；② 点前单字母且点后紧跟「单字母+点」（首字母链 U.S. / p.m.）。
 */
function isAbbreviationDot(buf: string, dotIndex: number, punctuation: string): boolean {
  if (punctuation[0] !== '.') return false
  const before = buf.slice(0, dotIndex).trimEnd()
  const after = buf.slice(dotIndex + punctuation.length)
  const token = before.match(/([A-Za-z]+)$/)?.[1]?.toLowerCase()
  if (!token) return false
  if (ABBREVIATIONS.has(token)) return true
  if (token.length === 1 && /^\s*[A-Za-z]\./.test(after)) return true
  return false
}

/** 从文本提取完整句子，返回剩余片段。 */
export function takeSentences(input: string, options: SegmenterOptions = {}): SegmentResult {
  const min = options.minLength ?? DEFAULT_MIN_LENGTH
  const max = options.maxLength ?? DEFAULT_MAX_LENGTH
  let buf = input
  const sentences: string[] = []
  if (!buf) return { sentences, rest: '' }

  const endRe = new RegExp(SENTENCE_END_SOURCE, 'g')
  while (true) {
    endRe.lastIndex = 0
    let found = -1
    let match: RegExpExecArray | null
    while ((match = endRe.exec(buf)) !== null) {
      const end = match.index + match[0].length
      if (end < min) continue
      if (isAbbreviationDot(buf, match.index, match[0])) continue
      found = end
      break
    }

    if (found >= 0) {
      const sentence = buf.slice(0, found).trim()
      if (sentence) sentences.push(sentence)
      buf = buf.slice(found).trimStart()
      if (!buf) break
      continue
    }

    if (max > 0 && buf.length >= max) {
      const space = buf.lastIndexOf(' ', max)
      const cut = space > min ? space : max
      const sentence = buf.slice(0, cut).trim()
      if (sentence) sentences.push(sentence)
      buf = buf.slice(cut).trimStart()
      if (!buf) break
      continue
    }
    break
  }
  return { sentences, rest: buf }
}

export interface SentenceSegmenter {
  push: (chunk: string) => void
  flush: () => void
  getRest: () => string
}

export function createSentenceSegmenter(
  onSentence: (sentence: string) => void,
  options: SegmenterOptions = {},
): SentenceSegmenter {
  let rest = ''
  const push = (chunk: string): void => {
    if (!chunk) return
    rest += chunk
    const result = takeSentences(rest, options)
    rest = result.rest
    for (const sentence of result.sentences) onSentence(sentence)
  }
  const flush = (): void => {
    const tail = rest.trim()
    rest = ''
    if (tail) onSentence(tail)
  }
  return { push, flush, getRest: () => rest }
}
