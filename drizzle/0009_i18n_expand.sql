-- 0009 (expand, additive only): canonical/localized separation. No legacy column is dropped or renamed here.
CREATE TABLE IF NOT EXISTS content_localizations (
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  locale text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'stale')),
  source_hash text,
  hash_version text NOT NULL DEFAULT 'v1',
  source text NOT NULL DEFAULT 'llm' CHECK (source IN ('llm', 'legacy_zh', 'ecdict', 'manual', 'runtime')),
  model text,
  prompt_version text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, entity_id, locale),
  CONSTRAINT content_localizations_entity_type_check CHECK (entity_type IN (
    'topic', 'scene', 'sub_scene', 'qa_pair', 'practice_question',
    'phrase', 'phrase_example', 'vocabulary', 'dictionary'
  )),
  CONSTRAINT content_localizations_locale_check CHECK (locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  CONSTRAINT content_localizations_published_requires_hash CHECK (status <> 'published' OR source_hash IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS content_localizations_locale_type_status_idx
  ON content_localizations (locale, entity_type, status);
--> statement-breakpoint
ALTER TABLE qa_pairs ADD COLUMN IF NOT EXISTS learning_goal text;
--> statement-breakpoint
ALTER TABLE practice_attempts ADD COLUMN IF NOT EXISTS question_hash text;
--> statement-breakpoint
ALTER TABLE practice_attempts ADD COLUMN IF NOT EXISTS completed boolean;
--> statement-breakpoint
ALTER TABLE practice_attempts ADD COLUMN IF NOT EXISTS missing_slots jsonb;
--> statement-breakpoint
ALTER TABLE practice_attempts ADD COLUMN IF NOT EXISTS evidence jsonb;
--> statement-breakpoint
ALTER TABLE practice_attempts ADD COLUMN IF NOT EXISTS feedback_locale text NOT NULL DEFAULT 'zh';
--> statement-breakpoint
COMMENT ON COLUMN practice_attempts.feedback_locale IS 'Language of legacy reasoning; structured feedback is rendered in the reader''s current locale';
