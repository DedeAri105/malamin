-- Rebuild assistant_proposals to add 'schedule_direct_block' to action_type CHECK
-- and 'reverted' to status CHECK for Smart Auto-Execute + Undo.
CREATE TABLE assistant_proposals_next (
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
    'archive_task',
    'reschedule_plan',
    'schedule_direct_block'
  )),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  diff_json TEXT NOT NULL,
  proposal_hash TEXT NOT NULL,
  expected_context_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'reverted')),
  applied_resource_id TEXT NULL,
  decided_at TEXT NULL,
  created_at TEXT NOT NULL
);

INSERT INTO assistant_proposals_next
  (id, session_id, message_id, account_id, action_type, title, summary,
   payload_json, diff_json, proposal_hash, expected_context_version,
   status, applied_resource_id, decided_at, created_at)
SELECT
  id, session_id, message_id, account_id, action_type, title, summary,
  payload_json, diff_json, proposal_hash, expected_context_version,
  status, applied_resource_id, decided_at, created_at
FROM assistant_proposals;

DROP TABLE assistant_proposals;

ALTER TABLE assistant_proposals_next RENAME TO assistant_proposals;

CREATE INDEX idx_assistant_proposals_session_created
  ON assistant_proposals(session_id, created_at ASC);

CREATE INDEX idx_assistant_proposals_account_status
  ON assistant_proposals(account_id, status);
