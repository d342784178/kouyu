/**
 * 草稿文本的逐字推进：把 ASR 离散到达的局部结果，铺成连续出字。
 *
 * 为什么需要它：Azure 的 `recognizing` 事件是成簇到达的（实测句中每 200~600ms 一次，
 * 句与句之间空 1s 以上），而且 `final` 会覆盖已显示的 `interim`（大小写、标点、
 * 分词都可能变）。直接把最新文本塞进 DOM，用户看到的就是「一顿一顿 + 读过的字又变一下」。
 *
 * 三条规则：
 * 1. 追加：按「剩余量 × 一帧时长 / 时间常数」出字。积压多则快、少则慢，
 *    每帧不足一个字时用 carry 把零头带到下一帧，不会退回「32ms 吐完再冻住」。
 * 2. 修正：一次性落到目标文本。补词/改标点/改词序都属于这一类——
 *    逐字重打会让已读过的词先消失再出现，那比直接替换更刺眼。
 * 3. 已定稿（settled）的部分直接落屏：那是服务端确认过的事实，不表演成打字。
 *
 * 视角统一：本文件对外用 UTF-16 码元（与 string.slice / DOM 一致），
 * 内部推进全部按码点，避免把代理对（emoji）切成半个。
 */

/** 一阶时间常数：稳态滞后约为「到达速率 × 时间常数」，默认 350ms。 */
const DEFAULT_MAX_LATENCY_MS = 350
/** 一帧最多新增几个码点，防止长文本一次性闪出。 */
const DEFAULT_MAX_STEP = 6
/** 单帧参与计时的上限：后台恢复时不要一次倾倒。 */
const MAX_FRAME_MS = 250

export interface DraftFrameOptions {
  /** 一阶时间常数（ms），积压按 e^(-t/τ) 衰减。 */
  maxLatencyMs?: number
  /** 一帧最多新增几个码点。 */
  maxStepPerFrame?: number
  /** 目标文本中已定稿的码点数（前缀），这部分直接落屏。 */
  settled?: number
  /** 上一帧没花完的零头（码点，0~1），由调用方保存并回传。 */
  carry?: number
}

export interface DraftFrame {
  /** 这一帧要显示的文本。 */
  text: string
  /** 是否已经推进到目标文本（调用方据此停表）。 */
  done: boolean
  /** 本帧没花完的零头，下一帧继续用。 */
  carry: number
}

