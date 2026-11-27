ALTER TABLE plan_drafts
  ADD COLUMN planning_source TEXT NOT NULL DEFAULT 'deterministic'
  CHECK (planning_source IN ('ai', 'deterministic'));

ALTER TABLE plan_revisions
  ADD COLUMN planning_source TEXT NOT NULL DEFAULT 'deterministic'
  CHECK (planning_source IN ('ai', 'deterministic'));
