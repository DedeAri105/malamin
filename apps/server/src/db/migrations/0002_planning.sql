CREATE TABLE planning_contexts (
  account_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  context_version INTEGER NOT NULL DEFAULT 1 CHECK (context_version >= 1),
  updated_at TEXT NOT NULL
);

CREATE TABLE preparation_proposals (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'template' CHECK (source IN ('ai_proposal', 'template', 'user')),
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'discarded')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_preparation_proposals_account_task ON preparation_proposals(account_id, task_id, created_at DESC);

CREATE TABLE preparation_steps (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  proposal_id TEXT NOT NULL REFERENCES preparation_proposals(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  estimated_minutes INTEGER NOT NULL CHECK (estimated_minutes BETWEEN 5 AND 1440),
  step_order INTEGER NOT NULL CHECK (step_order >= 1),
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'scheduled', 'completed', 'skipped')),
  energy_requirement TEXT NOT NULL DEFAULT 'medium' CHECK (energy_requirement IN ('low', 'medium', 'high')),
  source TEXT NOT NULL DEFAULT 'template' CHECK (source IN ('ai_proposal', 'template', 'user')),
  needs_confirmation INTEGER NOT NULL DEFAULT 1 CHECK (needs_confirmation IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_preparation_steps_proposal ON preparation_steps(proposal_id, step_order ASC);
CREATE INDEX idx_preparation_steps_account_task ON preparation_steps(account_id, task_id, step_order ASC);

CREATE TABLE plan_drafts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'awaiting_approval' CHECK (status IN ('draft', 'awaiting_approval', 'rejected', 'expired', 'applied')),
  version INTEGER NOT NULL DEFAULT 1,
  plan_hash TEXT NOT NULL,
  expected_context_version INTEGER NOT NULL,
  window_start_at TEXT NOT NULL,
  window_end_at TEXT NOT NULL,
  window_timezone TEXT NOT NULL,
  current_energy TEXT NOT NULL CHECK (current_energy IN ('low', 'medium', 'high')),
  policy_json TEXT NOT NULL,
  task_ids_json TEXT NOT NULL,
  preparation_steps_json TEXT NOT NULL,
  sessions_json TEXT NOT NULL,
  reasons_json TEXT NOT NULL,
  assumptions_json TEXT NOT NULL,
  conflicts_json TEXT NOT NULL,
  alternatives_json TEXT NOT NULL,
  diff_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_plan_drafts_account_created ON plan_drafts(account_id, created_at DESC);

CREATE TABLE approvals (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  draft_id TEXT NOT NULL REFERENCES plan_drafts(id) ON DELETE CASCADE,
  plan_hash TEXT NOT NULL,
  expected_context_version INTEGER NOT NULL,
  scope TEXT NOT NULL DEFAULT 'plan_and_preparation',
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'consumed')),
  token_hash TEXT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  decided_at TEXT NULL,
  consumed_at TEXT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_approvals_draft ON approvals(account_id, draft_id, created_at DESC);

CREATE TABLE plan_revisions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL CHECK (revision_number >= 1),
  source_draft_id TEXT NOT NULL REFERENCES plan_drafts(id),
  approval_id TEXT NOT NULL REFERENCES approvals(id),
  plan_hash TEXT NOT NULL,
  context_version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'superseded')),
  window_start_at TEXT NOT NULL,
  window_end_at TEXT NOT NULL,
  window_timezone TEXT NOT NULL,
  task_ids_json TEXT NOT NULL,
  preparation_steps_json TEXT NOT NULL,
  sessions_json TEXT NOT NULL,
  reasons_json TEXT NOT NULL,
  assumptions_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  superseded_at TEXT NULL,
  UNIQUE(account_id, revision_number)
);

CREATE UNIQUE INDEX idx_plan_revisions_single_active ON plan_revisions(account_id) WHERE status = 'active';
CREATE INDEX idx_plan_revisions_account_created ON plan_revisions(account_id, created_at DESC, id DESC);

CREATE TABLE reminders (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL REFERENCES plan_revisions(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  preparation_step_id TEXT NULL,
  session_id TEXT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('session_start', 'deadline_approaching')),
  title TEXT NOT NULL,
  action_label TEXT NOT NULL,
  scheduled_at TEXT NOT NULL,
  next_attempt_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'snoozed', 'delivered', 'dismissed', 'cancelled', 'failed')),
  retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_reminders_account_scheduled ON reminders(account_id, scheduled_at ASC, id ASC);
CREATE INDEX idx_reminders_account_status ON reminders(account_id, status);
CREATE INDEX idx_reminders_revision ON reminders(revision_id);
