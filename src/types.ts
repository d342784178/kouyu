// Scene types
export interface Scene {
  id: string;
  name: string;
  description: string;
  category: string;  // 字典 key（scene-category）：travel/food/shop/service/transit/social
  difficulty: string; // 字典 key（scene-difficulty）：beginner/intermediate/advanced
  duration: number;  // 学习时长（分钟）
  tags: string[];
  createdAt?: string;  // 创建时间
  updatedAt?: string;  // 更新时间
}

// Test types
export interface TestResult {
  isCorrect: boolean;
  score: number;
  analysis: string;
  suggestion: string;
  userAnswer?: string;
  correctAnswer?: string;
}

// Open test types
export type Difficulty = 'easy' | 'medium' | 'hard';

export interface Role {
  id: string;
  name: string;
  description: string;
  emoji: string;
}

export interface AnalysisResult {
  sceneType: string;
  sceneDescription: string;
  aiRole: Role;
  userRoles: Role[];
  dialogueGoal: string;
  suggestedTopics: string[];
}

export interface PerformanceAnalysis {
  score: number;
  fluency: number;
  vocabulary: number;
  accuracy: number;
  summary: string;
  strengths: string[];
  suggestions: string[];
}

// ============================================================
// 场景测试题型 content 结构定义（新增题型）
// ============================================================

/**
 * 填空题（Pattern Drill）content 结构
 * 基于对话关键句型的填空式替换练习
 */
export interface FillBlankContent {
  /** 句型模板，使用 ___ 作为空格占位符，例如 "I'd like to ___." */
  template: string;
  /** 场景提示文字，引导用户理解填写意图 */
  scenarioHint: string;
  /** 参考答案（可能有多个合理答案，取第一个为主要参考） */
  referenceAnswer: string;
  /** 关键词列表，提示用户可使用的词汇 */
  keywords: string[];
}

/**
 * 情景再现题型（Guided Role-play）content 结构
 * 指定情景意图让用户自主组织语言的题型
 */
export interface GuidedRoleplayContent {
  /** 情景描述，说明当前对话背景 */
  situationDescription: string;
  /** 对话目标，明确用户需要达成的沟通意图 */
  dialogueGoal: string;
  /** 关键词提示列表（仅含名词、动词等，不含完整句子） */
  keywordHints: string[];
  /** 评测维度列表，如 ["意图达成度", "语言自然度", "词汇使用"] */
  evaluationDimensions: string[];
}

/**
 * 词汇激活题型（Vocabulary Activation）content 结构
 * 帮助词汇从"认识"到"会用"转化的题型
 */
export interface VocabActivationContent {
  /** 中文提示，引导用户回忆对应英文词汇 */
  chineseHint: string;
  /** 目标英文词汇（正确答案） */
  targetWord: string;
  /** 词性，如 "noun"、"verb"、"adjective" */
  partOfSpeech: string;
  /** 所属场景 ID */
  sceneId: string;
  /** 例句（英文） */
  exampleSentence: string;
  /** 例句翻译（中文） */
  exampleTranslation: string;
  /** 音标，如 "/ˈwelkəm/" */
  phonetic?: string;
  /** 例句音频 URL */
  exampleAudioUrl?: string;
}

/**
 * 跟读评测结果接口
 * 由 Microsoft Cognitive Services Speech SDK 返回
 */
export interface ShadowingResult {
  /** 总分（0-100） */
  score: number;
  /** 发音准确度评分（0-100） */
  accuracyScore: number;
  /** 语调评分（0-100） */
  intonationScore: number;
  /** 逐词反馈数组 */
  wordFeedback: Array<{
    /** 单词文本 */
    word: string;
    /** 是否发音正确 */
    isCorrect: boolean;
    /** 该词得分（0-100） */
    score: number;
  }>;
}

/**
 * 发音评估结果接口
 * 由 Microsoft Cognitive Services Speech SDK 返回
 */
export interface PronunciationAssessmentResult {
  /** 发音准确度评分（0-100） */
  accuracyScore: number;
  /** 流畅度评分（0-100） */
  fluencyScore: number;
  /** 韵律评分（0-100） */
  prosodyScore: number;
  /** 完整度评分（0-100） */
  completenessScore: number;
  /** 综合发音评分（0-100） */
  pronunciationScore: number;
  /** 逐词反馈数组 */
  wordFeedback: WordFeedback[];
}

/**
 * 音素级别的反馈接口
 */
export interface PhonemeFeedback {
  /** 音素文本 */
  phoneme: string;
  /** 音素得分（0-100） */
  score: number;
  /** 音素时长（毫秒） */
  duration?: number;
}

/**
 * 逐词反馈接口
 */
