/**
 * 场景自主练习配置的派生（L0，纯函数）。
 *
 * 为什么必须派生而不落库：旧实现把配置算出来写进 scenes.practice_content_cache，
 * 于是同一场景存在两套互不相干的内容——sub_scenes 里教的和 AI 练习里聊的不是一回事，
 * 课程内容改了缓存不会跟着变。现在配置完全由已有数据算出来，永远与课程一致。
 *
 * 放在 lib 而不是 route 里：这是一段有业务口径的规则（角色众数怎么取、
 * 开场白从哪来、核心表达取几个），写在 route 里既没法单测，也会被下一个路由复制一份。
 */

import type { VocabularyItem } from '@/lib/db/schema'
import type { TextTranslator } from '@/i18n/translator'
import { translatePracticeEnglish } from '@/lib/i18n/default-practice-translator'

export interface PracticeContentQaInput {
  dialogueMode: string
  triggerText: string
  triggerSpeakerRole: string
}

export interface PracticeContentSubSceneInput {
  name: string
}

export interface PracticeContentRole {
  name: string
  suggest: boolean
  description: string
}

export interface PracticeContent {
  roles: PracticeContentRole[]
  topic: string
  analysis: string
  description: string
  scenario_context: string
  suggested_opening: string
}

export interface PracticeContentSceneInput {
  name: string
  description: string
}

/** 分析里最多列几个核心表达：再多就是词表，不是场景概述 */
const MAX_KEY_WORDS = 8

/**
 * 派生口径（改这里就等于改全站自主练习的规则）：
 * - roles：AI 扮演出现最多的那个对方角色，学习者扮演下一个角色。
 *   取众数而不是"取第一个"是因为少数跨角色的 qa 不该改写人设。
 * - topic / description：场景自身的名与描述。
 * - analysis：环节列表 + 核心表达（qa_pairs.vocabulary 汇总），全部来自库里已有内容。
 * - suggested_opening：优先取第一个「学习者主动提问」的 qa，
 *   这类题的学习者台词本身就是一句可用的开场；没有就留空，不编。
 */
export function buildPracticeContent(
  scene: PracticeContentSceneInput,
  subScenes: PracticeContentSubSceneInput[],
  qaPairs: PracticeContentQaInput[],
  vocabulary: VocabularyItem[] = [],
  t: TextTranslator = translatePracticeEnglish
): PracticeContent {
  const roleCount = new Map<string, number>()
  for (const q of qaPairs) {
    const role = (q.triggerSpeakerRole || '').trim()
    if (role) roleCount.set(role, (roleCount.get(role) ?? 0) + 1)
  }
  const sortedRoles = Array.from(roleCount.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([role]) => role)
  const aiRole = sortedRoles[0] || t('content.defaultAiRole')
  const userRole = sortedRoles[1] || t('content.defaultUserRole')

  // 词汇主真源已从 sub_scenes 迁到 qa_pairs.vocabulary；调用方按出现顺序汇总去重后传入。
  const words = Array.from(
    new Map(vocabulary.filter((v) => v.word?.trim()).map((v) => [v.word.trim().toLowerCase(), v.word.trim()])).values()
  ).slice(0, MAX_KEY_WORDS)
  const subSceneNames = subScenes.map((s) => s.name)
  const separator = t('listSeparator')
  const stages = subSceneNames.join(separator)

  const analysisLines = [
    t(subScenes.length === 1 ? 'content.stageSummaryOne' : 'content.stageSummaryOther', { count: subScenes.length, stages }),
    words.length > 0 ? t('content.keyExpressions', { words: words.join(' / ') }) : '',
    t('content.workThrough'),
  ].filter(Boolean)

  const opening = qaPairs.find((q) => q.dialogueMode === 'user_asks' && q.triggerText)?.triggerText ?? ''

  return {
    roles: [
      {
        name: aiRole,
        suggest: false,
        description: t('content.aiRoleDescription', { role: aiRole, scene: scene.name }),
      },
      {
        name: userRole,
        suggest: true,
        description: t('content.userRoleDescription', { scene: scene.name }),
      },
    ],
    topic: scene.name,
    analysis: analysisLines.join(t('join')),
    description: scene.description,
    scenario_context: t('content.scenarioContext', { description: scene.description, stages }),
    suggested_opening: opening,
  }
}
