/**
 * 分类/难度的渲染外衣（L0，纯数据）。
 *
 * 为什么需要它：emoji、Tailwind 渐变、标签底色这些是"给前端看的"，不是业务事实。
 * 它们一旦和展示点各写一份，就会出现 SceneCard 认一种分类写法、列表页认另一种——
 * 这正是迁移前 4 套分类值域的成因之一。现在统一在这里按 key 收口，
 * 数据库只存 key 与展示文案，不掺 Tailwind class。
 *
 * 没命中的 key 一律走兜底：图标默认书本、渐变默认蓝紫、难度灰。兜底不是掩盖问题——
 * 文案侧由 translate() 的 warn 负责暴露缺失。
 */
import type { CategoryKey, SceneDifficultyKey } from './types'

export interface CategoryStyle {
  emoji: string
  /** Tailwind 渐变（仅 SceneCard 的图标底） */
  gradient: string
  /** 列表页 tab / 卡片底色的纯色与浅色 */
  color: string
  bgColor: string
}

const CATEGORY_STYLES: Record<CategoryKey, CategoryStyle> = {
  travel: { emoji: '✈️', gradient: 'from-[var(--ok)] to-[var(--ok)]', color: 'var(--ok)', bgColor: 'var(--ok-tint)' },
  food: { emoji: '🍽️', gradient: 'from-[var(--ember)] to-[var(--ember)]', color: 'var(--ember)', bgColor: 'var(--peach-tint)' },
  shop: { emoji: '🛒', gradient: 'from-[var(--ember)] to-[var(--peach-soft)]', color: 'var(--ember)', bgColor: 'var(--err-tint)' },
  service: { emoji: '🏛️', gradient: 'from-[var(--ember)] to-[var(--ember-ink)]', color: 'var(--ember)', bgColor: 'var(--chip)' },
  transit: { emoji: '🚇', gradient: 'from-[var(--ember)] to-[var(--ember)]', color: 'var(--ember)', bgColor: 'var(--chip)' },
  social: { emoji: '💬', gradient: 'from-[var(--ember-ink)] to-[var(--ember)]', color: 'var(--ember-ink)', bgColor: 'var(--chip)' },
}

export const DEFAULT_CATEGORY_STYLE: CategoryStyle = {
  emoji: '📚',
  gradient: 'from-[var(--ember)] to-[var(--ember-ink)]',
  color: 'var(--ember)',
  bgColor: 'var(--chip)',
}

export function categoryStyle(key: string): CategoryStyle {
  return (CATEGORY_STYLES as Record<string, CategoryStyle>)[key] ?? DEFAULT_CATEGORY_STYLE
}

const DIFFICULTY_STYLES: Record<SceneDifficultyKey, string> = {
  beginner: 'bg-green-100 text-green-700',
  intermediate: 'bg-blue-100 text-blue-700',
  advanced: 'bg-red-100 text-red-700',
}

export const DEFAULT_DIFFICULTY_STYLE = 'bg-gray-100 text-gray-600'

export function difficultyStyle(key: string): string {
  return (DIFFICULTY_STYLES as Record<string, string>)[key] ?? DEFAULT_DIFFICULTY_STYLE
}
