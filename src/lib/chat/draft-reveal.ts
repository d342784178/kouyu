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
