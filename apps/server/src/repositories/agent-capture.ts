import type { Database } from "bun:sqlite";
import { createId } from "@malamin/core";

export type AgentCaptureStatus =
  | "waiting_for_user"
  | "waiting_for_confirmation"
  | "completed"
  | "failed"
  | "cancelled";

export type AgentCaptureSessionRow = {
  id: string;
  account_id: string;
  status: AgentCaptureStatus;
  original_text: string;
  timezone: string;
  answers_json: string;
  round: number;
  proposal_json: string | null;
  result_json: string | null;
  error_json: string | null;
  created_at: string;
  updated_at: string;
};

export function createAgentCaptureSession(
  db: Database,
  values: {
    accountId: string;
    status: AgentCaptureStatus;
    originalText: string;
    timezone: string;
    proposal?: unknown;
    createdAt: string;
  }
): AgentCaptureSessionRow {
  const id = createId("ags");
  db.query(
    `INSERT INTO agent_capture_sessions
      (id, account_id, status, original_text, timezone, answers_json, proposal_json,
       result_json, error_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '{}', ?, NULL, NULL, ?, ?)`
  ).run(
    id,
    values.accountId,
    values.status,
    values.originalText,
    values.timezone,
    values.proposal === undefined ? null : JSON.stringify(values.proposal),
    values.createdAt,
    values.createdAt
  );
  return getAgentCaptureSession(db, values.accountId, id)!;
}

export function getAgentCaptureSession(
  db: Database,
  accountId: string,
  sessionId: string
): AgentCaptureSessionRow | null {
  return (
    (db
      .query(
        `SELECT * FROM agent_capture_sessions WHERE id = ? AND account_id = ?`
      )
      .get(sessionId, accountId) as AgentCaptureSessionRow | null) ?? null
  );
}

export function updateAgentCaptureSession(
  db: Database,
  values: {
    accountId: string;
    sessionId: string;
    status: AgentCaptureStatus;
    answers?: Record<string, string>;
    round?: number;
    proposal?: unknown;
    result?: unknown;
    error?: unknown;
    updatedAt: string;
  }
): AgentCaptureSessionRow {
  db.query(
    `UPDATE agent_capture_sessions
     SET status = ?, answers_json = COALESCE(?, answers_json),
         round = COALESCE(?, round),
         proposal_json = COALESCE(?, proposal_json),
         result_json = COALESCE(?, result_json),
         error_json = COALESCE(?, error_json),
         updated_at = ?
     WHERE id = ? AND account_id = ?`
  ).run(
    values.status,
    values.answers === undefined ? null : JSON.stringify(values.answers),
    values.round ?? null,
    values.proposal === undefined ? null : JSON.stringify(values.proposal),
    values.result === undefined ? null : JSON.stringify(values.result),
    values.error === undefined ? null : JSON.stringify(values.error),
    values.updatedAt,
    values.sessionId,
    values.accountId
  );
  return getAgentCaptureSession(db, values.accountId, values.sessionId)!;
}

export function parseAgentCaptureAnswers(row: AgentCaptureSessionRow): Record<string, string> {
  try {
    const parsed = JSON.parse(row.answers_json) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string"
      )
    );
  } catch {
    return {};
  }
}
