-- 回滚：单词功能（v1）
-- 破坏性操作必须留回滚路径（P-19）。顺序与 up 相反：先删有外键的一侧。
DROP TABLE IF EXISTS "user_vocab";
--> statement-breakpoint
DROP TABLE IF EXISTS "vocabulary";
