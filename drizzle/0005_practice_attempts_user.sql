-- 0005_practice_attempts_user: 练习作答按用户隔离
--
-- 为什么必须现在加而不是等登录：没有归属列时，进度查询只能按 sub_scene_id 聚合，
-- 所有访客的作答被合并成同一份进度——大纲页的「已完成 3/4」「继续上次」显示的是
-- 陌生人的进度，复盘统计同样失真。一期 user_id 恒指向 users 里 is_default 那条
-- （解析在 src/lib/vocab/server/identity.ts），二期换成会话解析，表不用再改。
--
-- 存量数据：练习功能刚上线，practice_attempts 里只有本地验证产生的记录，
-- 全部归属默认用户即可——这不是"猜一个值"，而是这些记录本来就来自同一个学习者。

-- 三步走，不能一步到位：① 先加可空列，存量行还没有值；
-- ② 回填默认用户；③ 再收紧为 NOT NULL + 外键。
-- 一步到位会让存量行在 ALTER 那一刻违反约束。
ALTER TABLE "practice_attempts" ADD COLUMN IF NOT EXISTS "user_id" text;
--> statement-breakpoint
UPDATE "practice_attempts" SET "user_id" = 'local-default' WHERE "user_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "practice_attempts" ALTER COLUMN "user_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "practice_attempts" DROP CONSTRAINT IF EXISTS "practice_attempts_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "practice_attempts" ADD CONSTRAINT "practice_attempts_user_id_users_id_fk"
  FOREIGN KEY ("user_id") REFERENCES "users"("id");
--> statement-breakpoint
-- 进度查询按 (user_id, sub_scene_id) 走：旧索引只有 sub_scene_id，
-- 加成用户维度后必须能同时命中两列，否则退化成扫全表。
DROP INDEX IF EXISTS "practice_attempts_sub_scene_idx";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "practice_attempts_user_sub_scene_idx"
  ON "practice_attempts" ("user_id", "sub_scene_id", "created_at");
