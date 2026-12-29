'use client'

import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { useDict } from '@/components/dict/dictionary-context'
import { resolveTopicCover } from '@/lib/scene-learning/topic-cover'
import Icon from '@/components/ui/Icon'

/**
 * 推荐场景行（首页「推荐场景」用）。
 *
 * 与改造前的两点结构性差别：
 * 1. 左侧从「分类渐变 + emoji」换成真实封面：封面是数据属性
 *    （resolveTopicCover 已定义唯一的兜底链），不由卡片自己再决定一次。
 * 2. 三个标签从彩色圆角 pill 收成 Dawn 的行内小标签（.tag）：类别与时长是中性信息，
 *    只有难度用余烬浅底——一屏里的高亮色要留给「现在」。
 */

interface Scene {
  id: string
  name: string
  category: string
  description: string
  difficulty: string
  duration?: number
  coverImage?: string | null
  topicId?: string | null
  dialogueCount?: number
}

interface SceneCardProps {
  scene: Scene
}

/**
 * 场景 id 形如 `food.cafe.1`，主题 id 是前两段（`food.cafe`）。
 * 主题封面表按主题 id 索引，所以这里必须截断——否则永远落到分类兜底图，
 * 三个推荐位就是三张一样的图。
 */
function topicIdOf(scene: Scene): string {
  if (scene.topicId) return scene.topicId
  const parts = scene.id.split('.')
  return parts.length >= 3 ? parts.slice(0, 2).join('.') : scene.id
}

export default function SceneCard({ scene }: SceneCardProps) {
  const { t } = useDict()
  const tc = useTranslations('common')
  // 文案只认字典 key：展示层翻译，不在卡片里维护第二份中文映射
  const categoryLabel = t('scene-category', scene.category)
  const difficultyLabel = t('scene-difficulty', scene.difficulty)
  const cover = resolveTopicCover({
    id: topicIdOf(scene),
    category: scene.category,
    coverImage: scene.coverImage,
  })
  const minutes = scene.duration ?? (scene.dialogueCount ? scene.dialogueCount * 2 : null)

  return (
    <Link href={`/scene/${scene.id}/overview`} className="block">
      <div
        className="card-press grid grid-cols-[50px_1fr_12px] items-center gap-[11px] rounded-[18px] bg-card px-3 py-[10px] shadow-paper"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={cover}
          alt=""
          loading="lazy"
          className="h-[50px] w-[50px] rounded-[14px] object-cover"
          style={{ filter: 'saturate(.95) sepia(.04)' }}
        />
        <div className="min-w-0">
          <h3 className="truncate text-[12.5px] font-semibold leading-[1.35] tracking-[0.01em] text-ink">
            {scene.name}
          </h3>
          <p className="mt-[3px] line-clamp-2 text-[10.5px] leading-[1.45] text-muted">
            {scene.description}
          </p>
          <div className="mt-[5px] flex gap-1">
            <span className="tag">{categoryLabel}</span>
            <span className="tag tag--ember">{difficultyLabel}</span>
            {minutes ? <span className="tag">{tc('minutes', { count: minutes })}</span> : null}
          </div>
        </div>
        <Icon name="chevron-right" size={12} className="text-faint" />
      </div>
    </Link>
  )
}
