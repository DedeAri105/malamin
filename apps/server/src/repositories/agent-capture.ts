import type { Database } from "bun:sqlite";
import { createId, storageFailure } from "@malamin/core";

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
  commit_token: string | null;
  messages_json: string;
  pending_tool_call_id: string | null;
  pending_tool_name: string | null;
  proposal_ids_json: string;
  receipt_json: string | null;
  pending_questions_json: string | null;
  session_mode: string;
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
    proposalIds?: unknown[];
    receipt?: unknown;
    pendingQuestions?: unknown;
    createdAt: string;
  }
): AgentCaptureSessionRow {
  const id = createId("ags");
  db.query(
    `INSERT INTO agent_capture_sessions
      (id, account_id, status, original_text, timezone, answers_json, proposal_json,
       result_json, error_json, proposal_ids_json, receipt_json, pending_questions_json,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '{}', ?, NULL, NULL, ?, ?, ?, ?, ?)`
  ).run(
    id,
    values.accountId,
    values.status,
    values.originalText,
    values.timezone,
    values.proposal === undefined ? null : JSON.stringify(values.proposal),
    JSON.stringify(values.proposalIds ?? []),
    values.receipt === undefined ? null : JSON.stringify(values.receipt),
    values.pendingQuestions === undefined ? null : JSON.stringify(values.pendingQuestions),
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
    commitToken?: string | null;
    messages?: unknown[];
    pendingToolCallId?: string | null;
    pendingToolName?: string | null;
    proposalIds?: unknown[];
    receipt?: unknown;
    pendingQuestions?: unknown;
    sessionMode?: string;
    expectedStatus?: AgentCaptureStatus;
    expectedRound?: number;
    expectedCommitToken?: string | null;
    updatedAt: string;
  }
): AgentCaptureSessionRow | null {
  const assignments = [
    "status = ?",
    "answers_json = COALESCE(?, answers_json)",
    "round = COALESCE(?, round)",
    "proposal_json = COALESCE(?, proposal_json)",
    "result_json = COALESCE(?, result_json)",
    "error_json = ?",
    "messages_json = COALESCE(?, messages_json)",
    "updated_at = ?"
  ];
  const parameters: Array<string | number | null> = [
    values.status,
    values.answers === undefined ? null : JSON.stringify(values.answers),
    values.round ?? null,
    values.proposal === undefined ? null : JSON.stringify(values.proposal),
    values.result === undefined ? null : JSON.stringify(values.result),
    values.error === undefined ? null : JSON.stringify(values.error),
    values.messages === undefined ? null : JSON.stringify(values.messages),
    values.updatedAt
  ];
  if (values.commitToken !== undefined) {
    assignments.push("commit_token = ?");
    parameters.push(values.commitToken);
  }

  if (values.pendingToolCallId !== undefined) {
    assignments.push("pending_tool_call_id = ?");
    parameters.push(values.pendingToolCallId);
  }
  if (values.pendingToolName !== undefined) {
    assignments.push("pending_tool_name = ?");
    parameters.push(values.pendingToolName);
  }
  if (values.sessionMode !== undefined) {
    assignments.push("session_mode = ?");
    parameters.push(values.sessionMode);
  }
  if (values.proposalIds !== undefined) {
    assignments.push("proposal_ids_json = ?");
    parameters.push(JSON.stringify(values.proposalIds));
  }
  if (values.receipt !== undefined) {
    assignments.push("receipt_json = ?");
    parameters.push(values.receipt === null ? null : JSON.stringify(values.receipt));
  }
  if (values.pendingQuestions !== undefined) {
    assignments.push("pending_questions_json = ?");
    parameters.push(
      values.pendingQuestions === null ? null : JSON.stringify(values.pendingQuestions)
    );
  }
  const conditions = ["id = ?", "account_id = ?"];
  parameters.push(values.sessionId, values.accountId);
  if (values.expectedStatus !== undefined) {
    conditions.push("status = ?");
    parameters.push(values.expectedStatus);
  }
  if (values.expectedRound !== undefined) {
    conditions.push("round = ?");
    parameters.push(values.expectedRound);
  }
  if (values.expectedCommitToken !== undefined) {
    conditions.push("commit_token IS ?");
    parameters.push(values.expectedCommitToken);
  }

  const result = db
    .query(
      `UPDATE agent_capture_sessions SET ${assignments.join(", ")} WHERE ${conditions.join(" AND ")}`
    )
    .run(...parameters);
  if (result.changes === 0) return null;
  return getAgentCaptureSession(db, values.accountId, values.sessionId);
}

function parseSessionJson<T>(field: string, raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    // Corrupt persisted session state must fail closed instead of silently
    // looking like an empty conversation or an unanswered session.
    throw storageFailure(
      new Error(`State sesi capture rusak pada ${field}: ${error instanceof Error ? error.message : String(error)}`)
    );
  }
}

export function parseAgentCaptureAnswers(row: AgentCaptureSessionRow): Record<string, string> {
  const parsed = parseSessionJson<unknown>("answers_json", row.answers_json);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw storageFailure(new Error("State sesi capture rusak pada answers_json."));
  }
  return Object.fromEntries(
    Object.entries(parsed as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string"
    )
  );
}

export function parseAgentCaptureMessages(row: AgentCaptureSessionRow): unknown[] {
  const parsed = parseSessionJson<unknown>("messages_json", row.messages_json);
  if (!Array.isArray(parsed)) {
    throw storageFailure(new Error("State sesi capture rusak pada messages_json."));
  }
  return parsed;
}

export function parseAgentCaptureProposalIds(row: AgentCaptureSessionRow): string[] {
  const parsed = parseSessionJson<unknown>("proposal_ids_json", row.proposal_ids_json);
  if (!Array.isArray(parsed)) {
    throw storageFailure(new Error("State sesi capture rusak pada proposal_ids_json."));
  }
  return parsed.filter((value): value is string => typeof value === "string");
}

export function parseAgentCaptureReceipt(row: AgentCaptureSessionRow): unknown | null {
  if (!row.receipt_json) return null;
  return parseSessionJson<unknown>("receipt_json", row.receipt_json);
}

export function parseAgentCapturePendingQuestions(row: AgentCaptureSessionRow): unknown[] {
  if (!row.pending_questions_json) return [];
  const parsed = parseSessionJson<unknown>("pending_questions_json", row.pending_questions_json);
  if (!Array.isArray(parsed)) {
    throw storageFailure(new Error("State sesi capture rusak pada pending_questions_json."));
  }
  return parsed;
}
