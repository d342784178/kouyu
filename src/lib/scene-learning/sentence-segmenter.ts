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
/**
 * 首句提前截断：在第一个逗号/顿号/分号处断开，减少「开口等待」。
 *
 * 第一性原理：用户感知的延迟是「从看到第一个字到听到第一声」，不是「整段合成完」。
 * 合成耗时随文本长度增长，而英文回复的第一句往往在很靠前就有逗号
 * （"Of course, ..." / "Sure, ..."）。先把这段短前缀送去合成即可开口，
 * 剩下的部分继续按原句子边界合成，播放队列仍严格按序。
 *
 * 与 takeSentences 的分工：takeSentences 按句末标点切「语义完整的句子」；
 * 本函数只对**第一句**做更激进的切分，是纯延迟优化，不改变后续句子边界。
 */
export const FIRST_CLAUSE_MAX_CHARS = 12

/** 允许首句提前断开的标点：逗号、顿号、分号。句号类本来就是句末。 */
const CLAUSE_BREAKS = new Set(['，', ',', '、', '；', ';'])

/**
 * 首句在「第一个逗号/顿号」处截断，且只在 maxChars 字以内找得到逗号时才截断。
 *
 * 刻意不做「超长硬切」：硬切会切碎单词、破坏语调，而且合成一个半截短语
 * 并不比整句快多少（首包时间由连接决定，不由字数决定）。
 * 找不到逗号就返回 null，交给正常句子边界处理。
 */
export function splitFirstClause(
  text: string,
  maxChars = FIRST_CLAUSE_MAX_CHARS,
): { head: string; rest: string } | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const chars = Array.from(trimmed)
  if (chars.length <= maxChars) return null

  const limit = Math.min(maxChars, chars.length)
  for (let i = 0; i < limit; i++) {
    if (CLAUSE_BREAKS.has(chars[i])) {
      if (i === 0 || i >= chars.length - 1) break
      return { head: chars.slice(0, i + 1).join(''), rest: chars.slice(i + 1).join('').trim() }
    }
  }

  // 没有可用的逗号：不切，保持整句。
  return null
}
