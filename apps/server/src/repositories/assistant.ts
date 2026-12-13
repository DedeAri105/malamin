import type { Database } from "bun:sqlite";
import {
  assistantScheduleDiffSchema,
  storageFailure,
  type AssistantMessage,
  type AssistantProposal,
  type AssistantProposalActionType,
  type AssistantProposalDiffItem,
  type AssistantProposalStatus,
  type AssistantScheduleDiff,
  type AssistantSessionDetail,
  type AssistantSessionSummary,
  type CaptureProviderStatus
} from "@malamin/core";

export type AssistantSessionRow = {
  id: string;
  account_id: string;
  title: string;
  messages_json: string;
  pending_tool_call_id: string | null;
  pending_tool_name: string | null;
  pending_questions_json: string | null;
  created_at: string;
  updated_at: string;
};

export type AssistantSessionWithCountsRow = AssistantSessionRow & {
  message_count: number;
  pending_proposals_count: number;
};

export type AssistantMessageRow = {
  id: string;
  session_id: string;
  account_id: string;
  role: "user" | "assistant";
  content: string;
  provider_status: string;
  tools_used: string;
  input_tokens: number | null;
  context_window: number | null;
  created_at: string;
};

export type AssistantProposalRow = {
  id: string;
  session_id: string;
  message_id: string;
  account_id: string;
  action_type: AssistantProposalActionType;
  title: string;
  summary: string;
  payload_json: string;
  diff_json: string;
  proposal_hash: string;
  expected_context_version: number;
  status: AssistantProposalStatus;
  applied_resource_id: string | null;
  decided_at: string | null;
  created_at: string;
};

