import type { QAPair } from '@/types'

/** 示范对话里的一句台词 */
export interface DemoDialogueLine {
  speaker: 'partner' | 'learner'
  en: string
  cn: string
}

/** 一个环节的示范对话（环节 = sub_scene） */
export interface DemoDialogueGroup {
  subSceneId: string
  subSceneName: string
  order: number
  lines: DemoDialogueLine[]
}

/** 派生示范对话所需的子场景最小信息 */
export interface DemoSubSceneInput {
  id: string
  name: string
  order: number
}

/**
 * 把描述性的第三人称旁白转成学习者视角。
 *
 * 课程数据里的 sub_scene.description 是写给编者看的（"旅客向前台确认预订信息"），
 * 大纲要直接展示给学习者，主语得是"你"。只做主语替换，不改写其余内容：
 * 改写会让大纲与真实数据脱节，而这个函数的价值恰恰是"说的就是库里那句"。
 */
export function toSubSceneGoal(description: string): string {
  const trimmed = (description || '').trim()
  if (!trimmed) return ''
  const SUBJECT = /(旅客|顾客|用户|学习者|游客|客人|病人|学生|求职者)/g
  return trimmed
    // 句首主语直接换成「你」，后面的介词/时间词原样保留：顾客入座后 → 你入座后
    .replace(new RegExp('^' + SUBJECT.source), '你')
    // 句中再次出现的主语同样要换（用餐结束，顾客请求结账 → 用餐结束，你请求结账）；
    // 但在「为/给/对/向/帮/接待」后面时它是宾语（为顾客提供菜单），不能换
    .replace(/(?<!为|给|对|向|帮|接待|服务)(旅客|顾客|用户|学习者|游客|客人|病人|学生|求职者)/g, '你')
}

/**
 * 由 qa_pair 派生 scene 级示范对话（设计文档 6.2）。
 *
 * 规则：按 (sub_scene.order, qa.order) 串联；每一对 qa 出两句——
 *  - user_responds：对方说 triggerText，学习者说 followUps[0]；
 *  - user_asks：学习者说 triggerText，对方回应 followUps[0]。
 * 没有 followUps 的 qa 只出对方那句，不编造学习者台词。
 */
export function buildSceneDemoDialogue(
  subScenes: DemoSubSceneInput[],
  qaPairs: Array<Pick<QAPair, 'id' | 'subSceneId' | 'dialogueMode' | 'triggerText' | 'triggerTextCn' | 'followUps' | 'order'>>
): DemoDialogueGroup[] {
  const sorted = [...subScenes].sort((a, b) => a.order - b.order)
  return sorted
    .map((subScene) => {
      const lines: DemoDialogueLine[] = []
      const qas = qaPairs
        .filter((qa) => qa.subSceneId === subScene.id)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))

      for (const qa of qas) {
        const followUps = Array.isArray(qa.followUps) ? qa.followUps : []
        const first = followUps[0] as { text?: string; text_cn?: string } | undefined
        const followEn = first?.text ?? ''
        const followCn = first?.text_cn ?? ''

        if (qa.dialogueMode === 'user_asks') {
          lines.push({ speaker: 'learner', en: qa.triggerText, cn: qa.triggerTextCn })
          if (followEn) lines.push({ speaker: 'partner', en: followEn, cn: followCn })
        } else {
          lines.push({ speaker: 'partner', en: qa.triggerText, cn: qa.triggerTextCn })
          if (followEn) lines.push({ speaker: 'learner', en: followEn, cn: followCn })
        }
      }

      return { subSceneId: subScene.id, subSceneName: subScene.name, order: subScene.order, lines }
    })
    .filter((group) => group.lines.length > 0)
}
