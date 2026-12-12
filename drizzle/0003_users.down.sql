-- 回滚 0003_users：复习册归属退回 device_id。
-- 注意：device_id 在升级时被降级为可空，回滚前必须先把空值填补，
-- 否则 SET NOT NULL 会因存量空值失败。这里用 user_id 兜底——
-- 回滚后的设备归因不准确，但表结构与 0002 一致。

UPDATE "user_vocab" SET "device_id" = "user_id" WHERE "device_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "user_vocab" ALTER COLUMN "device_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "user_vocab" SET "id" = "device_id" || '_' || "vocab_id" WHERE "id" <> "device_id" || '_' || "vocab_id";
--> statement-breakpoint
ALTER TABLE "user_vocab" DROP CONSTRAINT IF EXISTS "user_vocab_user_id_vocab_id_unique";
--> statement-breakpoint
ALTER TABLE "user_vocab" ADD CONSTRAINT "user_vocab_device_id_vocab_id_unique" UNIQUE ("device_id", "vocab_id");
--> statement-breakpoint
ALTER TABLE "user_vocab" DROP CONSTRAINT IF EXISTS "user_vocab_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "user_vocab" DROP COLUMN IF EXISTS "user_id";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_vocab_device_idx" ON "user_vocab" ("device_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_vocab_due_idx" ON "user_vocab" ("device_id", "due_at") WHERE "due_at" IS NOT NULL;
--> statement-breakpoint
DROP INDEX IF EXISTS "user_vocab_user_created_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "user_vocab_user_due_idx";
--> statement-breakpoint
DROP INDEX IF EXISTS "users_single_default_idx";
--> statement-breakpoint
DROP TABLE IF EXISTS "users";
