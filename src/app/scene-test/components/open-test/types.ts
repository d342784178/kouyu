import type { PronunciationAssessmentResult } from '@/types'

// 定义消息类型
export interface Message {
  /** 稳定身份：列表 key、译文、播放态都按它索引，不用数组下标 */
  id: string
  role: 'assistant' | 'user'
  content: string
  /** 单段音频（开场白由 initiate 直接给出）。 */
  audioUrl?: string
  /**
   * 这条回复被 TTS 切成的多段音频，按播放顺序排列。
   *
   * 为什么必须有：流式朗读是逐句合成、逐句播放的，一条回复天然对应多个 mp3。
   * 只在消息上留一个 audioUrl 会丢掉其余段——用户点「播放」只能听到开头一句；
   * 而按需重新合成整段又是在重复已经付过的合成费用。合成过一次就把段落地址
   * 按顺序记下来，重听时直接按序播这些现成录音。
   */
  audioUrls?: string[]
  timestamp: number
  // 发音评估结果（仅用户语音消息有）
  pronunciationAssessment?: PronunciationAssessmentResult
  /**
   * 这一轮的录音地址（仅语音输入有）。
   *
   * 挂在消息上而不是分析对象上：分析改为点击才请求后，消息在点击之前
   * 根本没有 utteranceAnalysis，但"听自己"这件事与有没有分析无关。
   */
  recordingUrl?: string
  // 单句即时分析（表达 / 语义 / 发音），由 utterance-analysis API 产出
  utteranceAnalysis?: import('@/types').UtteranceAnalysis
  // 该分析是否仍在生成中
  isAnalyzing?: boolean
}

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

// 场景信息
export interface SceneInfo {
  id: string
  name: string
  category: string
  description: string
}

// OpenTestDialog 组件 Props
export interface OpenTestDialogProps {
  sceneId: string
  testId: string
  testContent: OpenDialogueContent
  scene?: SceneInfo
  currentIndex?: number
  totalTests?: number
  onComplete: () => void
  autoStart?: boolean
  onStatusChange?: (status: TestStatus) => void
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
  onSendText: (text: string) => void
  /** 打开语音通话 Overlay（P5）；不传则入口不渲染，半双工路径完全不变 */
  onStartVoiceCall?: () => void
  onSubmitEvaluation: () => void
  messagesEndRef: React.RefObject<HTMLDivElement>
  interimTranscript?: string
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
}

export interface CompletedViewProps extends ViewProps {
  currentRound: number
  sceneId: string
  testId: string
  messages: Message[]
  onViewAnalysis: () => void
  onComplete: () => void
}
