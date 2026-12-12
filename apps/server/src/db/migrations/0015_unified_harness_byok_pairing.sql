-- 0015: unified harness conversation state, BYOK selection modes, planning strategy, and device pairing tokens.
-- Fully additive: only ADD COLUMN, CREATE TABLE, and CREATE INDEX; no table rewrite.

ALTER TABLE agent_capture_sessions ADD COLUMN messages_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE agent_capture_sessions ADD COLUMN pending_tool_call_id TEXT;
ALTER TABLE agent_capture_sessions ADD COLUMN pending_tool_name TEXT;
ALTER TABLE agent_capture_sessions ADD COLUMN session_mode TEXT NOT NULL DEFAULT 'quick';

ALTER TABLE commitments ADD COLUMN block_kind TEXT NOT NULL DEFAULT 'fixed' CHECK (block_kind IN ('fixed', 'flexible'));

ALTER TABLE plan_drafts ADD COLUMN strategy_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE plan_revisions ADD COLUMN strategy_json TEXT NOT NULL DEFAULT '{}';

ALTER TABLE availability ADD COLUMN focus_start TEXT;
ALTER TABLE availability ADD COLUMN focus_end TEXT;
ALTER TABLE availability ADD COLUMN preferred_session_minutes INTEGER;
ALTER TABLE availability ADD COLUMN preferred_break_minutes INTEGER;

ALTER TABLE ai_selections ADD COLUMN mode TEXT NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'manual'));
ALTER TABLE ai_selections ADD COLUMN overrides_json TEXT NOT NULL DEFAULT '{}';

CREATE TABLE device_pairing_tokens (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  device_hint TEXT,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_device_pairing_tokens_account_expires
  ON device_pairing_tokens(account_id, expires_at);
