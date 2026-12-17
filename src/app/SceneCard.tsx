'use client'

import Link from 'next/link'
import { motion } from 'framer-motion'
import { useDict } from '@/components/dict/dictionary-context'
import { categoryStyle, difficultyStyle } from '@/lib/dictionary/presentation'

// 定义场景类型
interface Scene {
  id: string
  name: string
  category: string
  description: string
  difficulty: string
  coverImage: string | null
  dialogueCount?: number
  createdAt: string
  updatedAt: string
}

interface SceneCardProps {
  scene: Scene
  index: number
}

// 右箭头图标
function ChevronRightIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m9 18 6-6-6-6" />
    </svg>
  )
}

export default function SceneCard({ scene, index }: SceneCardProps) {
  const { t } = useDict()
  const style = categoryStyle(scene.category)
  const difficultyColor = difficultyStyle(scene.difficulty)
  // 文案只认字典 key：展示层翻译，不在卡片里维护第二份中文映射
  const categoryLabel = t('scene-category', scene.category)
  const difficultyLabel = t('scene-difficulty', scene.difficulty)

  // 计算学习时间
  const learningTime = scene.dialogueCount ? `${scene.dialogueCount * 2}分钟` : '10分钟'

  return (
    <Link href={`/scene/${scene.id}/overview`} className="block">
      <motion.div
        whileTap={{ scale: 0.99 }}
        className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 hover:shadow-md transition-shadow"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <div className={`h-10 w-10 rounded-xl bg-gradient-to-br ${style.gradient} flex items-center justify-center shrink-0`}>
              <span className="text-lg">{style.emoji}</span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-gray-800 text-base truncate">{scene.name}</div>
              <p className="text-xs text-gray-400 mt-0.5 line-clamp-2">{scene.description}</p>
            </div>
          </div>
          <ChevronRightIcon />
        </div>

        <div className="flex items-center gap-2 mt-3">
          <span className="text-xs bg-[#EEF2FF] text-[#4F7CF0] px-2.5 py-1 rounded-full">
            {categoryLabel}
          </span>
          <span className={`text-xs px-2.5 py-1 rounded-full ${difficultyColor}`}>
            {difficultyLabel}
          </span>
          <span className="text-xs bg-gray-100 text-gray-500 px-2.5 py-1 rounded-full">
            {learningTime}
          </span>
        </div>
      </motion.div>
    </Link>
  )
}
