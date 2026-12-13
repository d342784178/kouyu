-- 单词功能（v1）：系统词库 + 用户复习册
-- 手写而非 drizzle-kit generate：当前 schema.ts 与 0001 快照已存在无关漂移
-- （qa_pairs 的 dialogue_mode / speaker_text 等），生成器会要求交互确认并夹带无关改动。
-- 本迁移只做 vocabulary / user_vocab 两张新表，与 temp/单词功能详细设计方案.md §4 一致。

CREATE TABLE IF NOT EXISTS "vocabulary" (
  "id" text PRIMARY KEY,
  "word" text NOT NULL,
  "type" text NOT NULL,
  "phonetic" text,
  "phonetic_us" text,
  "translation" text,
  "definition" text,
  "examples" jsonb DEFAULT '[]'::jsonb,
  "frequency" integer DEFAULT 0,
  "bnc" integer DEFAULT 0,
  "collins" integer,
  "oxford" boolean DEFAULT false,
  "exchange" text,
  "tags" jsonb DEFAULT '[]'::jsonb,
  "is_ielts" boolean DEFAULT false,
  "source" text DEFAULT 'ecdict',
  "created_at" timestamptz DEFAULT now(),
  "updated_at" timestamptz DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vocabulary_word_lower_idx" ON "vocabulary" (lower("word"));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vocabulary_bnc_idx" ON "vocabulary" ("bnc") WHERE "bnc" > 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_vocab" (
  "id" text PRIMARY KEY,
  "device_id" text NOT NULL,
  "vocab_id" text NOT NULL REFERENCES "vocabulary"("id"),
  "scene_id" text,
  "sentence" text,
  "status" text DEFAULT 'new',
  "ease" real DEFAULT 2.5,
  "interval_days" integer DEFAULT 0,
  "repetitions" integer DEFAULT 0,
  "due_at" timestamptz,
  "correct_count" integer DEFAULT 0,
  "wrong_count" integer DEFAULT 0,
  "created_at" timestamptz DEFAULT now(),
  "updated_at" timestamptz DEFAULT now(),
  CONSTRAINT "user_vocab_device_id_vocab_id_unique" UNIQUE("device_id", "vocab_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_vocab_device_idx" ON "user_vocab" ("device_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_vocab_due_idx" ON "user_vocab" ("device_id", "due_at") WHERE "due_at" IS NOT NULL;