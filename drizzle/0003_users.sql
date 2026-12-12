-- 0003_users: 引入 users 表，把复习册归属从 device_id 改为 user_id。
-- 手写而非 drizzle-kit generate：schema.ts 与 0001 快照存在历史漂移（qa_pairs 的
-- dialogue_mode / speaker_text），生成器会要求交互确认并夹带无关改动。
-- 目标：身份的唯一真源是一条服务端记录，而不是浏览器里的字符串。

CREATE TABLE IF NOT EXISTS "users" (
  "id" text PRIMARY KEY,
  "name" text NOT NULL,
  "is_default" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz DEFAULT now(),
  "updated_at" timestamptz DEFAULT now()
);
--> statement-breakpoint
-- 默认用户只能有一个。用部分唯一索引表达，而不是靠应用层自觉：
-- 「同时存在两个默认用户」会让所有请求归属不确定，属于数据事故。
CREATE UNIQUE INDEX IF NOT EXISTS "users_single_default_idx" ON "users" ("is_default") WHERE "is_default";
--> statement-breakpoint
-- 一期唯一的那个用户。id 用固定值，便于排查与手工迁移。
INSERT INTO "users" ("id", "name", "is_default")
VALUES ('local-default', '本地默认用户', true)
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
-- user_vocab 增加 user_id。三步走，不能一步到位：
-- ① 先加可空列，存量行还没有值；② 回填到默认用户；③ 再收紧为 NOT NULL + 外键。
-- 一步到位会让存量行在 ALTER 那一刻违反约束。
ALTER TABLE "user_vocab" ADD COLUMN IF NOT EXISTS "user_id" text;
--> statement-breakpoint
UPDATE "user_vocab" SET "user_id" = 'local-default' WHERE "user_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "user_vocab" ALTER COLUMN "user_id" SET NOT NULL;
--> statement-breakpoint
-- 去重：多个设备合并到同一用户后，同一个词会出现多行，直接建唯一约束会撞键。
-- 这一步不是「顺手清理」，而是合并的必然结果——一台设备一个收藏集合，
-- 合并成一个用户后同一 (user_id, vocab_id) 只能留一条。
-- 取值口径：保留最早那条（created_at 决定复习册排序，不能被后来的收藏覆盖），
-- 但来源句与场景取最新非空值——那句话才是用户最后一次见到它的上下文。
UPDATE "user_vocab" k SET
  "sentence" = COALESCE((
    SELECT x."sentence" FROM "user_vocab" x
    WHERE x."user_id" = k."user_id" AND x."vocab_id" = k."vocab_id" AND x."sentence" IS NOT NULL
    ORDER BY x."created_at" DESC LIMIT 1
  ), k."sentence"),
  "scene_id" = COALESCE((
    SELECT x."scene_id" FROM "user_vocab" x
    WHERE x."user_id" = k."user_id" AND x."vocab_id" = k."vocab_id" AND x."scene_id" IS NOT NULL
    ORDER BY x."created_at" DESC LIMIT 1
  ), k."scene_id")
WHERE EXISTS (
  SELECT 1 FROM "user_vocab" d
  WHERE d."user_id" = k."user_id" AND d."vocab_id" = k."vocab_id"
    AND (d."created_at" < k."created_at" OR (d."created_at" = k."created_at" AND d."id" < k."id"))
) = false;
--> statement-breakpoint
DELETE FROM "user_vocab" uv USING "user_vocab" keep
WHERE uv."user_id" = keep."user_id"
  AND uv."vocab_id" = keep."vocab_id"
  AND (uv."created_at" > keep."created_at"
       OR (uv."created_at" = keep."created_at" AND uv."id" > keep."id"));
--> statement-breakpoint
ALTER TABLE "user_vocab" DROP CONSTRAINT IF EXISTS "user_vocab_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "user_vocab" ADD CONSTRAINT "user_vocab_user_id_users_id_fk"
  FOREIGN KEY ("user_id") REFERENCES "users"("id");
--> statement-breakpoint
-- device_id 降级为来源归因：不再必填、不再承担唯一性。
ALTER TABLE "user_vocab" ALTER COLUMN "device_id" DROP NOT NULL;
--> statement-breakpoint
-- 主键从 {deviceId}_{sw} 迁移到 {userId}_{sw}，并把唯一约束换成 (user_id, vocab_id)。
-- 先重建 id，再换约束：反过来会在窗口期内出现「约束要求新列、id 还是旧值」的矛盾。
UPDATE "user_vocab" SET "id" = "user_id" || '_' || "vocab_id" WHERE "id" <> "user_id" || '_' || "vocab_id";
--> statement-breakpoint
ALTER TABLE "user_vocab" DROP CONSTRAINT IF EXISTS "user_vocab_device_id_vocab_id_unique";
--> statement-breakpoint
ALTER TABLE "user_vocab" ADD CONSTRAINT "user_vocab_user_id_vocab_id_unique" UNIQUE ("user_id", "vocab_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_vocab_user_created_idx" ON "user_vocab" ("user_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_vocab_user_due_idx" ON "user_vocab" ("user_id", "due_at") WHERE "due_at" IS NOT NULL;
--> statement-breakpoint
DROP INDEX IF EXISTS "user_vocab_device_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "user_vocab_due_idx";
