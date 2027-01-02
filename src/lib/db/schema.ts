import { sql } from 'drizzle-orm'
import { text, pgTable, serial, integer, bigint, bigserial, doublePrecision, jsonb, boolean, real, timestamp, primaryKey } from 'drizzle-orm/pg-core'

// 短语表
export const phrases = pgTable('phrases', {
  id: text('id').primaryKey(),
  english: text('english').notNull(),
  partOfSpeech: text('part_of_speech').notNull(),
  scene: text('scene').notNull(),
  difficulty: text('difficulty').notNull(),
  pronunciationTips: text('pronunciation_tips').notNull(),
  audioUrl: text('audio_url'), // 语音链接字段
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`)
})


// 短语示例表
export const phraseExamples = pgTable('phrase_examples', {
  id: serial('id').primaryKey(),
  phraseId: text('phrase_id').notNull().references(() => phrases.id),
  title: text('title').notNull(),
  desc: text('desc').notNull(),
  english: text('english').notNull(),
  usage: text('usage').notNull(),
  audioUrl: text('audio_url'), // 语音链接字段
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`)
})


// 场景表
export const scenes = pgTable('scenes', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  topicId: text('topic_id').references(() => topics.id), // L2 主题层
  order: integer('order'),                               // 主题内排序
  description: text('description').notNull(),
  difficulty: text('difficulty').notNull(),
  duration: integer('duration').default(10),
  tags: jsonb('tags'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`)
})



// 字典表（枚举 key → 展示文案）
//
// 为什么单独建表而不是把中文写进代码：分类/难度是产品可维护的信息架构，
// 文案的**唯一真源**必须在库里，前端只拿 key、展示时查这张表。
// 代码里再抄一份中文，就变成"库改了、界面还是旧的"的第二个真源。
//
// 复合主键 (type, key)：同一 key 在不同 type 下可以有不同含义（category 的 key
// 是 travel，难度是 beginner），主键必须是二元组。
// extra 只放与渲染框架无关的元数据（如 emoji）；Tailwind class 不得入库。
export const dictionaries = pgTable('dictionaries', {
  type: text('type').notNull(),
  key: text('key').notNull(),
  label: text('label').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  extra: jsonb('extra').$type<Record<string, unknown>>().notNull().default({}),
}, (table) => ({
  pk: primaryKey({ columns: [table.type, table.key] }),
}))

// 主题表（L2 信息架构：分类 → 主题 → 场景 → 具体场景）
export const topics = pgTable('topics', {
  id: text('id').primaryKey(),
  category: text('category').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  level: text('level'),
  coverImage: text('cover_image'),
  order: integer('order').notNull().default(1),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
})

// 用户场景进度表（完成度 / 解锁）
export const userSceneProgress = pgTable('user_scene_progress', {
  userId: text('user_id').notNull(),
  sceneId: text('scene_id').notNull().references(() => scenes.id),
  completedSubSceneIds: jsonb('completed_sub_scene_ids').default([]),
  isUnlocked: boolean('is_unlocked').default(true),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
})

// 导出类型
export type Phrase = typeof phrases.$inferSelect
export type NewPhrase = typeof phrases.$inferInsert
export type PhraseExample = typeof phraseExamples.$inferSelect
export type NewPhraseExample = typeof phraseExamples.$inferInsert
export type Scene = typeof scenes.$inferSelect
export type NewScene = typeof scenes.$inferInsert


/** 表达档位：basic 敢开口 / natural 像本地人 / polite 更得体 */
export type LanguageLevel = 'basic' | 'natural' | 'polite'

/** 问答对携带的核心词汇（由该 qa 的台词与语境决定，不再挂在子场景上） */
export interface VocabularyItem {
  id: string
  word: string
  meaning: string
  level: LanguageLevel
}

/** 同义/换一种说法的完整句替代，不是原句挖槽换地名 */
export interface QAAlternative {
  id: string
  text: string
  level: LanguageLevel
}

export interface QAFollowUp {
  id: string
  text: string
  scenario?: string
  audio_url?: string
}

export interface VocabExample {
  id: string
  en: string
  from?: string
}

// 子场景表（新增）
export const subScenes = pgTable('sub_scenes', {
  id: text('id').primaryKey(),                                    // 格式: {scene_id}_sub_{n}
  sceneId: text('scene_id').notNull().references(() => scenes.id),
  name: text('name').notNull(),                                   // 子场景名称，如"托运行李"
  description: text('description').notNull(),
  order: integer('order').notNull(),                              // 在场景中的排序（1-based）
  estimatedMinutes: integer('estimated_minutes').default(5),      // 预计学习时长（分钟）
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
})


// 问答对表（新增）
export const qaPairs = pgTable('qa_pairs', {
  id: text('id').primaryKey(),                                    // 格式: {sub_scene_id}_qa_{n}
  subSceneId: text('sub_scene_id').notNull().references(() => subScenes.id),
  dialogueMode: text('dialogue_mode').notNull(),                  // 'user_responds' | 'user_asks'
  triggerText: text('trigger_text').notNull(),                    // 触发文本（英文）
  triggerSpeakerRole: text('trigger_speaker_role').notNull(),     // 触发说话者角色
  scenarioHint: text('scenario_hint'),                            // 场景提示（英文）
  usageNote: text('usage_note'),                                  // English usage note
  learningGoal: text('learning_goal').notNull(),                  // canonical English communicative goal for judging
  followUps: jsonb('follow_ups').$type<QAFollowUp[]>().notNull(),
  /** 本 qa 的核心词汇 VocabularyItem[]，最多 3 条 */
  vocabulary: jsonb('vocabulary').$type<VocabularyItem[]>().notNull().default([]),
  /** 换一种说法的完整句 QAAlternative[]，最多 2 条；旧数据为空数组 */
  alternatives: jsonb('alternatives').$type<QAAlternative[]>().notNull().default([]),
  audioUrl: text('audio_url'),                                    // trigger_text 的真人音频（COS:/...）
  order: integer('order').notNull(),                              // 在子场景中的排序（1-based）
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
})


// 练习题表（V5）：三种题型由「考什么 + 给不给支架」区分，判定方式由答案空间决定
//  - LISTENING          封闭空间，选项是「对方在问什么」的意图，索引硬判
//  - CONTROLLED_OUTPUT  开放空间，有 scaffold + hint，LLM judge
//  - FREE_OUTPUT        开放空间，无支架，LLM judge
// 形状由 type 唯一决定；库级约束挡 id 漂移与顺序冲突（不靠应用层自觉）
export const practiceQuestions = pgTable('practice_questions', {
  id: text('id').primaryKey(),                                    // 格式: {subSceneId}_{TYPE}_{n}
  subSceneId: text('sub_scene_id').notNull().references(() => subScenes.id),
  type: text('type').notNull(),                                   // LISTENING | CONTROLLED_OUTPUT | FREE_OUTPUT
  qaId: text('qa_id').notNull().references(() => qaPairs.id),     // 必填外键：这题考的是哪个 qa_pair
  order: integer('order').notNull(),                              // 子场景内全局顺序，唯一
  level: text('level').notNull(),                                 // basic | natural | polite
  content: jsonb('content').notNull(),                            // 题型专属载荷
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})

// 练习作答记录（V5）：没有这张表，练习阶段的失败永远回不到复盘
//
// user_id 是必须有的一列，不是"等登录了再加"。没有它，进度查询只能按
// sub_scene_id 聚合，所有访客的作答会被合并成同一份进度：大纲页的
// 「已完成 3/4」「继续上次：第 2 节」显示的是陌生人的进度。
// 一期没有登录入口，user_id 恒指向 users 里那条 is_default 的记录
// （解析在 src/lib/vocab/server/identity.ts），二期换成会话解析即可，表不用改。
export const practiceAttempts = pgTable('practice_attempts', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  questionId: text('question_id').notNull().references(() => practiceQuestions.id),
  subSceneId: text('sub_scene_id').notNull().references(() => subScenes.id), // 冗余，按子场景聚合免 join
  rawAnswer: text('raw_answer'),                                  // 学习者原始作答；LISTENING 存选项 id
  verdict: text('verdict').notNull(),                             // correct | incorrect | skipped
  hintLevel: integer('hint_level').notNull().default(0),          // 0–2，0 = 未用提示
  attemptNo: integer('attempt_no').notNull(),                     // 同一题第几次尝试，从 1 开始
  reasoning: text('reasoning'),                                   // LLM judge 理由；LISTENING 硬判为 null
  questionHash: text('question_hash'),                            // canonical question version at answer time
  completed: boolean('completed'),                                // structured verdict: task completed
  missingSlots: jsonb('missing_slots').$type<string[]>(),        // structured missing slot keys
  evidence: jsonb('evidence').$type<Record<string, string> | null>(), // verbatim evidence keyed by required slot
  feedbackLocale: text('feedback_locale').notNull().default('zh'),
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})

/** Canonical English content + per-locale overlays (see docs/01-architecture/arch-multilingual-i18n-v1.0.md). */
export const contentLocalizations = pgTable('content_localizations', {
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  locale: text('locale').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  status: text('status').notNull().default('draft'),
  sourceHash: text('source_hash'),
  hashVersion: text('hash_version').notNull().default('v1'),
  source: text('source').notNull().default('llm'),
  model: text('model'),
  promptVersion: text('prompt_version'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => ({
  pk: primaryKey({ columns: [table.entityType, table.entityId, table.locale] }),
}))


// 导出新增类型
export type SubScene = typeof subScenes.$inferSelect
export type NewSubScene = typeof subScenes.$inferInsert
export type QAPair = typeof qaPairs.$inferSelect
export type NewQAPair = typeof qaPairs.$inferInsert
export type PracticeQuestion = typeof practiceQuestions.$inferSelect
export type NewPracticeQuestion = typeof practiceQuestions.$inferInsert
export type PracticeAttempt = typeof practiceAttempts.$inferSelect
export type NewPracticeAttempt = typeof practiceAttempts.$inferInsert
export type Topic = typeof topics.$inferSelect
export type DictionaryRow = typeof dictionaries.$inferSelect
export type NewDictionaryRow = typeof dictionaries.$inferInsert
export type NewTopic = typeof topics.$inferInsert
export type UserSceneProgress = typeof userSceneProgress.$inferSelect

// ==================== 单词功能（v1） ====================

/**
 * 用户表（users）。
 *
 * 第一性原理：身份的**唯一真源**必须是服务端可断言的一条记录，
 * 而不是浏览器里的一个字符串。此前用 httpOnly cookie 里的 deviceId 当身份，
 * 它能被猜到、能被本人重设、也没有任何一条记录证明「这个 id 存在过」——
 * 复习册于是挂在一个客户端可以随意编造的键上。
 *
 * 一期没有登录入口，所以初始化一条 `is_default = true` 的记录作为默认用户：
 * 所有请求归属它。二期接入登录（0011_auth）后身份改由 Better Auth 会话解析
 * （见 `src/lib/vocab/server/identity.ts`），`is_default` 退位：
 * 迁移里已把 `local-default` 置 false，代码不再按它兜底；
 * `user_vocab.user_id` / `practice_attempts.user_id` 外键不变。
 *
 * Better Auth 复用本表（`modelName: 'users'`），因此补齐 email / emailVerified / image
 * 三列；`email` 保持可空是为了兼容没有邮箱的历史 `local-default` 行（Better Auth 登录用户
 * 必有邮箱，Google 无邮箱会由 OAuth 流程报错而不会写入空邮箱用户）；唯一性由部分唯一索引保证。
 */
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email'),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  /** 一期遗留的默认用户标记；0011 起置为 false，不再作为身份判据 */
  isDefault: boolean('is_default').notNull().default(false),
  /**
   * Better Auth admin 插件字段（0012）。TS 属性名必须是插件约定的 camelCase，
   * 否则 drizzleAdapter.checkMissingFields 会在用户创建/更新时抛字段不存在；
   * SQL 列名沿用本项目 snake_case，由 Drizzle 的列名参数映射。
   */
  role: text('role').notNull().default('user'),
  banned: boolean('banned').notNull().default(false),
  banReason: text('ban_reason'),
  banExpires: timestamp('ban_expires', { withTimezone: true }),
  /**
   * 0014：自然月三维付费额度（替换 0013 单列 monthly_quota）。
   * null = 不限（默认）；0 = 禁止该维度；正整数 = 自然月上限。
   */
  quotaLlmTokens: integer('quota_llm_tokens'),
  quotaTtsChars: integer('quota_tts_chars'),
  quotaAsrSeconds: integer('quota_asr_seconds'),
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})

export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert

/**
 * 登录会话表（auth_sessions，Better Auth session 模型）。
 *
 * 显式加 `auth_` 前缀：`session` 是通用词，避免与将来业务表（学习会话/对话会话）撞名。
 * 会话 token 存库而非只信 cookie；撤销/登出即删行。
 */
export const authSessions = pgTable('auth_sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  impersonatedBy: text('impersonated_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`CURRENT_TIMESTAMP`),
})

/**
 * 登录方式绑定表（auth_accounts，Better Auth account 模型）。
 *
 * 一条记录 = 某个用户用某种方式登录过（provider_id = 'google' / 'credential' 等）。
 * Better Auth 用 (provider_id, account_id) 识别第三方身份，用 id 标识本地绑定行。
 */
export const authAccounts = pgTable('auth_accounts', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`CURRENT_TIMESTAMP`),
})

/**
 * 验证凭据表（auth_verifications，Better Auth verification 模型）。
 *
 * 邮箱 OTP 与 OAuth state 都存在这里（identifier + value + expires_at）。
 * 过期/验证成功后删除行；OTP 以 hashed 形式存储（见 `storeOTP: 'hashed'`）。
 */
export const authVerifications = pgTable('auth_verifications', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`CURRENT_TIMESTAMP`),
})

export type AuthSession = typeof authSessions.$inferSelect
export type AuthAccount = typeof authAccounts.$inferSelect
export type AuthVerification = typeof authVerifications.$inferSelect

/**
 * 认证限流计数表（auth_rate_limits，Better Auth `rateLimit.storage = 'database'`）。
 *
 * 为什么不用 Better Auth 默认内存存储：Vercel 是多实例 + 冷启动，进程内 Map 每个实例各算各的，
 * 攻击者在实例间轮换即可绕过 `/email-otp/send-verification-otp` 的 60s/5 次限额，
 * 刷爆 Resend 免费额度。落库后所有实例共享同一份计数。
 * 字段与 Better Auth 1.3.34 rateLimit 模型一致：key / count / lastRequest（毫秒时间戳，bigint）。
 */
export const authRateLimits = pgTable('auth_rate_limits', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  lastRequest: bigint('last_request', { mode: 'number' }).notNull(),
})

export type AuthRateLimit = typeof authRateLimits.$inferSelect

/**
 * 用户付费用量事件表（0012 新增，唯一真源）。
 *
 * 一条记录 = 一次付费外部调用（LLM / TTS / ASR / 发音评估），按用户维度归属。
 * 「能力 × 单位」决定 quantity 的含义：llm=tokens、tts=chars、asr/pronunciation=seconds、
 * 流式 llm 与流式 asr 首期只记 calls。失败与中止同样落账并用 status 区分，
 * 以便后台看出「高频失败」而不是把失败伪装成没用。
 */
export const userUsageEvents = pgTable('user_usage_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  capability: text('capability').notNull(),
  provider: text('provider'),
  model: text('model'),
  route: text('route').notNull(),
  quantity: doublePrecision('quantity').notNull().default(1),
  unit: text('unit').notNull(),
  status: text('status').notNull().default('success'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`CURRENT_TIMESTAMP`),
})

export type UserUsageEvent = typeof userUsageEvents.$inferSelect

/**
 * 临时额度发放表（0014 新增）。
 *
 * 一条记录 = 一笔发放（活动赠送 / 客服补偿 / 试用），带独立有效期；
 * 「先过期先用」的扣减顺序与 Stripe Credit Grants 一致。
 * remaining 是派生余额（真源为 user_usage_events 账本 + amount），扣减失败 fail-open 少拦。
 */
export const userQuotaGrants = pgTable('user_quota_grants', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  capability: text('capability').notNull(),
  amount: integer('amount').notNull(),
  remaining: integer('remaining').notNull(),
  reason: text('reason'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  status: text('status').notNull().default('active'),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`CURRENT_TIMESTAMP`),
})

export type UserQuotaGrant = typeof userQuotaGrants.$inferSelect

/**
 * 系统词库表（vocabulary）。
 *
 * 为什么单独建表而不是塞进 phrases：两者的键空间与用途不同。
 * phrases 是"要教的表达"（人工挑选、带场景），vocabulary 是"要查的词条"
 * （来自 ECDICT + 项目语料，按 sw 归一化，8201 条）。混在一起会让 phrases 的
 * scene / difficulty / pronunciation_tips 这些非空字段对词条全部失去意义。
 *
 * id 就是 ECDICT 的 sw（去非字母数字后转小写），与 src/lib/vocab/tokenize.ts
 * 的 normalizeKey 完全一致——分词器算出的 key 能直接当主键查，中间不需要再映射。
 */
export const vocabulary = pgTable('vocabulary', {
  id: text('id').primaryKey(),                                    // = sw（normalizeKey 结果）
  word: text('word').notNull(),                                   // 原形（保留大小写与空格）
  type: text('type').notNull(),                                   // 'word' | 'phrase'
  phonetic: text('phonetic'),                                     // 英式音标
  phoneticUs: text('phonetic_us'),                                // 美式音标
  definition: text('definition').notNull(),                       // canonical English definition
  examples: jsonb('examples').$type<VocabExample[]>().default([]),
  frequency: integer('frequency').default(0),                     // ECDICT frq（词频排名，越小越常用）
  bnc: integer('bnc').default(0),                                 // BNC 词频排名
  collins: integer('collins'),                                    // 柯林斯星级 1-5
  oxford: boolean('oxford').default(false),                       // 是否牛津 3000 核心词
  exchange: text('exchange'),                                     // 词形变换（p:过去式/d:过去分词/i:现在分词/3:三单/s:复数/r:比较级/t:最高级）
  tags: jsonb('tags').default([]),                                // ECDICT tag 数组
  isIelts: boolean('is_ielts').default(false),                    // 是否带 ielts 标签
  source: text('source').default('ecdict'),                       // 'ecdict' | 'ai' | 'manual'
  // 新表用真正的 timestamptz：老表（phrases/scenes）用 text 存时间戳，
  // 那是在 timezone 缺失下做的妥协，新表没有历史包袱，不必跟着错。
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})

/**
 * 用户复习册表（user_vocab）。
 *
 * 归属由 `user_id` 决定（外键指向 users）。**不是 device_id**：
 * 设备是「在哪儿收藏的」，用户才是「这是谁的复习册」。
 * 把两者混为一谈的后果是可复现的——同一人换台设备就看不到自己的词，
 * 而任何人改一个 cookie 就能读到别人的。
 *
 * device_id 保留为**来源归因**（首次收藏发生在哪台设备），可空、不参与鉴权；
 * 它的存在让「这台设备贡献了多少词」可查，但读写权限一律只看 user_id。
 *
 * SRS 字段（ease / interval_days / repetitions / due_at）一期留空列：
 * 二期启用翻卡复习时不需要再迁移一次表结构。
 */
export const userVocab = pgTable('user_vocab', {
  id: text('id').primaryKey(),                                    // {userId}_{sw}
  userId: text('user_id').notNull().references(() => users.id),
  /** 首次收藏的来源设备；仅归因，不参与鉴权，老数据可能为空 */
  deviceId: text('device_id'),
  vocabId: text('vocab_id').notNull().references(() => vocabulary.id),
  sceneId: text('scene_id'),                                      // 来源场景，可空
  sentence: text('sentence'),                                     // 收藏时的原句
  status: text('status').default('new'),                          // 'new' | 'learning' | 'mastered'
  ease: real('ease').default(2.5),
  intervalDays: integer('interval_days').default(0),
  repetitions: integer('repetitions').default(0),
  dueAt: timestamp('due_at', { withTimezone: true }),             // 一期留空，二期 SRS 用
  correctCount: integer('correct_count').default(0),
  wrongCount: integer('wrong_count').default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})

export type Vocabulary = typeof vocabulary.$inferSelect
export type NewVocabulary = typeof vocabulary.$inferInsert
export type UserVocab = typeof userVocab.$inferSelect
export type NewUserVocab = typeof userVocab.$inferInsert
