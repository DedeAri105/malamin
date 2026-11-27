CREATE TABLE assistant_sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_assistant_sessions_account_updated
  ON assistant_sessions(account_id, updated_at DESC);

CREATE TABLE assistant_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES assistant_sessions(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  provider_status TEXT NOT NULL DEFAULT 'not_used',
  tools_used TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE INDEX idx_assistant_messages_session_created
  ON assistant_messages(session_id, created_at ASC);

CREATE TABLE assistant_proposals (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES assistant_sessions(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES assistant_messages(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action_type TEXT NOT NULL CHECK (action_type IN (
    'update_availability',
    'create_commitment',
    'update_commitment',
    'cancel_commitment',
    'create_task_draft',
    'update_task',
    'archive_task'
  )),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  diff_json TEXT NOT NULL,
  proposal_hash TEXT NOT NULL,
  expected_context_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  applied_resource_id TEXT NULL,
  decided_at TEXT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_assistant_proposals_session_created
  ON assistant_proposals(session_id, created_at ASC);

CREATE INDEX idx_assistant_proposals_account_status
  ON assistant_proposals(account_id, status);
