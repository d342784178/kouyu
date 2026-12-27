/**
 * 字典翻译的纯函数（L0）。
 *
 * 为什么单独成文件而不是写在 hooks 里：
 * 1. 回退链（目标语言到中文再到 key）是唯一需要被单测覆盖的逻辑，钩子里测不了；
 * 2. key 回退必须是**最后一道渲染保护**，任何地方改它都会影响全站文案，
 *    集中在一处、有测试，才敢改。
 */
import type { DictionaryEntry, DictionaryLang, DictionaryMap, DictionaryType } from './types'

/** 已告警的 key：生产环境每个 key 只报一次，避免刷屏；开发环境每次都报 */
const warned = new Set<string>()

function warnMissing(type: DictionaryType, key: string, reason: string) {
  const id = type + ':' + key
  if (process.env.NODE_ENV !== 'production') {
    console.warn('[dictionary] ' + reason + ' -> ' + id)
    return
  }
  if (warned.has(id)) return
  warned.add(id)
  console.warn('[dictionary] ' + reason + ' -> ' + id)
}

/**
 * 解析一条展示文案。
 *
 * 顺序：目标语言列，中文列，key 本身。
 * 返回 key 说明字典里根本没有这个 key（或整份字典没加载上），这是数据缺陷，
 * 必须留痕迹——静默返回空串会让页面看起来像"设计如此"，排查时无从下手。
 */
export function translate(
  maps: Partial<Record<DictionaryType, DictionaryMap>>,
  type: DictionaryType,
  key: string,
  lang: DictionaryLang = 'zh'
): string {
  if (!key) return ''
  const entry: DictionaryEntry | undefined = maps[type]?.[key]
  if (!entry) {
    warnMissing(type, key, '字典项缺失')
    return key
  }
  const preferred = lang === 'en' ? entry.en : entry.zh
  if (preferred) return preferred
  if (entry.zh) return entry.zh
  warnMissing(type, key, '字典项无可用文案')
  return key
}
