import { sql } from 'drizzle-orm'
import { text, pgTable, serial, integer, jsonb, boolean, real, timestamp } from 'drizzle-orm/pg-core'

// 短语表
export const phrases = pgTable('phrases', {
  id: text('id').primaryKey(),
  english: text('english').notNull(),
  chinese: text('chinese').notNull(),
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
  chinese: text('chinese').notNull(),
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
  practiceContentCache: jsonb('practice_content_cache'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`)
})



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
  triggerTextCn: text('trigger_text_cn').notNull(),               // 触发文本（中文）
  triggerSpeakerRole: text('trigger_speaker_role').notNull(),     // 触发说话者角色
  scenarioHint: text('scenario_hint'),                            // 场景提示（英文）
  scenarioHintCn: text('scenario_hint_cn'),                       // 场景提示（中文）
  followUps: jsonb('follow_ups').notNull(),                       // FollowUp[]
  usageNote: text('usage_note'),                                  // 使用说明
  audioUrl: text('audio_url'),                                    // trigger_text 的真人音频（COS:/...）
  learnRequirement: text('learn_requirement').notNull(),          // 'speak_trigger' | 'speak_followup' | 'listen_only'
  order: integer('order').notNull(),                              // 在子场景中的排序（1-based）
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
})


// 子场景练习题表（新增）
export const subScenePracticeQuestions = pgTable('sub_scene_practice_questions', {
  id: text('id').primaryKey(),                                    // 格式: {subSceneId}_pq_{n}
  subSceneId: text('sub_scene_id').notNull().references(() => subScenes.id),
  type: text('type').notNull(),                                   // 题目类型（choice/fill_blank/speaking）
  order: integer('order').notNull(),                              // 题目顺序
  content: jsonb('content').notNull(),                            // 题目内容
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
})


// 导出新增类型
export type SubScene = typeof subScenes.$inferSelect
export type NewSubScene = typeof subScenes.$inferInsert
export type QAPair = typeof qaPairs.$inferSelect
export type NewQAPair = typeof qaPairs.$inferInsert
export type SubScenePracticeQuestion = typeof subScenePracticeQuestions.$inferSelect
export type NewSubScenePracticeQuestion = typeof subScenePracticeQuestions.$inferInsert
export type Topic = typeof topics.$inferSelect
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
 * 所有请求归属它。二期接入登录后，登录态产出 user_id 替换默认用户的解析，
 * 不需要再改表结构——`user_vocab.user_id` 已经是外键。
 *
 * 唯一性由上层的部分唯一索引保证（`WHERE is_default`），
 * 而不是靠应用层自觉：「同时有两个默认用户」是数据事故，必须由库挡住。
 */
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** 一期唯一的那条「当前用户」；改成 false 即可让位给真实登录用户 */
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})

export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert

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
  translation: text('translation'),                               // 中文释义（换行分隔义项）
  definition: text('definition'),                                 // 英文释义
  examples: jsonb('examples').default([]),                        // WordExample[]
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

