CREATE TABLE ai_selections (
  account_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE capture_clarifications (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text_hash TEXT NOT NULL,
  original_text TEXT NOT NULL,
  timezone TEXT NOT NULL,
  area_id TEXT NULL,
  intent TEXT NOT NULL,
  round INTEGER NOT NULL DEFAULT 1 CHECK (round BETWEEN 1 AND 3),
  state_json TEXT NOT NULL,
  questions_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'expired')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_capture_clarifications_account ON capture_clarifications(account_id, created_at DESC);
