import type { OpenTestMessage } from '@/lib/chat/types'
import type { InputPrefill, UndoAvailability } from '@/lib/chat/undo-turn'

// 页面消息直接取能力层的模型，不再自己声明一份。
//
// 第一性原理：这份接口曾与 src/lib/chat/types.ts 的 OpenTestMessage 逐字段相同
// （id/role/content/audioUrl/audioUrls/recordingUrl/发音/分析/isAnalyzing）。
// 两处各写一份的代价不是「多几行」，而是字段只加在一侧：audioUrls 曾经只加在
// 页面这份上，能力层映射出来就是空数组，表现是「重听只剩第一句」。
// 能力层不能反向依赖页面，所以方向只能是页面取能力层的类型——这里给别名，
// 页面里既有的 Message 写法与 props 全部不变。
export type Message = OpenTestMessage
// 定义测试状态类型
export type TestStatus = 'idle' | 'analyzing' | 'role-selection' | 'initializing' | 'active' | 'completed'

// 难度等级
export type DifficultyLevel = 'easy' | 'medium' | 'hard'

// 角色定义
export interface Role {
  id: string
  name: string
  description: string
  emoji: string
}

// 定义题目分析结果类型 - 匹配原型图
export interface QuestionAnalysis {
  sceneType: string
  sceneDescription: string
  aiRole: Role
  userRoles: Role[]
  dialogueGoal: string
  suggestedTopics: string[]
}

// 难度配置
export interface DifficultyConfig {
  label: string
  desc: string
  color: string
  bg: string
}

// 开放式对话内容（来自数据库）
export interface OpenDialogueContent {
  topic: string
  description: string
  roles: {
    name: string
    description: string
    is_user: boolean
    suggest: boolean
  }[]
  scenario_context: string
  suggested_opening: string
  analysis: string
}

// 子组件共享的 Props 类型
export interface ViewProps {
  onBack?: () => void
}

export interface AnalyzingViewProps extends ViewProps {
  message?: string
  subMessage?: string
}

export interface RoleSelectionViewProps extends ViewProps {
  questionAnalysis: QuestionAnalysis | null
  selectedRole: string
  difficultyLevel: DifficultyLevel
  voiceEnabled: boolean
  error: string
  sceneName: string
  onSelectRole: (role: string) => void
  onSelectDifficulty: (level: DifficultyLevel) => void
  onToggleVoice: () => void
  onConfirm: () => void
  onClearError?: () => void
}

export interface InitializingViewProps extends ViewProps {
  message?: string
  subMessage?: string
}

export interface ActiveChatViewProps extends ViewProps {
  messages: Message[]
  /** 场景 id：点词收藏时存下，复习册才能按场景筛选（不传则只记句子） */
  sceneId?: string
  /** 场景名：同上，词卡里显示「来自本场景」 */
  sceneName?: string
  currentRound: number
  maxRounds: number
  isRecording: boolean
  isRecognizing?: boolean
  isAssessing?: boolean
  isGeneratingResponse: boolean
  /** 正在播放语音的消息 id（不用下标，列表变动后播放态不会错位） */
  playingMessageId: string | null
  /**
   * 正在为这条消息现合成音频的 id。
   *
   * 重听走现合成时，从点击到出声之间有一段真空档（Azure 首包 0.3–1s）。
   * 没有这个状态，按钮在真空档里毫无反应，用户只会重复点。
   */
  loadingMessageId?: string | null
  error: string
  isRoundLimitReached: boolean
  onStartRecording: () => void
  onStopRecording: () => void
  /**
   * 播放这条 AI 消息。
   * audioUrls 是流式朗读时已按序合成好的分段；为空时用 text 现合成。
   */
  onPlayAudio: (audioUrls: string[], text: string, messageId: string) => void
  /**
   * 停掉当前朗读。
   *
   * 意图面板的朗读按钮是 toggle：再点一次同一句必须是「停」，不是「重头再播一遍」。
   * 停的实现在 L1（useVoicePractice.stop），页面只把它递进来。
   */
  onStopAudio?: () => void
  onSendText: (text: string) => void
  /** 打开语音通话 Overlay（P5）；不传则入口不渲染，半双工路径完全不变 */
  onStartVoiceCall?: () => void
  onSubmitEvaluation: () => void
  /**
   * 识别中的临时文本（草稿气泡）。
   *
   * 曾经还要求页面传一个 messagesEndRef 哨兵：滚到底由组件自己改 scrollTop 完成。
   * 那样做等于让页面声明「消息挂在哪个容器上」——它并不知道，于是 AI 对话页
   * 把整页当宿主、这页把列表容器当宿主，两种实现对「到底了吗」给出两个答案。
   * 现在滚动归 ChatSurface（它才是滚动宿主），这个 prop 连同哨兵节点一起消失。
   */
  interimTranscript?: string
  /** 草稿里已定稿的字符数（UTF-16）。 */
  interimConfirmedChars?: number
  /** 场景交际目标：替代表达生成时的语境，没有就不传 */
  sceneGoal?: string
  /** 输入栏形态：由页面持有真源。只决定输入栏渲染成按住说话还是打字框，不表达通话是否暂停 */
  inputMode?: 'voice' | 'text'
  /** 用户手动切换输入形态（键盘/麦克风按钮）时通知页面更新真源 */
  onInputModeChange?: (mode: 'voice' | 'text') => void
  /** 通话会话是否已被暂停（切回打字但未挂断）。只决定语音入口按钮表达「继续」还是「进入」 */
  voiceSuspended?: boolean
  /**
   * 按需请求某一句的分析（点击气泡上的分析按钮时触发）。
   *
   * 为什么是「点击才请求」：采集那一刻对方还没回应，判断"接没接住"缺最关键
   * 的证据；而分析随时可以后补。放在采集时等于每说一句都自动扣一次模型费用，
   * 换来的还是猜出来的结论。返回 null 表示这次没拿到结论。
   */
  onRequestAnalysis?: (messageId: string) => Promise<import('@/types').UtteranceAnalysis | null>
  /** 分析所依赖的身份上下文：弹层里生成替代表达时复用，不在组件里重拼 */
  analysisContext?: import('@/lib/scene-learning/utterance-context').DialogueContext

  /** 撤销入口状态；不传表示不渲染（例如只读/报告态）。 */
  undoAvailability?: UndoAvailability
  /** 确认后的执行；由页面适配器负责真源与清理。 */
  onUndoLastTurn?: () => void
  /** AudioInputBar 草稿回填。 */
  prefill?: InputPrefill
}

export interface CompletedViewProps extends ViewProps {
  currentRound: number
  sceneId: string
  testId: string
  messages: Message[]
  onViewAnalysis: () => void
  onComplete: () => void
}
