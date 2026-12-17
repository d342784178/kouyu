-- 0006_dictionaries.sql
-- 分类/难度枚举 key 化 + 通用字典表
--
-- 手写 SQL（与 0004/0005 一致，不走 drizzle-kit generate）：
-- drizzle/meta 只保留了 0000/0001 快照，generate 会试图补齐快照并夹带无关改动。
--
-- 设计：
-- 1. 改值前把 scenes/topics 的相关列快照到 _bak_0006_* 表（down 迁移与人工回查用）；
-- 2. 只按显式 VALUES 表改写命中的已知中文值；未命中的值原样保留，不读取数据做断言或校验；
-- 3. 建表/种子/备份/更新均可重复执行，数据一致性由 scripts/check-dictionary-consistency.mjs 单独检查。

CREATE TABLE IF NOT EXISTS "dictionaries" (
  "type" text NOT NULL,
  "key" text NOT NULL,
  "zh" text NOT NULL,
  "en" text,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "extra" jsonb DEFAULT '{}'::jsonb NOT NULL,
  CONSTRAINT "dictionaries_type_key_pk" PRIMARY KEY ("type", "key")
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "_bak_0006_scene_category" AS
  SELECT id, category, difficulty FROM scenes;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "_bak_0006_topic_category" AS
  SELECT id, category FROM topics;
--> statement-breakpoint

INSERT INTO "dictionaries" ("type", "key", "zh", "en", "sort_order", "extra") VALUES
  ('scene-category', 'travel',   '出国旅行', 'Travel Abroad',          1, '{}'),
  ('scene-category', 'food',     '日常餐饮', 'Food & Dining',          2, '{}'),
  ('scene-category', 'shop',     '购物消费', 'Shopping',               3, '{}'),
  ('scene-category', 'service',  '城市服务', 'Everyday Services',      4, '{}'),
  ('scene-category', 'transit',  '交通出行', 'Getting Around',         5, '{}'),
  ('scene-category', 'social',   '社交人际', 'Social & Relationships', 6, '{}'),
  ('scene-difficulty', 'beginner',     '初级', 'Beginner',     1, '{}'),
  ('scene-difficulty', 'intermediate', '中级', 'Intermediate', 2, '{}'),
  ('scene-difficulty', 'advanced',     '高级', 'Advanced',     3, '{}')
ON CONFLICT ("type", "key") DO UPDATE SET
  "zh" = EXCLUDED."zh",
  "en" = EXCLUDED."en",
  "sort_order" = EXCLUDED."sort_order";
--> statement-breakpoint

UPDATE scenes s SET category = v."key"
FROM (VALUES
  ('出国旅行','travel'),
  ('日常餐饮','food'),
  ('购物消费','shop'),
  ('城市服务','service'),
  ('交通出行','transit'),
  ('社交人际','social')
) AS v(zh, "key")
WHERE s.category = v.zh;
--> statement-breakpoint

UPDATE topics t SET category = v."key"
FROM (VALUES
  ('出国旅行','travel'),
  ('日常餐饮','food'),
  ('购物消费','shop'),
  ('城市服务','service'),
  ('交通出行','transit'),
  ('社交人际','social')
) AS v(zh, "key")
WHERE t.category = v.zh;
--> statement-breakpoint

UPDATE scenes s SET difficulty = v."key"
FROM (VALUES
  ('初级','beginner'),
  ('中级','intermediate'),
  ('高级','advanced')
) AS v(zh, "key")
WHERE s.difficulty = v.zh;
