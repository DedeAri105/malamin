CREATE TABLE agent_capture_sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (
    status IN ('waiting_for_user', 'waiting_for_confirmation', 'completed', 'failed', 'cancelled')
  ),
  original_text TEXT NOT NULL,
  timezone TEXT NOT NULL,
  answers_json TEXT NOT NULL DEFAULT '{}',
  round INTEGER NOT NULL DEFAULT 0,
  proposal_json TEXT NULL,
  result_json TEXT NULL,
  error_json TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_agent_capture_sessions_account_updated
  ON agent_capture_sessions(account_id, updated_at DESC);
