/**
 * 草稿文本的逐字推进：把 ASR 离散到达的局部结果，铺成连续出字。
 *
 * 为什么需要它：Azure 的 `recognizing` 事件是成簇到达的（实测句中每 200~600ms 一次，
 * 句与句之间空 1s 以上），而且 `final` 会覆盖已显示的 `interim`（大小写、标点、
 * 分词都可能变）。直接把最新文本塞进 DOM，用户看到的就是「一顿一顿 + 读过的字又变一下」。
 *
 * 两条规则：
 * 1. 追加：从当前已显示的文本往前推 n 个字（n 随积压量放大，最多 maxStep），保证「追得上」。
 * 2. 修正：一次性落到目标文本。补词/改标点/改词序都属于这一类——
 *    逐字重打会让已读过的词先消失再出现，那比直接替换更刺眼。
 * 3. 只有"追加"（目标以已显示文本为前缀，忽略大小写）才逐字推进。
 *
 * 纯函数：没有定时器、没有 React，节奏由调用方给。
 */

export interface DraftFrameOptions {
  /** 一帧最多推进几个字。 */
  maxStep: number
  /** 积压时希望在几帧内追上（决定 n 放大的上限）。 */
  catchupTicks: number
}

export interface DraftFrame {
  /** 这一帧要显示的文本。 */
  text: string
  /** 是否已经推进到目标文本（调用方据此停表）。 */
  done: boolean
}

/**
 * 忽略大小写的公共前缀长度。
 * ASR 定稿常常只是把 i 改成 I、把逗号改成句号；这种差异不该让整段字重新出。
 */
export function commonPrefixLen(a: string, b: string): number {
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && a[i].toLowerCase() === b[i].toLowerCase()) i++
  return i
}

/**
 * 画面上的下一帧。
 *
 * 追加和回改走同一条路径：都从公共前缀往后推步长。
 * 这样回改是一帧换掉旧尾巴，而不是「先退到前缀（这一帧整段变短/消失），再逐字重打」——
 * 后者在肉眼上就是一次闪烁，也是 C（回改闪烁）真正要消灭的东西。
 */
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
  const units = Number.isFinite(confirmedChars)
    ? Math.max(0, Math.min(Math.trunc(confirmedChars), text.length))
    : 0
  if (units > 0 && units < text.length) {
    const prev = text.charCodeAt(units - 1)
    const next = text.charCodeAt(units)
    const isPair = prev >= 0xd800 && prev <= 0xdbff && next >= 0xdc00 && next <= 0xdfff
    if (isPair) return Array.from(text.slice(0, units - 1)).length
  }
  return Array.from(text.slice(0, units)).length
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

export function nextDraftFrame(shown: string, target: string, opts: DraftFrameOptions): DraftFrame {
  if (shown === target) return { text: shown, done: true }

  const maxStep = Math.max(1, Math.floor(opts.maxStep))
  const catchupTicks = Math.max(1, Math.floor(opts.catchupTicks))

  const base = Math.min(commonPrefixLen(shown, target), shown.length)

  // 修正：一次性换掉整段。这类差异是"旧结果错了"（补冠词、补标点、改词序），不是"还没说完"。
  // 截尾再逐字重打会让已经读过的词消失一两帧——那正是回改闪烁本身。
  // 追加才做动画，修正就直接落屏：语义上诚实，观感上没有"消失-重打"。
  if (base < shown.length) return { text: target, done: true }

  const backlog = target.length - base
  const step = Math.min(maxStep, Math.max(1, Math.ceil(backlog / catchupTicks)))
  const text = target.slice(0, base + step)
  return { text, done: text === target }
}
