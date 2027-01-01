/**
 * 字典的共享类型（L0，无 React、无 IO）。
 *
 * 为什么住在这里：API 路由、useDictionary（L1）、dictionary-context（L2）、
 * 各页面都在消费同一份形状。放在任何一层都会被别的层反向 import 而破坏分层，
 * 而 L0 谁都可以依赖。
 *
 * 关键边界：**展示文案只存在于数据库 dictionaries 表**，这里只有类型与白名单，
 * 不抄一份中文。抄一份就变成第二个真源——改库不改代码，界面还是旧的。
 */

/** 本系统承认的字典类型。新增类型必须同时改迁移种子与 docs/03-api 的接口说明。 */
export const DICTIONARY_TYPES = ['scene-category', 'scene-difficulty'] as const

export type DictionaryType = (typeof DICTIONARY_TYPES)[number]

/**
 * 场景分类 key。
 *
 * 与 topics.category / scenes.category 同域（迁移前已核验：两表都是同一组 6 个中文值）。
 * 值的权威来源是 dictionaries 表；这里的联合类型只防手滑，不承载文案。
 */
export const CATEGORY_KEYS = ['travel', 'food', 'shop', 'service', 'transit', 'social'] as const

export type CategoryKey = (typeof CATEGORY_KEYS)[number]

/** 场景难度 key。注意与语音练习的 easy/medium/hard、短语难度是不同语义，不要混用。 */
export const SCENE_DIFFICULTY_KEYS = ['beginner', 'intermediate', 'advanced'] as const

export type SceneDifficultyKey = (typeof SCENE_DIFFICULTY_KEYS)[number]

/** A localized dictionary entry. `label` is already resolved for the request locale. */
export interface DictionaryEntry {
  type: DictionaryType
  key: string
  label: string
  sortOrder: number
  extra: Record<string, unknown>
}

/** 同一 type 下 key 到条目的映射 */
export type DictionaryMap = Record<string, DictionaryEntry>

/** 全量字典快照：type 到条目表 */
export type DictionarySnapshot = Record<DictionaryType, DictionaryMap>

/** 展示语言即当前界面 locale；字典项本身已按 locale 合并，不再接受独立的 zh/en 开关。 */
export type DictionaryLang = import('@/i18n/locales').AppLocale

/** 取数状态。loading 只出现在客户端重试期间；服务端预取让首帧就是 ready */
export type DictionaryStatus = 'loading' | 'ready' | 'error'

/**
 * 字典钩子/上下文的对外契约（L0）。
 *
 * L1 useDictionary 与 L2 dictionary-context 都 import 这里，不各自手抄同形接口；
 * L2 不依赖 L1，L0 又不依赖 React。
 */
export interface DictionaryValue {
  status: DictionaryStatus
  /** 失败原因（给人看的）；ready 时为 null */
  error: string | null
  /** 全量快照：type 到 key 到条目 */
  snapshot: DictionarySnapshot
  /** 当前语言的展示文案；查不到时返回 key 并告警（最后一道渲染保护） */
  t: (type: DictionaryType, key: string) => string
  /** 重新拉取全部字典（失败横幅上的重试用） */
  retry: () => void
}

/** 判断字符串是否是合法字典类型（API 的 ?type= 白名单校验用） */
export function isDictionaryType(value: string | null | undefined): value is DictionaryType {
  return !!value && (DICTIONARY_TYPES as readonly string[]).includes(value)
}

/** 判断是否是合法分类 key */
export function isCategoryKey(value: string | null | undefined): value is CategoryKey {
  return !!value && (CATEGORY_KEYS as readonly string[]).includes(value)
}

/** 判断是否是合法场景难度 key */
export function isSceneDifficultyKey(value: string | null | undefined): value is SceneDifficultyKey {
  return !!value && (SCENE_DIFFICULTY_KEYS as readonly string[]).includes(value)
}
