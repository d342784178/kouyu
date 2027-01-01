'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { motion } from 'framer-motion'
import ActionDock from '@/components/ui/ActionDock'
import Chip from '@/components/ui/Chip'
import Icon from '@/components/ui/Icon'
import InkPill from '@/components/ui/InkPill'
import Paper from '@/components/ui/Paper'
import SectionHead from '@/components/ui/SectionHead'
import { RoleSelectionViewProps, DifficultyLevel } from './types'

/**
 * 难度三档的文案表。
 *
 * 改造前每个档位还各带一套 color/bg（三档全是余烬橙，等于没有区分），
 * 选中态靠「橙色描边 + 浅底」。Dawn 里选中只有一档——墨色；
 * 余烬橙留给「现在正在发生」，不用来表达「我选了哪个」。
 */
/**
 * 角色选择视图（只负责呈现，选中/确认的真源仍在页面）。
 *
 * 改造前后对比：整屏是一张浅底 + 五张纯白卡（目标 / 角色 / 难度 / 要点 / 语音），
 * 每张卡各自写一遍圆角 + 边框 + 阴影，头部是一条橙紫渐变横幅。
 * 现在按 Dawn 的层级重排：分析结论排一张纸面卡（结论 + 目标同一张，用发丝线分段），
 * 其余四段用区段标题 + 留白组织，角色卡是唯一的可点卡片，底部只有一个墨色胶囊。
 */