function sanitize(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** UTF-16 下标换算成码点下标，并保证不把代理对切成半个。 */
export function utf16ToCodePoints(text: string, units: number): number {
  const safe = Number.isFinite(units) ? Math.max(0, Math.min(Math.trunc(units), text.length)) : 0
  if (safe > 0 && safe < text.length) {
    const prev = text.charCodeAt(safe - 1)
    const next = text.charCodeAt(safe)
    if (prev >= 0xd800 && prev <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      return Array.from(text.slice(0, safe - 1)).length
    }
  }
  return Array.from(text.slice(0, safe)).length
}

/**
 * 忽略大小写的公共前缀长度（码点数）。
 * ASR 定稿常常只是把 i 改成 I、把逗号改成句号；这种差异不该让整段字重新出。
 */
export function commonPrefixLen(a: string, b: string): number {
  const left = Array.from(a)
  const right = Array.from(b)
  const n = Math.min(left.length, right.length)
  let i = 0
  while (i < n && left[i].toLowerCase() === right[i].toLowerCase()) i++
  return i
}

/** 未定稿尾词的上限（码点）：没有定稿信号时，最多只把最后这么多字标成"还在变"。 */
export const DRAFT_TAIL_MAX = 18

const SENTENCE_END = /[.!?。！？…]/

/**
 * 草稿的完整状态：一段连续文本 + 其中有多少字符已经被识别器定稿。
 *
 * 两者必须一起产生、一起更新：分开算就会出现「文本已经是新的一句、定稿长度还是旧的」
 * 那一帧，尾词边界会切在错误的字上。
 */
export interface DraftState {
  text: string
  /** 已定稿部分的长度（UTF-16 码元，与 text.slice 同口径）。0 = 已知一个都没定稿。 */
  confirmedChars: number
}

/**
 * 把「已定稿的句子」和「正在判定的半句」拼成一段连续草稿。
 *
 * 单空格连接是安全的：ASR 的 final/interim 都不带首尾空格，空串也不会留下多余分隔。
 * 定稿长度取"已定稿句子的长度"，因此它必然落在显示文本的前缀里——
 * 拼接用的就是这个前缀，不另外算一遍。
 */
export function composeDraft(committed: string, draft: string): DraftState {
  const settled = committed.trim()
  const pending = draft.trim()
  if (!settled) return { text: pending, confirmedChars: 0 }
  if (!pending) return { text: settled, confirmedChars: settled.length }
  return { text: settled + ' ' + pending, confirmedChars: settled.length }
}

/**
 * 把 UTF-16 边界换算成码点下标，并保证不把代理对（emoji）切成半个。
 * 边界落在高低代理之间时，整个代理对归尾词——宁可少标一个"已定稿"，也不画出半个字符。
 */
function toCodePointBoundary(text: string, confirmedChars: number): number {
  return utf16ToCodePoints(text, confirmedChars)
}

/**
 * 切成 [稳定前缀, 未定稿尾词]。
 *
 * @param confirmedChars 已定稿长度（UTF-16）；`undefined` 表示这条链路没有定稿信号，
 *   退回「句末标点 / 尾部 18 字」的启发式（只有浏览器原生 SpeechRecognition 走这里）。
 *   **`0` 是有效值**：表示"一个字符都还没定稿"，此时整段都是尾词——不能按真值判断，
 *   否则会退回启发式，把整句都标成稳定。
 */
export function splitDraftTail(text: string, confirmedChars?: number): [string, string] {
  const chars = Array.from(text)
  if (chars.length === 0) return ['', '']

  if (confirmedChars !== undefined) {
    // 有服务端事实就精确切：不加 18 字上限、不对齐词边界。
    // 往词首回退会把已定稿的字重新标灰，往词尾前进会把没定稿的字标成稳定，两者都是说谎。
    const cut = toCodePointBoundary(text, confirmedChars)
    return [chars.slice(0, cut).join(''), chars.slice(cut).join('')]
  }

  // 已以句末标点收尾：这一句不会再变，整段都算稳定前缀。
  if (SENTENCE_END.test(chars[chars.length - 1])) return [text, '']
  const limit = Math.max(0, chars.length - DRAFT_TAIL_MAX)
  let cut = chars.length
  for (let i = chars.length - 1; i > limit; i--) {
    if (/\s/.test(chars[i])) {
      cut = i + 1
      break
    }
  }
  // 中文没有空格：找不到词边界时只把最后 8 个字标成未定稿
  if (cut === chars.length) cut = Math.max(limit, chars.length - 8)
  return [chars.slice(0, cut).join(''), chars.slice(cut).join('')]
}

/**
 * 画面上的下一帧。
 *
 * 追加分支按比例出字；修正分支原子落屏；已定稿前缀直接出现。
 * 无定时器、无 React：dt 与 carry 由调用方给，纯函数可测。
 */
export function advanceDraft(
  shown: string,
  target: string,
  elapsedMs: number,
  options: DraftFrameOptions = {},
): DraftFrame {
  if (shown === target) return { text: target, done: true, carry: 0 }

  const tau = Math.max(50, Math.min(2000, sanitize(options.maxLatencyMs, DEFAULT_MAX_LATENCY_MS)))
  const maxStep = Math.max(1, Math.trunc(sanitize(options.maxStepPerFrame, DEFAULT_MAX_STEP)))
  const carry = Math.max(0, Math.min(1, sanitize(options.carry, 0)))

  const shownChars = Array.from(shown)
  const targetChars = Array.from(target)
  const base = Math.min(commonPrefixLen(shown, target), shownChars.length)

  // 修正：一次性换掉整段。这类差异是"旧结果错了"（补冠词、补标点、改词序），不是"还没说完"。
  // 截尾再逐字重打会让已经读过的词消失一两帧——那正是回改闪烁本身。
  if (base < shownChars.length) return { text: target, done: true, carry: 0 }

  // 已定稿前缀直接落屏：服务端已经确认的事实，不表演成打字。
  const settled = Math.max(0, Math.trunc(sanitize(options.settled, 0)))
  const floor = Math.max(base, Math.min(settled, targetChars.length))
  const remaining = targetChars.length - floor
  if (remaining === 0) return { text: target, done: true, carry: 0 }

  const dt = Math.max(0, Math.min(MAX_FRAME_MS, sanitize(elapsedMs, 0)))
  if (dt <= 0) return { text: shown, done: false, carry }

  const raw = (remaining * dt) / tau + carry
  const budget = Math.floor(raw)
  const step = Math.min(budget, maxStep, remaining)
  if (step <= 0) {
    // 没有预算时，已定稿前缀仍要落屏：那是事实，不该等"攒够一个字"。
    const settledText = targetChars.slice(0, floor).join('')
    return { text: settledText, done: false, carry: raw }
  }

  const text = targetChars.slice(0, floor + step).join('')
  const done = floor + step >= targetChars.length
  // 被 maxStep 截断的额度不再累积，否则会越攒越大、下次一口气突进。
  const nextCarry = done ? 0 : Math.min(1, raw - step)
  return { text, done, carry: nextCarry }
}