export interface WordFeedback {
  /** 单词文本 */
  word: string;
  /** 该词得分（0-100） */
  accuracyScore: number;
  /** 错误类型 */
  errorType?: 'None' | 'Omission' | 'Insertion' | 'Mispronunciation';
  /** 词在音频中的起始位置（毫秒），用于词级定位 */
  offset?: number;
  /** 单词时长（毫秒） */
  duration?: number;
  /** 音素级别的反馈 */
  phonemeFeedback?: PhonemeFeedback[];
  /** 发音反馈信息 */
  feedback?: string;
}


// ============================================================
// 场景学习增强模块 - 新增接口定义
// ============================================================

// 从数据库 schema 导入子场景和问答对类型
import type { SubScene, QAPair } from '@/lib/db/schema'
export type { SubScene, QAPair }

/**
 * 对话模式类型
 * - user_responds: 用户回应（AI先说，用户回应）
 * - user_asks: 用户提问（用户先说，AI回应）
 */
export type DialogueMode = 'user_responds' | 'user_asks'

/**
 * 学习要求类型
 * - speak_trigger: 需要说出触发句
 * - speak_followup: 需要说出跟进回应
 * - listen_only: 仅听（不需要说）
 */
export type LearnRequirement = 'speak_trigger' | 'speak_followup' | 'listen_only'

/**
 * QAPair.followUps 字段中每条跟进回应的结构
 */
export interface FollowUp {
  /** Stable id used to align localized translations */
  id: string
  /** 英文表达，如 "Hot, please." */
  text: string
  /** Localized translation (never returned for English UI) */
  translation?: string
  /** 场景标签（可选），如 "hot", "iced" */
  scenario?: string
  /** COS:/ 协议音频路径（可选） */
  audio_url?: string
}

/**
 * 子场景详情 API 响应结构
 * GET /api/sub-scenes/[subSceneId]
 */
export interface SubSceneDetailResponse {
  subScene: SubScene
  qaPairs: QAPair[]
  /** 该场景下子场景总数 */
  totalSubScenes: number
  /** 当前子场景在场景中的位置（1-based） */
  currentIndex: number
  /** 所属场景的页头信息（与场景大纲页 TopBar 同源） */
  scene: SceneHeaderInfo
}

/** 学习页 / 场景大纲页共用的页头场景信息（眉标 + 标题的唯一来源） */
export interface SceneHeaderInfo {
  name: string
  category: string
  topicName: string | null
}

/**
 * 练习题题型（V5）
 *
 * 题型由「考什么 × 给不给支架」定义，判定方式由答案空间决定：
 * - LISTENING          听理解，封闭答案空间 → 选项索引硬判
 * - CONTROLLED_OUTPUT  产出，开放答案空间，有 scaffold + hint → LLM judge
 * - FREE_OUTPUT        产出，开放答案空间，无支架 → LLM judge
 *
 * 刻意不设 fill_blank：它只是 CONTROLLED_OUTPUT 的支架强度，不是另一种答案空间。
 */
export type PracticeQuestionType = 'LISTENING' | 'CONTROLLED_OUTPUT' | 'FREE_OUTPUT'

/** 表达档位：basic 必须会 / natural 更自然 / polite 礼貌 */
export type PracticeLevel = 'basic' | 'natural' | 'polite'

/** LISTENING 选项：考「对方在说什么意图」，不是「我该回哪句」 */
export interface IntentOption {
  id: string
  /** Localized option text (canonical English `text` merged with overlay) */
  text: string
  isCorrect: boolean
}

/** CONTROLLED_OUTPUT 的句型支架：{slot} 占位 + 候选值 */
export interface PracticeScaffold {
  template: string
  slots: { name: string; candidates: string[] }[]
}

interface PracticeQuestionBase {
  id: string
  subSceneId: string
  /** 这一题考的是哪个 qa_pair（服务端保证非空） */
  qaId: string
  /**
   * 这道题对应对话回合的说话人顺序，由服务端从 qa_pair 带出：
   * - user_responds：对方先开口 → 题面显示/播放对方台词（speakerText）；
   * - user_asks：学习者先开口 → 题面没有「对方说」，speakerText 不下发。
   */
  dialogueMode: DialogueMode
  order: number
  level: PracticeLevel
  /** 对方的话（仅 user_responds 有）；服务端从 qa_pair 抄写，与 triggerText 逐字一致 */
  speakerText?: string
  speakerTextTranslation?: string
}

/** 听理解：封闭答案空间，前端按 isCorrect 索引硬判，不调 LLM */
export interface ListeningQuestion extends PracticeQuestionBase {
  type: 'LISTENING'
  audioUrl: string | null
  intentOptions: IntentOption[]
  explanation: string
}

