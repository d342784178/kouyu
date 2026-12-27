-- 0008_drop_subscene_language_resources.sql
-- 0007 已把语言资源迁到 qa_pairs 并完成回填；这里删除 sub_scenes 上的旧真源。
-- IF EXISTS：迁移可重复执行，且兼容已手工删过列的环境。

ALTER TABLE "sub_scenes" DROP COLUMN IF EXISTS "vocabulary";
--> statement-breakpoint
ALTER TABLE "sub_scenes" DROP COLUMN IF EXISTS "patterns";