function parseJsonArray<T>(raw: string): T[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function toAssistantSessionSummary(
  row: AssistantSessionWithCountsRow
): AssistantSessionSummary {
  return {
    id: row.id,
    title: row.title,
    created_at: row.created_at,
    updated_at: row.updated_at,
    message_count: Number(row.message_count ?? 0),
    pending_proposals_count: Number(row.pending_proposals_count ?? 0)
  };
}

export function toAssistantMessage(row: AssistantMessageRow): AssistantMessage {
  return {
    id: row.id,
    session_id: row.session_id,
    role: row.role,
    content: row.content,
    provider_status: row.provider_status as CaptureProviderStatus,
    tools_used: parseJsonArray<string>(row.tools_used).filter(
      (item): item is string => typeof item === "string"
    ),
    input_tokens: row.input_tokens === null ? null : Number(row.input_tokens),
    context_window: row.context_window === null ? null : Number(row.context_window),
    created_at: row.created_at
  };
}

function parsePayloadMeta(payloadJson: string): {
  scheduleDiff: AssistantScheduleDiff | null;
  autoApplied: boolean;
  hasUndoSnapshot: boolean;
} {
  try {
    const parsed: unknown = JSON.parse(payloadJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { scheduleDiff: null, autoApplied: false, hasUndoSnapshot: false };
    }
    const obj = parsed as Record<string, unknown>;
    let scheduleDiff: AssistantScheduleDiff | null = null;
    if (obj.schedule_diff) {
      const validated = assistantScheduleDiffSchema.safeParse(obj.schedule_diff);
      if (validated.success) scheduleDiff = validated.data;
    }
    const autoApplied = obj.auto_applied === true;
    const hasUndoSnapshot =
      Boolean(obj.undo_snapshot) &&
      typeof obj.undo_snapshot === "object" &&
      !Array.isArray(obj.undo_snapshot);
    return { scheduleDiff, autoApplied, hasUndoSnapshot };
  } catch {
    return { scheduleDiff: null, autoApplied: false, hasUndoSnapshot: false };
  }
}

export function toAssistantProposal(row: AssistantProposalRow): AssistantProposal {
  const meta = parsePayloadMeta(row.payload_json);
  return {
    id: row.id,
    session_id: row.session_id,
    message_id: row.message_id,
    action_type: row.action_type,
    title: row.title,
    summary: row.summary,
    diff: parseJsonArray<AssistantProposalDiffItem>(row.diff_json),
    schedule_diff: meta.scheduleDiff,
    auto_applied: meta.autoApplied,
    can_undo: row.status === "approved" && meta.hasUndoSnapshot,
    proposal_hash: row.proposal_hash,
    expected_context_version: row.expected_context_version,
    status: row.status,
    applied_resource_id: row.applied_resource_id,
    decided_at: row.decided_at,
    created_at: row.created_at
  };
}

export function listAssistantSessions(
  db: Database,
  accountId: string,
  limit = 50
): AssistantSessionSummary[] {
  const rows = db
    .query(
      `SELECT
         s.*,
         (SELECT COUNT(*) FROM assistant_messages m WHERE m.session_id = s.id AND m.account_id = s.account_id) AS message_count,
         (SELECT COUNT(*) FROM assistant_proposals p WHERE p.session_id = s.id AND p.account_id = s.account_id AND p.status = 'pending') AS pending_proposals_count
       FROM assistant_sessions s
       WHERE s.account_id = ?
       ORDER BY s.updated_at DESC, s.id DESC
       LIMIT ?`
    )
    .all(accountId, limit) as AssistantSessionWithCountsRow[];
  return rows.map(toAssistantSessionSummary);
}

export function getAssistantSessionRow(
  db: Database,
  accountId: string,
  sessionId: string
): AssistantSessionRow | null {
  return (
    (db
      .query("SELECT * FROM assistant_sessions WHERE account_id = ? AND id = ?")
      .get(accountId, sessionId) as AssistantSessionRow | null) ?? null
  );
}

export function getAssistantSessionSummary(
  db: Database,
  accountId: string,
  sessionId: string
): AssistantSessionSummary | null {
  const row = db
    .query(
      `SELECT
         s.*,
         (SELECT COUNT(*) FROM assistant_messages m WHERE m.session_id = s.id AND m.account_id = s.account_id) AS message_count,
         (SELECT COUNT(*) FROM assistant_proposals p WHERE p.session_id = s.id AND p.account_id = s.account_id AND p.status = 'pending') AS pending_proposals_count
       FROM assistant_sessions s
       WHERE s.account_id = ? AND s.id = ?`
    )
    .get(accountId, sessionId) as AssistantSessionWithCountsRow | null;
  return row ? toAssistantSessionSummary(row) : null;
}

export function createAssistantSession(
  db: Database,
  values: {
    id: string;
    accountId: string;
    title: string;
    createdAt: string;
    updatedAt: string;
  }
): AssistantSessionSummary {
  db.prepare(
    `INSERT INTO assistant_sessions (id, account_id, title, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(values.id, values.accountId, values.title, values.createdAt, values.updatedAt);

  const summary = getAssistantSessionSummary(db, values.accountId, values.id);
  if (!summary) throw storageFailure(new Error("Assistant session tidak tersimpan"));
  return summary;
}

export function updateAssistantSessionTitle(
  db: Database,
  accountId: string,
  sessionId: string,
  title: string,
  updatedAt: string
): void {
  db.prepare(
    `UPDATE assistant_sessions
     SET title = ?, updated_at = ?
     WHERE account_id = ? AND id = ?`
  ).run(title, updatedAt, accountId, sessionId);
}

export function touchAssistantSession(
  db: Database,
  accountId: string,
  sessionId: string,
  updatedAt: string
): void {
  db.prepare(
    `UPDATE assistant_sessions
     SET updated_at = ?
     WHERE account_id = ? AND id = ?`
  ).run(updatedAt, accountId, sessionId);
}

export function updateAssistantSessionHarnessState(
  db: Database,
  values: {
    accountId: string;
    sessionId: string;
    messages?: unknown[];
    pendingToolCallId?: string | null;
    pendingToolName?: string | null;
    pendingQuestions?: unknown;
    updatedAt: string;
  }
): AssistantSessionRow | null {
  const assignments = ["updated_at = ?"];
  const parameters: Array<string | null> = [values.updatedAt];
  if (values.messages !== undefined) {
    assignments.push("messages_json = ?");
    parameters.push(JSON.stringify(values.messages));
  }
  if (values.pendingToolCallId !== undefined) {
    assignments.push("pending_tool_call_id = ?");
    parameters.push(values.pendingToolCallId);
  }
  if (values.pendingToolName !== undefined) {
    assignments.push("pending_tool_name = ?");
    parameters.push(values.pendingToolName);
  }
  if (values.pendingQuestions !== undefined) {
    assignments.push("pending_questions_json = ?");
    parameters.push(
      values.pendingQuestions === null ? null : JSON.stringify(values.pendingQuestions)
    );
  }
  parameters.push(values.accountId, values.sessionId);
  db.prepare(
    `UPDATE assistant_sessions SET ${assignments.join(", ")} WHERE account_id = ? AND id = ?`
  ).run(...parameters);
  return getAssistantSessionRow(db, values.accountId, values.sessionId);
}

export function parseAssistantSessionMessages(row: AssistantSessionRow): unknown[] {
  return parseJsonArray<unknown>(row.messages_json);
}

export function parseAssistantSessionPendingQuestions(row: AssistantSessionRow): unknown[] {
  if (!row.pending_questions_json) return [];
  return parseJsonArray<unknown>(row.pending_questions_json);
}

export function deleteAssistantSession(
  db: Database,
  accountId: string,
  sessionId: string
): boolean {
  const result = db
    .prepare("DELETE FROM assistant_sessions WHERE account_id = ? AND id = ?")
    .run(accountId, sessionId);
  return result.changes > 0;
}

export function insertAssistantMessage(
  db: Database,
  values: {
    id: string;
    sessionId: string;
    accountId: string;
    role: "user" | "assistant";
    content: string;
    providerStatus: CaptureProviderStatus;
    toolsUsed: string[];
    inputTokens?: number | null;
    contextWindow?: number | null;
    createdAt: string;
  }
): AssistantMessageRow {
  db.prepare(
    `INSERT INTO assistant_messages
      (id, session_id, account_id, role, content, provider_status, tools_used, input_tokens, context_window, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    values.id,
    values.sessionId,
    values.accountId,
    values.role,
    values.content,
    values.providerStatus,
    JSON.stringify(values.toolsUsed),
    values.inputTokens ?? null,
    values.contextWindow ?? null,
    values.createdAt
  );

  const row = db
    .query("SELECT * FROM assistant_messages WHERE account_id = ? AND id = ?")
    .get(values.accountId, values.id) as AssistantMessageRow | null;
  if (!row) throw storageFailure(new Error("Assistant message tidak tersimpan"));
  return row;
}

export function listAssistantMessagesForSession(
  db: Database,
  accountId: string,
  sessionId: string
): AssistantMessage[] {
  const rows = db
    .query(
      `SELECT id, session_id, account_id, role, content, provider_status, tools_used, input_tokens, context_window, created_at
       FROM assistant_messages
       WHERE account_id = ? AND session_id = ?
       ORDER BY created_at ASC, rowid ASC`
    )
    .all(accountId, sessionId) as AssistantMessageRow[];
  return rows.map(toAssistantMessage);
}

export function deleteAssistantMessagesByIds(
  db: Database,
  accountId: string,
  sessionId: string,
  messageIds: readonly string[]
): void {
  if (messageIds.length === 0) return;
  const placeholders = messageIds.map(() => "?").join(", ");
  db.prepare(
    `DELETE FROM assistant_messages
     WHERE account_id = ? AND session_id = ? AND id IN (${placeholders})`
  ).run(accountId, sessionId, ...messageIds);
}

export function listAssistantProposalsForMessage(
  db: Database,
  accountId: string,
  sessionId: string,
  messageId: string
): AssistantProposalRow[] {
  return db
    .query(
      `SELECT * FROM assistant_proposals
       WHERE account_id = ? AND session_id = ? AND message_id = ?
       ORDER BY created_at ASC, rowid ASC`
    )
    .all(accountId, sessionId, messageId) as AssistantProposalRow[];
}

export function listRecentAssistantMessages(
  db: Database,
  accountId: string,
  sessionId: string,
  limit = 16
): AssistantMessage[] {
  const rows = db
    .query(
      `SELECT id, session_id, account_id, role, content, provider_status, tools_used, input_tokens, context_window, created_at
       FROM (
         SELECT *, rowid AS row_order FROM assistant_messages
         WHERE account_id = ? AND session_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?
       )
       ORDER BY created_at ASC, row_order ASC`
    )
    .all(accountId, sessionId, limit) as AssistantMessageRow[];
  return rows.map(toAssistantMessage);
}

export function insertAssistantProposal(
  db: Database,
  values: {
    id: string;
    sessionId: string;
    messageId: string;
    accountId: string;
    actionType: AssistantProposalActionType;
    title: string;
    summary: string;
    payloadJson: string;
    diff: AssistantProposalDiffItem[];
    proposalHash: string;
    expectedContextVersion: number;
    status?: AssistantProposalStatus;
    createdAt: string;
  }
): AssistantProposalRow {
  db.prepare(
    `INSERT INTO assistant_proposals
      (id, session_id, message_id, account_id, action_type, title, summary,
       payload_json, diff_json, proposal_hash, expected_context_version,
       status, applied_resource_id, decided_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`
  ).run(
    values.id,
    values.sessionId,
    values.messageId,
    values.accountId,
    values.actionType,
    values.title,
    values.summary,
    values.payloadJson,
    JSON.stringify(values.diff),
    values.proposalHash,
    values.expectedContextVersion,
    values.status ?? "pending",
    values.createdAt
  );

  const row = getAssistantProposal(db, values.accountId, values.id);
  if (!row) throw storageFailure(new Error("Assistant proposal tidak tersimpan"));
  return row;
}

export function getAssistantProposal(
  db: Database,
  accountId: string,
  proposalId: string
): AssistantProposalRow | null {
  return (
    (db
      .query("SELECT * FROM assistant_proposals WHERE account_id = ? AND id = ?")
      .get(accountId, proposalId) as AssistantProposalRow | null) ?? null
  );
}

export function updateAssistantProposalStatus(
  db: Database,
  values: {
    id: string;
    accountId: string;
    status: AssistantProposalStatus;
    appliedResourceId: string | null;
    decidedAt: string;
  }
): AssistantProposalRow {
  db.prepare(
    `UPDATE assistant_proposals
     SET status = ?, applied_resource_id = ?, decided_at = ?
     WHERE account_id = ? AND id = ?`
  ).run(
    values.status,
    values.appliedResourceId,
    values.decidedAt,
    values.accountId,
    values.id
  );

  const row = getAssistantProposal(db, values.accountId, values.id);
  if (!row) throw storageFailure(new Error("Assistant proposal hilang setelah update"));
  return row;
}

export function updateAssistantProposalPayloadAndStatus(
  db: Database,
  values: {
    id: string;
    accountId: string;
    status: AssistantProposalStatus;
    payloadJson: string;
    appliedResourceId: string | null;
    decidedAt: string;
  }
): AssistantProposalRow {
  db.prepare(
    `UPDATE assistant_proposals
     SET status = ?, payload_json = ?, applied_resource_id = ?, decided_at = ?
     WHERE account_id = ? AND id = ?`
  ).run(
    values.status,
    values.payloadJson,
    values.appliedResourceId,
    values.decidedAt,
    values.accountId,
    values.id
  );

  const row = getAssistantProposal(db, values.accountId, values.id);
  if (!row) throw storageFailure(new Error("Assistant proposal hilang setelah update payload"));
  return row;
}

export function getAssistantSessionDetail(
  db: Database,
  accountId: string,
  sessionId: string
): AssistantSessionDetail | null {
  const session = getAssistantSessionSummary(db, accountId, sessionId);
  if (!session) return null;

  const messageRows = db
    .query(
      `SELECT * FROM assistant_messages
       WHERE account_id = ? AND session_id = ?
       ORDER BY created_at ASC, rowid ASC`
    )
    .all(accountId, sessionId) as AssistantMessageRow[];

  const proposalRows = db
    .query(
      `SELECT * FROM assistant_proposals
       WHERE account_id = ? AND session_id = ?
       ORDER BY created_at ASC, rowid ASC`
    )
    .all(accountId, sessionId) as AssistantProposalRow[];

  return {
    session,
    messages: messageRows.map(toAssistantMessage),
    proposals: proposalRows.map(toAssistantProposal)
  };
}