/** 受控产出：开放答案空间，必有 scaffold + hint，由 LLM judge 判「任务是否完成」 */
export interface ControlledOutputQuestion extends PracticeQuestionBase {
  type: 'CONTROLLED_OUTPUT'
  /** 对方这句话的音频（复用 qa_pair），用于「先听后说」 */
  audioUrl?: string | null
  situation: string
  scaffold: PracticeScaffold
  hint: string
  intent: string
  requiredSlots: string[]
  slotTruth: Record<string, string>
  /** 正例 few-shot，不是穷举答案表 */
  acceptedResponses: string[]
}

/** 自由产出：开放答案空间，无支架，只有情境 + 对方的话 + 意图契约 */
export interface FreeOutputQuestion extends PracticeQuestionBase {
  type: 'FREE_OUTPUT'
  audioUrl?: string | null
  situation: string
  intent: string
  requiredSlots: string[]
  slotTruth: Record<string, string>
  acceptedResponses: string[]
  /** Optional canonical tag: rehearse the QA communicative action from resource expressions, instead of recalling scene facts. Internal metadata, never target-language copy. */
  taskKind?: 'functional_realization'
}

export type PracticeQuestion = ListeningQuestion | ControlledOutputQuestion | FreeOutputQuestion

/**
 * AI 模拟对话 API 请求体
 * POST /api/sub-scenes/[subSceneId]/ai-dialogue
 */
/**
 * 对话评分量规中的一项（由 QA_Pair 降级而来）。
 * QA_Pair 不再是"逐句脚本"，而是"要覆盖的功能点"。
 */
export interface DialogueRubricItem {
  /** 对应原 QA_Pair id，用于覆盖度统计与复盘对齐 */
  id: string
  /** 这一环节要达成的交际目标（中文） */
  goal: string
  /** 场景提示（中文），user_asks 时用于引导开口 */
  scenarioHint?: string
  /** AI（对方）先说的触发语（user_responds 有；user_asks 学生先说则无） */
  aiPrompt?: string
  /** 学生该说的话，覆盖判定对照的参考表达（user_responds=followUps；user_asks=triggerText） */
  expectedExpressions: string[]
  /** @deprecated 保留兼容：语义同 expectedExpressions（学生台词） */
  referenceExpressions: string[]
  /** user_asks 场景里 AI 回应学生的参考表达 */
  aiResponseHints?: string[]
  dialogueMode: DialogueMode
}

/**
 * AI 模拟对话 API 请求体（目标驱动多回合）
 *
 * 第一性原理：真实交际是围绕目标自由展开的多轮协商，不是逐句对答案。
 * 因此请求不再传 currentQaIndex，而是传"目标 + 量规 + 已覆盖 + 轮次"。
 */
export interface AIDialogueRequest {
  /** 用户本轮输入的文字 */
  userMessage: string
  /**
   * 本轮对话历史。
   *
   * role 用 'ai' | 'user' 是**线上协议词汇**（服务端按 role === 'ai' 判断谁说的一句），
   * 不是界面消息模型——界面统一用 UiMessage.role = 'assistant' | 'user'。
   * 转换只发生在 goalDialogueTransport 组装请求体那一处。
   */
  conversationHistory: { role: 'ai' | 'user'; text: string }[]
  /** 场景总目标（中文） */
  sceneGoal: string
  /** 评分量规：需要覆盖的功能点 */
  rubric: DialogueRubricItem[]
  /** 已经覆盖的功能点 id */
  coveredQaIds: string[]
  /** 当前轮次（从 0 开始） */
  turnCount: number
  /** 最大轮次，防止无限对话 */
  maxTurns: number
}

/**
 * AI 模拟对话 API 响应体（目标驱动多回合）
 */
export interface AIDialogueResponse {
  /** 本轮新覆盖的功能点 id（可能 0 个或多个） */
  coveredQaIds: string[]
  /** 本轮通过证据核实的覆盖记录 */
  newCoverage?: { qaId: string; evidence: string; turn: number }[]
  /** 下一个建议聚焦的功能点及提示（中文） */
  nextFocus: { id: string; hint: string } | null
  /** 是否已覆盖全部目标功能点（优先于轮次用尽）。 */
  goalAchieved: boolean
  /** 是否达到最大轮次。 */
  exhausted: boolean
  /** 仅 isComplete===true 时下发：achieved 优先于 exhausted。 */
  finishReason?: 'achieved' | 'exhausted'
  /** AI 的下一句回应 */
  aiMessage: string
  /** 目标是否已达成或轮次是否已用尽 */
  isComplete: boolean
  /**
   * 本轮「是否达成交际目的」的判定（pass / reason）。
   *
   * 只有这一层：语法、用词、更地道说法不在这里返回。同一条发言的语言形式
   * 由 /api/utterance-analysis 单独产出（useTurnAnalysis 在气泡上给结论），
   * 两个接口各答一个问题，界面因此不会出现「同一句话两套互相矛盾的点评」。
   */
  evaluation: import('@/lib/scene-learning/evaluation').EvaluationResult
}