export default function RoleSelectionView({
  questionAnalysis,
  selectedRole,
  difficultyLevel,
  voiceEnabled,
  error,
  sceneName,
  onSelectRole,
  onSelectDifficulty,
  onToggleVoice,
  onConfirm,
  onClearError
}: RoleSelectionViewProps) { const __t = useAutoT();
  if (!questionAnalysis) return null

  const { sceneType, sceneDescription, userRoles, dialogueGoal, suggestedTopics } = questionAnalysis
  // Labels depend on the active locale, so they live inside the component.
  const DIFFICULTY_OPTIONS: { key: DifficultyLevel; label: string; desc: string }[] = [
    { key: 'easy', label: __t("a_efb6ecddd347"), desc: __t("a_79206dc91c56") },
    { key: 'medium', label: __t("a_8beedd9bb9fe"), desc: __t("a_f385b7c092f5") },
    { key: 'hard', label: __t("a_9294c931e171"), desc: __t("a_45479bea7a09") },
  ]

  return (
    <div className="w-full px-5 pt-1 pb-[132px]">
      {/* 分析结论 + 对话目标：同一张纸面卡，两段之间只有一条发丝线 */}
      <Paper pad="none" className="overflow-hidden">
        <div className="px-4 pb-3.5 pt-4">
          <div className="flex items-center justify-between gap-3">
            {/* 「分析完成」是状态而不是「正在发生」，所以用纸面 chip；余烬橙留给当前角色 */}
            <Chip tone="done">
              <Icon name="check" size={11} strokeWidth={2} />
              {__t("a_a0c6deeb50ab")}</Chip>
            <span className="truncate text-[10.5px] text-faint">{sceneType}</span>
          </div>
          <h2 className="serif mt-[9px] text-[19px] leading-[1.2] tracking-[-0.2px] text-ink">{sceneName}</h2>
          {sceneDescription ? (
            <p className="mt-[5px] line-clamp-2 text-[11px] leading-[1.5] text-muted">{sceneDescription}</p>
          ) : null}
        </div>
        <div className="border-t border-[var(--hairline)] px-4 py-3">
          {/* 原型 .analysis-goal：标签 10px 淡色、正文 11.5/1.5 */}
          <span className="text-[10px] text-faint">{__t("a_34f7240da6e1")}</span>
          <p className="mt-[3px] text-[11.5px] leading-[1.5] text-body">{dialogueGoal}</p>
        </div>
      </Paper>

      {/* 角色：整屏唯一的可点卡片组，选中 = 墨色描边 + 右下角墨色勾点 */}
      <SectionHead
        title={__t("a_d0bbfb6a9981")}
        meta={userRoles.length > 1 ? __t("a_60930bc026c0", userRoles.length) : undefined}
        className="mt-6"
      />
      <div className="space-y-2.5">
        {userRoles.map((role) => {
          const isSelected = selectedRole === role.id
          return (
            <Paper
              key={role.id}
              pad="none"
              className={
                'card-press relative ' +
                (isSelected
                  ? // 原型用「暖染」表达选中：从浅桃色渐变回纸白，不用描边框。
                    // 用 arbitrary background-image 叠在 .paper 的底色上，不去改 Paper 的 props 面。
                    'bg-[linear-gradient(180deg,var(--peach-tint),var(--card)_62%)] ring-[1.5px] ring-inset ring-[var(--tick-read)]'
                  : 'border border-[var(--hairline)]')
              }
            >
              <button
                type="button"
                onClick={() => {
                  onSelectRole(role.id)
                  onClearError?.()
                }}
                aria-pressed={isSelected}
                className="flex w-full items-center gap-3 p-[15px] text-left"
              >
                <span
                  aria-hidden
                  className="serif flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full text-[18px] leading-none text-[#6B4A34]" style={{ background: 'linear-gradient(160deg, var(--peach-soft), var(--haze-mist))' }}
                >
                  {role.emoji}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="serif truncate text-[16px] leading-[1.2] tracking-[-0.15px] text-ink">
                      {role.name}
                    </span>
                    <span className="ml-1.5 rounded-[4px] bg-[var(--chip)] px-[5px] py-px text-[9px] font-semibold tracking-[0.02em] text-muted">{__t("a_c3dffa83c322")}</span>
                  </span>
                  <span className="mt-[3px] block truncate text-[10.5px] leading-[1.45] text-muted">
                    {role.description}
                  </span>
                </span>
                {/* 原型每张角色卡右侧都有一枚 chevron（#i-chev），选中态只靠底色+描边区分，
                    不再额外画勾点——两套选中语义叠在一起反而认不出「还能点」 */}
                <Icon name="chevron-right" size={16} className="shrink-0 text-faint" />
              </button>
            </Paper>
          )
        })}
      </div>

      {/* 难度：三档并排，选中 = 墨色实心（与 Chip 的选中态同一语义） */}
      <SectionHead title={__t("a_98e1168b782e")} className="mt-6" />
      <div className="grid grid-cols-3 gap-2">
        {DIFFICULTY_OPTIONS.map((option) => {
          const isActive = difficultyLevel === option.key
          return (
            <button
              key={option.key}
              type="button"
              onClick={() => onSelectDifficulty(option.key)}
              aria-pressed={isActive}
              className={
                'rounded-[14px] px-2 py-[9px] text-center transition-colors ' +
                (isActive
                  ? 'bg-[var(--ink)] text-[var(--on-ink)]'
                  : 'bg-[var(--chip)] text-body')
              }
            >
              <span className="block text-[11px] font-semibold leading-[1.3]">{option.label}</span>
              <span
                className={
                  'mt-1 block text-[9px] leading-[1.45] ' +
                  (isActive ? 'text-on-ink/[0.72]' : 'text-muted')
                }
              >
                {option.desc}
              </span>
            </button>
          )
        })}
      </div>

      {/* 练习要点：只读标签，用默认 paper chip */}
      {suggestedTopics && suggestedTopics.length > 0 && (
        <>
          <SectionHead title={__t("a_5ccae888d7f4")} className="mt-6" />
          <div className="flex flex-wrap gap-1.5">
            {suggestedTopics.map((topic) => (
              <Chip key={topic}>{topic}</Chip>
            ))}
          </div>
        </>
      )}

      {/* 语音开关：设置项不是「当前」，所以开态是墨色而不是余烬橙 */}
      <Paper pad="none" className="mt-6 border border-[var(--hairline)]">
        <div className="flex items-center justify-between px-4 py-3">
          <span className="flex items-center gap-2 text-[12px] text-body">
            <Icon name="speaker" size={16} className="text-muted" />
            {__t("a_5f3c22dd44b0")}</span>
          <button
            type="button"
            role="switch"
            aria-checked={voiceEnabled}
            aria-label={__t("a_5f3c22dd44b0")}
            onClick={onToggleVoice}
            className={
              'relative h-6 w-10 shrink-0 rounded-full transition-colors ' +
              (voiceEnabled ? 'bg-[var(--ink)]' : 'bg-[var(--line-strong)]')
            }
          >
            <motion.span
              className="absolute top-[3px] h-[18px] w-[18px] rounded-full bg-[var(--card)] shadow-paper"
              animate={{ left: voiceEnabled ? 23 : 4 }}
              transition={{ type: 'spring', stiffness: 500, damping: 32 }}
            />
          </button>
        </div>
      </Paper>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-[14px] bg-[var(--err-tint)] px-3 py-2 text-center text-[11.5px] text-[var(--err)]"
        >
          {error}
        </div>
      )}

      {/* 底部：整屏唯一的墨色胶囊。固定在视口底部之上，滚动时也一直在 */}
      <ActionDock>
        <InkPill wide onClick={onConfirm}>
          {__t("a_23c0665c705c")}</InkPill>
      </ActionDock>
    </div>
  )
}
