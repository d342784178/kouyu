'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { motion } from 'framer-motion'
import Icon from '@/components/ui/Icon'
import InkPill from '@/components/ui/InkPill'
import { CompletedViewProps } from './types'

/**
 * 对话结束的过渡页。
 *
 * 改造前是「绿色渐变大圆 + 6 颗一直往外飞的绿点 + 橙到橙的渐变主按钮」：
 * 三个高饱和色块同时抢「结束了」这一件事，而绿色在本站表示评分结果，
 * 此刻还没有任何分数。Dawn 只留一个墨色勾（完成是状态，不是得分），
 * 主行动收成一颗墨色胶囊，其余交给留白。
 */
export default function CompletedView({
  currentRound,
  onViewAnalysis
}: CompletedViewProps) { const __t = useAutoT();
  return (
    <motion.div
      className="flex min-h-[60vh] flex-1 flex-col items-center justify-center px-5"
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.35 }}
    >
      {/* 完成圆：浅 chip 底 + 纸面内圈 + 墨色勾，靠层次而不是靠颜色 */}
      <motion.div
        className="relative flex h-[104px] w-[104px] items-center justify-center rounded-full bg-[var(--chip)]"
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 200, damping: 22 }}
      >
        <span className="flex h-[76px] w-[76px] items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--card)] text-[var(--ink)] shadow-paper">
          <Icon name="check" size={34} strokeWidth={2.1} />
        </span>
      </motion.div>

      <motion.h3
        className="serif mt-7 text-[24px] leading-[1.2] tracking-[-0.4px] text-[var(--ink)]"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2 }}
      >
        {__t("a_506368a16f3d")}</motion.h3>

      <motion.p
        className="mt-2 max-w-[300px] text-center text-[12.5px] leading-[1.6] text-[var(--muted)]"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.28 }}
      >
        {__t("a_520e3a936e0b")}{currentRound} {__t("a_985fd572a852")}</motion.p>

      <motion.div
        className="mt-7"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.36 }}
      >
        <InkPill onClick={onViewAnalysis}>{__t("a_abea7ff8db0e")}</InkPill>
      </motion.div>
    </motion.div>
  )
}