/**
 * 地道表达建议（一次 LLM 调用内产出，保证与理由/修订句自洽）
 */
export interface BetterExpression {
  /** 地道替代表达 */
  expression: string
  /** 中文含义/适用场景说明 */
  scenario: string
}

/**
 * 表达分析结果（语法正确性与地道程度）
 */
export interface ExpressionAnalysis {
  /**
   * 语用是否得体：这个身份、这层关系、这个场合，该不该这么说。
   * 与 correct/natural 是三个互不替代的层次——语法全对但身份错位，
   * 依然是不该说的话；反之亦然。undefined = 模型未给判定。
   */
  appropriate?: boolean
  /** 语用问题描述（中文，40字以内） */
  pragmaticIssue?: string
  /** 更得体的说法（语用层；身份/场合错位时与语法层的 betterExpression 不同） */
  pragmaticFix?: string
  /** 为什么这样说更得体（中文，40字以内） */
  pragmaticExplanation?: string
  /** 语法是否正确；LLM 未给出判定时为 undefined（UI 不展示红绿标签） */
  correct?: boolean
  /** 表达是否地道；LLM 未给出判定时为 undefined */
  natural?: boolean
  /** 语法/表达问题描述（中文，20字以内） */
  issue?: string
  /** 最推荐的一句更地道说法 */
  betterExpression?: string
  /** 修改理由说明（中文） */
  explanation?: string
  /**
   * 判定"语法/表达有问题"时，出问题的那个词或短语（原样摘自这句话）。
   *
   * 存在的理由：模型经常把语用问题（时机不对、答非所问）写成语法层的 issue，
   * 于是同一句既"语法有误"又"表达不地道"，理由却是"对方在问证件"。
   * 语言形式的问题一定能指到具体位置，凡指不出来的就不是语法/措辞问题——
   * 这条证据让"这一层到底在说什么"变成可校验的事实，而不是靠模型自觉。
   */
  evidence?: string
  /** 学习更多地道表达：多个替代表达 + 适用场景 */
  alternatives?: BetterExpression[]
}

/**
 * 单句即时分析（对应一轮用户发言）
 * 语义判定 + 表达分析由 ai-dialogue 一次调用产出；发音分析独立获取后组装。
 */
export interface UtteranceAnalysis {
  id: string
  /** 用户原话 */
  userText: string
  /** 对应的 QA_Pair id（超时提示等无 QA 时为空） */
  qaId?: string
  /** 语义是否通过 */
  semanticPass: boolean
  /** 判断理由（中文） */
  reason?: string
  /** 不通过时的提示（中文） */
  hint?: string
  /** 表达分析结果 */
  expression: ExpressionAnalysis
  /** 发音评估结果（打字输入/极短音频时为空） */
  pronunciation?: PronunciationAssessmentResult
  /** 发音对齐基准：self=基于用户自己识别的文本，target=基于目标句 */
  pronunciationBasis?: 'self' | 'target'
  /** 该句录音回放 URL（打字输入时为空） */
  recordingUrl?: string
  /** 是否真的产出了分析结论；false 时 UI 只展示原话，不得给出红绿判定 */
  evaluated?: boolean
  /** 单句状态：通过 / 需改进 / 未评估 */
  status: 'pass' | 'warn' | 'unknown'
}

/**
 * 对话后处理（Review）API 请求体
 * POST /api/sub-scenes/[subSceneId]/review
 */
export interface ReviewRequest {
  /** 场景总目标（中文），用于生成 polish 建议 */
  sceneGoal?: string
  /** 本次对话历史记录 */
  dialogueHistory: { qaId: string; userText: string; passed: boolean }[]
}

/**
 * 对话后处理（Review）API 响应体
 */
export interface ReviewResponse {
  /** 需要高亮标注的条目列表 */
  highlights: ReviewHighlight[]
}

/**
 * 单条复盘建议项。
 * kind=issue：本轮未达成或需改进；kind=polish：已达成但可更地道。
 * 关键：所有学生（无论分数高低）都拿到完整建议，问题只分类型、不分级。
 */
export interface ReviewHighlight {
  qaId: string
  /** 用户原始表达 */
  userText: string
  /** 问题描述或可优化点（中文） */
  issue: string
  /** 更地道的表达建议 */
  betterExpression: string
  /** 建议类型：issue=需改进 / polish=锦上添花 */
  kind?: 'issue' | 'polish'
  /** 该环节本轮是否通过 */
  passed?: boolean
}
