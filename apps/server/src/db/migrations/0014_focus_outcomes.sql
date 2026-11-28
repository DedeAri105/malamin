CREATE TABLE focus_sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  preparation_step_id TEXT NULL REFERENCES preparation_steps(id) ON DELETE SET NULL,
  plan_session_id TEXT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
  started_at TEXT NOT NULL,
  ended_at TEXT NULL,
  notes TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_focus_sessions_single_active
  ON focus_sessions(account_id) WHERE status = 'active';
CREATE INDEX idx_focus_sessions_account_started
  ON focus_sessions(account_id, started_at DESC, id DESC);
CREATE INDEX idx_focus_sessions_task
  ON focus_sessions(account_id, task_id, started_at DESC);

CREATE TABLE outcomes (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  focus_session_id TEXT NOT NULL UNIQUE REFERENCES focus_sessions(id) ON DELETE CASCADE,
  result TEXT NOT NULL CHECK (result IN ('completed', 'partial', 'stuck', 'skipped')),
  actual_minutes INTEGER NOT NULL DEFAULT 0 CHECK (actual_minutes BETWEEN 0 AND 1440),
  notes TEXT NOT NULL DEFAULT '',
  barriers TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_outcomes_account_occurred
  ON outcomes(account_id, occurred_at DESC, id DESC);
CREATE INDEX idx_outcomes_task
  ON outcomes(account_id, task_id, occurred_at DESC);
