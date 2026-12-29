/**
 * 词卡视图的解析（L0，纯函数）。
 *
 * 为什么从 useVocabHost 抽出来：回退链的判定规则（主键优先 / 按序取第一个命中 /
 * 三者优先于「继续转圈」）是这条链路里最容易出错、又完全不需要 React 的一段。
 * 留在钩子里只能用「渲染后看效果」验证；抽成纯函数就能在 node 里钉住每条分支。
 */
import type { WordCardView, LocalizedWordEntry } from '@/lib/vocab/types'

export interface ResolveInput {
  /** 用户点的那个词（展示用，回退时也显示它而不是命中词） */
  word: string
  /** 归一化主键 */
  key: string
  /** 分词器算好的回退键，按优先级排列 */
  fallbackKeys: readonly string[]
  /** 读缓存：undefined = 还没查过，null = 查过但没有 */
  get: (key: string) => LocalizedWordEntry | null | undefined
  /** 网络失败的键（与「查过但没有」严格区分） */
  failedKeys: ReadonlySet<string>
}

/**
 * 三条优先关系，顺序不能换：
 * 1. 主键或任一回退键命中 → 立即 ready（命中优先于「其它键还在途」）；
 * 2. 还有键处于「没查过」→ loading（继续转圈）；
 * 3. 剩下的全失败 → error（可重试）；全部查过且都为空 → notfound。
 *
 * 第 2 条为什么必须排在失败之前：主键失败、回退键还没回来时若先判 error，
 * 用户会看到一个「重试」按钮，而实际上回退键马上就会给出释义。
 * 「有在途」与「有失败」不是互斥的两件事，不能写成 sawUnknown && !sawFailure。
 */
export function resolveWordView(input: ResolveInput): WordCardView {
  const chain = [input.key, ...input.fallbackKeys]
  let sawUnknown = false
  let sawFailure = false
  for (const key of chain) {
    if (!key) continue
    const hit = input.get(key)
    if (hit === undefined) {
      if (input.failedKeys.has(key)) sawFailure = true
      else sawUnknown = true
      continue
    }
    if (hit === null) continue
    return { status: 'ready', entry: hit, fallbackFrom: key === input.key ? undefined : key }
  }
  // 顺序不能换：只要有键还没回来，就先等它——失败是可以后补的结论，
  // 而「给它一个重试按钮」会让用户手动打断一次本来会成功的回退。
  if (sawUnknown) return { status: 'loading', word: input.word }
  if (sawFailure) return { status: 'error', word: input.word }
  return { status: 'notfound', word: input.word }
}
