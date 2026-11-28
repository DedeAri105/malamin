ALTER TABLE plan_drafts
  ADD COLUMN distribution TEXT NOT NULL DEFAULT 'auto'
  CHECK (distribution IN ('auto', 'same_day', 'spread_days'));

ALTER TABLE plan_drafts
  ADD COLUMN session_overrides_json TEXT NOT NULL DEFAULT '[]';
