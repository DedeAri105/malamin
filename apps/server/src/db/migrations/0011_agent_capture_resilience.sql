ALTER TABLE agent_capture_sessions ADD COLUMN commit_token TEXT NULL;
ALTER TABLE commitments ADD COLUMN capture_origin_id TEXT NULL;

CREATE INDEX idx_commitments_capture_origin
  ON commitments(account_id, capture_origin_id);
