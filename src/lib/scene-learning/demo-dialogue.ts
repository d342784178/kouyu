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

/** 示范对话里的一句台词（带后端生成好的现成音频路径） */
export interface DemoDialogueAudioLine extends DemoDialogueLine {
  /**
   * 这句台词的原始音频路径（COS:/... 或完整 URL）；null 表示没有现成音频。
   * 由调用方经 getAudioUrl 解析成可播放地址——派生函数保持纯，不碰存储协议。
   */
  audioUrl: string | null
  /**
   * 这句台词所属问答对的中文标题（`qa_pairs.trigger_text_cn`）。
   * 页头第二级面包屑跟着当前播放/揭晓的句子走，由这里带出所属 qa 的标题，
   * 不在客户端按台词文本反查——台词是派生视图，反查会张冠李戴。
   */
  qaTitleCn: string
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
 *  - user_responds：对方说 triggerText，学习者说 alternatives[0]
 *    （旧数据没有 alternatives 时回退 followUps[0]）；
 *  - user_asks：学习者说 triggerText，对方回应 followUps[0]。
 * 没有可用的学习者台词时只出对方那句，不编造。
 */
export function buildSceneDemoDialogue(
  subScenes: DemoSubSceneInput[],
  qaPairs: Array<Pick<QAPair, 'id' | 'subSceneId' | 'dialogueMode' | 'triggerText' | 'triggerTextCn' | 'followUps' | 'alternatives' | 'order'>>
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
        const alternatives = Array.isArray(qa.alternatives) ? qa.alternatives : []
        const alternative = alternatives[0] as { text?: string; text_cn?: string } | undefined
        const learnerEn = alternative?.text || followEn
        const learnerCn = alternative?.text_cn || followCn

        if (qa.dialogueMode === 'user_asks') {
          lines.push({ speaker: 'learner', en: qa.triggerText, cn: qa.triggerTextCn })
          if (followEn) lines.push({ speaker: 'partner', en: followEn, cn: followCn })
        } else {
          lines.push({ speaker: 'partner', en: qa.triggerText, cn: qa.triggerTextCn })
          if (learnerEn) lines.push({ speaker: 'learner', en: learnerEn, cn: learnerCn })
        }
      }

      return { subSceneId: subScene.id, subSceneName: subScene.name, order: subScene.order, lines }
    })
    .filter((group) => group.lines.length > 0)
}

/**
 * 由单个子场景的 qa_pair 派生「带现成音频」的示范对话台词序列。
 *
 * 与 buildSceneDemoDialogue 的区别只有两点：
 *  1. 只取一个子场景（对话页一次只播一个环节）；
 *  2. 每句台词携带它对应的后端预生成音频路径，供播放器逐句播放。
 *
 * 音频来源与台词一一对应，不能张冠李戴：
 *  - 触发句（triggerText）→ qa.audioUrl（qa_pairs.audio_url）
 *  - 学习者回应句（alternatives[0]）→ 无预生成音频，audioUrl=null；
 *    旧数据回退 followUps[0] 时才用 followUps[0].audio_url
 *  - user_asks 的对方回答（followUps[0]）→ followUps[0].audio_url
 * 台词顺序、说话人判定沿用 buildSceneDemoDialogue 的规则，避免两套口径漂移。
 */
export function buildSubSceneAudioDialogue(
  qaPairs: Array<Pick<QAPair, 'dialogueMode' | 'triggerText' | 'triggerTextCn' | 'audioUrl' | 'followUps' | 'alternatives' | 'order'>>
): DemoDialogueAudioLine[] {
  const lines: DemoDialogueAudioLine[] = []
  const sorted = [...qaPairs].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))

  for (const qa of sorted) {
    const followUps = Array.isArray(qa.followUps) ? qa.followUps : []
    const first = followUps[0] as { text?: string; text_cn?: string; audio_url?: string } | undefined
    const alternatives = Array.isArray(qa.alternatives) ? qa.alternatives : []
    const alternative = alternatives[0] as { text?: string; text_cn?: string } | undefined
    const triggerAudio = qa.audioUrl ?? null
    const followAudio = first?.audio_url ?? null
    const qaTitleCn = qa.triggerTextCn ?? ''

    if (qa.dialogueMode === 'user_asks') {
      lines.push({ speaker: 'learner', en: qa.triggerText, cn: qa.triggerTextCn, audioUrl: triggerAudio, qaTitleCn })
      if (first?.text) lines.push({ speaker: 'partner', en: first.text, cn: first.text_cn ?? '', audioUrl: followAudio, qaTitleCn })
    } else {
      lines.push({ speaker: 'partner', en: qa.triggerText, cn: qa.triggerTextCn, audioUrl: triggerAudio, qaTitleCn })
      // 新语义下学习者回应优先取 alternatives[0]；它没有预生成音频，只能留空
      if (alternative?.text) {
        lines.push({ speaker: 'learner', en: alternative.text, cn: alternative.text_cn ?? '', audioUrl: null, qaTitleCn })
      } else if (first?.text) {
        lines.push({ speaker: 'learner', en: first.text, cn: first.text_cn ?? '', audioUrl: followAudio, qaTitleCn })
      }
    }
  }

  return lines
}
