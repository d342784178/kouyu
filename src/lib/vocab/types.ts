/**
 * 单词功能的共享类型（L0，无 React、无 window、无 IO）。
 *
 * 这些类型同时被三处消费：API 路由的响应体、useWordLookup / useVocabBook 的返回值、
 * WordCard / ClickableSentence 的 props。放在 L0 而不是散在各层，是为了让
 * 「词条长什么样」只有一份定义——否则改一个字段要顺着三层改三遍，漏一处就是运行时 undefined。
 */

/** 例句来源：词库自带 / 场景原句 / AI 生成 */
export type WordExampleFrom = 'dict' | 'scene' | 'ai'

/**
 * Canonical example as stored in `vocabulary.examples`: English only, with a
 * stable id used to attach locale overlays. Never add a support-language field here.
 */
export interface CanonicalWordExample {
  id: string
  en: string
  from: WordExampleFrom
}

/** Localized example returned to the UI. `translation` is empty for target-language support. */
export interface WordExample {
  en: string
  translation: string
  from: WordExampleFrom
}

/** 词条来源：ECDICT 词库 / AI 现场释义 / 人工补录 */
export type WordEntrySource = 'ecdict' | 'ai' | 'manual'

/**
 * Canonical (language-neutral) dictionary entry. English lexical content is
 * shared by every learner; support-language explanations live only in views/overlays.
 */
export interface CanonicalWordEntry {
  id: string
  word: string
  type: 'word' | 'phrase'
  phonetic: string | null
  phoneticUs: string | null
  definition: string | null
  examples: CanonicalWordExample[]
  frequency: number
  bnc: number
  tags: string[]
  isIelts: boolean
  collins: number | null
  oxford: boolean
  exchange: string | null
  source: WordEntrySource
}

/**
 * 一个按当前 locale 本地化后的词条（API/UI 读取视图）。
 *
 * id 是归一化键（ECDICT 的 sw），不是数据库自增 id——分词器算出的 lookupKey
 * 直接就是它，中间不需要任何映射。
 */
export interface LocalizedWordEntry {
  id: string
  word: string
  type: 'word' | 'phrase'
  /** 英式音标 */
  phonetic: string | null
  /** 美式音标（ECDICT 无此列，目前为 null，留给 TTS/后续补） */
  phoneticUs: string | null
  /** Displayed explanation in the learner's support language; validated English fallback allowed. */
  meaning: string | null
  /** Canonical English definition; never overwritten by a localized explanation. */
  definition: string | null
  examples: WordExample[]
  /** ECDICT frq 词频排名（越小越常用） */
  frequency: number
  /** BNC 词频排名（越小越常用） */
  bnc: number
  tags: string[]
  isIelts: boolean
  /** 柯林斯星级 1-5 */
  collins: number | null
  oxford: boolean
  /** 词形变换，如 "s:reservations" */
  exchange: string | null
  source: WordEntrySource
}

/** @deprecated Use LocalizedWordEntry at read/UI boundaries and CanonicalWordEntry at storage boundaries. */
export type WordEntry = LocalizedWordEntry

/**
 * 词卡的四种状态（判别联合，不用 state + entry 两个字段）。
 *
 * 为什么住在 L0 而不是 components：L1 的 useVocabHost 要推导这个视图，
 * 而 L1 不得依赖 L2——类型留在 WordCard 里就等于让钩子认识组件的内部形状，
 * 换一个抽屉就得改钩子。同理，判别联合让 status='ready' 且 entry=null
 * 这种矛盾组合在类型层不可表达。
 */
export type WordCardView =
  | { status: 'loading'; word: string }
  | {
      status: 'ready'
      entry: LocalizedWordEntry
      /** 主键查不到、按 fallbackKeys 回退命中时，命中的那个 key（词卡上标注「按 X 回退」） */
      fallbackFrom?: string
    }
  | { status: 'notfound'; word: string }
  | { status: 'error'; word: string }

/** 一次查词的目标：主键 + 备选键（缩写/连字符的拆解形式），按优先级排列 */
export interface LookupTarget {
  key: string
  fallbackKeys?: string[]
}

/**
 * 收藏结果三态。
 *
 * 为什么需要 'skipped' 而不是用异常表达：`UNKNOWN_WORD` 是**业务可解释**的失败
 * （这个词不在词库、什么都没写），它和「网络失败」在界面上的处置完全不同——
 * 前者要提示「该词未收录，已跳过」且不回滚重试按钮，后者要回滚并允许重试。
 * 用同一个 throw 表达两者，调用方只能靠字符串猜，最终必然一律当成功或一律当失败。
 */
export type AddOutcome = 'created' | 'existed' | 'skipped'

/** 复习册条目（列表页一条 = 词条 + 收藏元信息） */
export interface VocabBookItem {
  sw: string
  word: string
  phonetic: string | null
  /** Displayed explanation for this locale (English fallback when no validated overlay exists). */
  meaning: string | null
  isIelts: boolean
  /** 来源场景 id，可空。撤销「移出」时要原样回传，否则那条收藏的归因永久丢失 */
  sceneId: string | null
  /** 来源场景名（服务端 JOIN scenes 得到），可空 */
  sceneName: string | null
  /** 收藏时的原句 */
  sentence: string | null
  createdAt: string
}

export interface VocabBookStats {
  total: number
  /**
   * SRS 指标。一期未启用调度（due_at 恒 NULL、status 恒 'new'），这两个数结构性为 0，
   * 因此页面暂不渲染它们（见 VocabBookClient 统计卡注释）。
   * 字段留在契约里而不是删掉：SRS 落地时只需改渲染处，不用改接口形状与客户端映射。
   */
  dueToday: number
  mastered: number
  scenes: number
}

/** 查词钩子的对外契约 */
export interface WordLookup {
  /**
   * 缓存版本号：每次缓存发生变化（查到、查空、失败、清空）都会 +1。
   *
   * 为什么必须有这个字段：缓存住在 ref 里，ref 变了不会触发重渲染，
   * 钩子返回的对象本身也是 useMemo 出来的——如果消费方把「由缓存推导出来的视图」
   * 也 memo 起来，依赖里只有这个对象，就永远算不出新值。
   * 表现是「词卡一直转圈，直到你点第二个词才显示第一个词的内容」。
   * 把版本号放进依赖，等于让「缓存变了」这件事有了一个可观察的信号。
   */
  version: number
  /** 批量确保若干词已缓存；只查缺失的 key */
  ensure(targets: LookupTarget[]): Promise<void>
  /** 读缓存：undefined = 未知（未查过），null = 查过但词库没有 */
  get(key: string): LocalizedWordEntry | null | undefined
  loading: boolean
  isPending(key: string): boolean
  /** 网络失败的 key（与「词库没有」严格区分：失败的不能写负缓存） */
  failedKeys: Set<string>
  retry(key: string): Promise<void>
  /** 词库未收录时走 AI 现场释义 */
  explain(word: string, context?: string): Promise<LocalizedWordEntry | null>
  clear(): void
}
