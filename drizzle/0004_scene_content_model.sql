-- 0004_scene_content_model: V5 内容模型（三层：scenes → sub_scenes → qa_pairs，练习题目挂在 qa_pair 上）
-- 手写而非 drizzle-kit generate：schema 与 0001 快照存在历史漂移，生成器会夹带无关改动；
-- 且本次需要库级守卫（type 三值 CHECK、(sub_scene_id, order) UNIQUE），生成器表达不出来。
-- 数据按设计文档第 0 步全部重建，所以旧练习表直接 DROP，不做数据迁移。

ALTER TABLE "scenes" DROP COLUMN IF EXISTS "practice_content_cache";
--> statement-breakpoint
-- learn_requirement 与 dialogue_mode 重复：它是「这条 qa 怎么练」的第二份真源，
-- 而真实答案是 dialogue_mode（user_responds / user_asks）。
ALTER TABLE "qa_pairs" DROP COLUMN IF EXISTS "learn_requirement";
--> statement-breakpoint
-- 语言资源主真源在 sub_scene：scene 级展示按 word/template 去重合并，不存储。
-- 先带默认值加列（250 行既有数据），再摘掉默认值，让「必须有值」由应用写入保证。
ALTER TABLE "sub_scenes" ADD COLUMN IF NOT EXISTS "vocabulary" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "sub_scenes" ADD COLUMN IF NOT EXISTS "patterns" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "sub_scenes" ALTER COLUMN "vocabulary" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "sub_scenes" ALTER COLUMN "patterns" DROP DEFAULT;
--> statement-breakpoint
DROP TABLE IF EXISTS "sub_scene_practice_questions";
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "practice_questions" (
  "id" text PRIMARY KEY NOT NULL,
  "sub_scene_id" text NOT NULL REFERENCES "sub_scenes"("id") ON DELETE CASCADE,
  "type" text NOT NULL,
  "qa_id" text NOT NULL REFERENCES "qa_pairs"("id") ON DELETE CASCADE,
  "order" integer NOT NULL,
  "level" text NOT NULL,
  "content" jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now(),
  "updated_at" timestamptz DEFAULT now()
);
--> statement-breakpoint
-- 题型只能三值：题型是两个维度（考什么 × 给不给支架）的枚举，不是自由标签。
ALTER TABLE "practice_questions" ADD CONSTRAINT "practice_questions_type_check"
  CHECK ("type" IN ('LISTENING', 'CONTROLLED_OUTPUT', 'FREE_OUTPUT'));
--> statement-breakpoint
-- 表达档位只能三值：否则「三档句型」的筛选会静默漏掉数据。
ALTER TABLE "practice_questions" ADD CONSTRAINT "practice_questions_level_check"
  CHECK ("level" IN ('basic', 'natural', 'polite'));
--> statement-breakpoint
-- 子场景内顺序唯一：旧数据出现过 6 处冲突，顺序是学习推进的依据，冲突即不可用。
CREATE UNIQUE INDEX IF NOT EXISTS "practice_questions_sub_scene_order_idx"
  ON "practice_questions" ("sub_scene_id", "order");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "practice_attempts" (
  "id" text PRIMARY KEY NOT NULL,
  "question_id" text NOT NULL REFERENCES "practice_questions"("id") ON DELETE CASCADE,
  "sub_scene_id" text NOT NULL REFERENCES "sub_scenes"("id") ON DELETE CASCADE,
  "raw_answer" text,
  "verdict" text NOT NULL,
  "hint_level" integer DEFAULT 0 NOT NULL,
  "attempt_no" integer NOT NULL,
  "reasoning" text,
  "created_at" timestamptz DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "practice_attempts" ADD CONSTRAINT "practice_attempts_verdict_check"
  CHECK ("verdict" IN ('correct', 'incorrect', 'skipped'));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "practice_attempts_sub_scene_idx"
  ON "practice_attempts" ("sub_scene_id", "created_at");
