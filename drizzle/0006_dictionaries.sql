-- 0006_dictionaries.sql
-- 分类/难度枚举 key 化 + 通用字典表
--
-- 手写 SQL（与 0004/0005 一致，不走 drizzle-kit generate）：
-- drizzle/meta 只保留了 0000/0001 快照，generate 会试图补齐快照并夹带无关改动。
--
-- 安全设计：
-- 1. 改值前把 scenes/topics 的相关列快照到 _bak_0006_* 表（down 迁移与人工回查用）；
-- 2. 改值前后各做一次断言：未知值直接 RAISE 中止，不会静默映射错；
-- 3. 映射用显式双射 VALUES 表，一条 SQL 可审阅全部 6+3 组对应关系。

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

DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(DISTINCT category, ', ') INTO bad
  FROM scenes WHERE category NOT IN ('出国旅行','日常餐饮','购物消费','城市服务','交通出行','社交人际');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '0006 pre-check failed: scenes.category has unexpected values: %', bad;
  END IF;

  SELECT string_agg(DISTINCT category, ', ') INTO bad
  FROM topics WHERE category NOT IN ('出国旅行','日常餐饮','购物消费','城市服务','交通出行','社交人际');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '0006 pre-check failed: topics.category has unexpected values: %', bad;
  END IF;

  SELECT string_agg(DISTINCT difficulty, ', ') INTO bad
  FROM scenes WHERE difficulty NOT IN ('初级','中级','高级');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '0006 pre-check failed: scenes.difficulty has unexpected values: %', bad;
  END IF;
END $$;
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
--> statement-breakpoint

DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(DISTINCT s.category, ', ') INTO bad
  FROM scenes s
  WHERE NOT EXISTS (
    SELECT 1 FROM dictionaries d WHERE d.type = 'scene-category' AND d."key" = s.category
  );
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '0006 post-check failed: scenes.category has keys outside dictionaries: %', bad;
  END IF;

  SELECT string_agg(DISTINCT t.category, ', ') INTO bad
  FROM topics t
  WHERE NOT EXISTS (
    SELECT 1 FROM dictionaries d WHERE d.type = 'scene-category' AND d."key" = t.category
  );
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '0006 post-check failed: topics.category has keys outside dictionaries: %', bad;
  END IF;

  SELECT string_agg(DISTINCT s.difficulty, ', ') INTO bad
  FROM scenes s
  WHERE NOT EXISTS (
    SELECT 1 FROM dictionaries d WHERE d.type = 'scene-difficulty' AND d."key" = s.difficulty
  );
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '0006 post-check failed: scenes.difficulty has keys outside dictionaries: %', bad;
  END IF;
END $$;
