-- 0016: unified harness wiring parity for capture and assistant sessions.
-- Fully additive: only ADD COLUMN; no table rewrite.

ALTER TABLE agent_capture_sessions ADD COLUMN proposal_ids_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE agent_capture_sessions ADD COLUMN receipt_json TEXT;
ALTER TABLE agent_capture_sessions ADD COLUMN pending_questions_json TEXT;

ALTER TABLE assistant_sessions ADD COLUMN messages_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE assistant_sessions ADD COLUMN pending_tool_call_id TEXT;
ALTER TABLE assistant_sessions ADD COLUMN pending_tool_name TEXT;
ALTER TABLE assistant_sessions ADD COLUMN pending_questions_json TEXT;
