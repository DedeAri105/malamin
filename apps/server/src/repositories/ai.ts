import type { Database } from "bun:sqlite";
import { storageFailure } from "@malamin/core";

export type AiSelectionMode = "auto" | "manual";

export type AiSelectionRow = {
  account_id: string;
  provider: string;
  model: string;
  mode: AiSelectionMode;
  overrides_json: string;
  updated_at: string;
};

export type AiSelectionInput = {
  account_id: string;
  provider: string;
  model: string;
  mode?: AiSelectionMode;
  overrides_json?: string;
  updated_at: string;
};

export type CaptureClarificationRow = {
  id: string;
  account_id: string;
  text_hash: string;
  original_text: string;
  timezone: string;
  area_id: string | null;
  intent: string;
  round: number;
  state_json: string;
  questions_json: string;
  status: "pending" | "resolved" | "expired";
  expires_at: string;
  created_at: string;
  updated_at: string;
};

export function getAiSelection(db: Database, accountId: string): AiSelectionRow | null {
  return (
    (db
      .query("SELECT * FROM ai_selections WHERE account_id = ?")
      .get(accountId) as AiSelectionRow | null) ?? null
  );
}

export function upsertAiSelection(db: Database, row: AiSelectionInput): AiSelectionRow {
  db.prepare(
    `INSERT INTO ai_selections (account_id, provider, model, mode, overrides_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id) DO UPDATE SET
       provider = excluded.provider,
       model = excluded.model,
       mode = COALESCE(?, ai_selections.mode),
       overrides_json = COALESCE(?, ai_selections.overrides_json),
       updated_at = excluded.updated_at`
  ).run(
    row.account_id,
    row.provider,
    row.model,
    row.mode ?? "auto",
    row.overrides_json ?? "{}",
    row.updated_at,
    row.mode ?? null,
    row.overrides_json ?? null
  );
  const stored = getAiSelection(db, row.account_id);
  if (!stored) throw storageFailure(new Error("AI selection tidak tersimpan"));
  return stored;
}

export function deleteAiSelection(db: Database, accountId: string): void {
  db.prepare("DELETE FROM ai_selections WHERE account_id = ?").run(accountId);
}

export function insertCaptureClarification(
  db: Database,
  row: CaptureClarificationRow
): CaptureClarificationRow {
  db.prepare(
    `INSERT INTO capture_clarifications
      (id, account_id, text_hash, original_text, timezone, area_id, intent, round, state_json, questions_json, status, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.account_id,
    row.text_hash,
    row.original_text,
    row.timezone,
    row.area_id,
    row.intent,
    row.round,
    row.state_json,
    row.questions_json,
    row.status,
    row.expires_at,
    row.created_at,
    row.updated_at
  );
  return row;
}

export function getCaptureClarification(
  db: Database,
  accountId: string,
  id: string
): CaptureClarificationRow | null {
  return (
    (db
      .query("SELECT * FROM capture_clarifications WHERE id = ? AND account_id = ?")
      .get(id, accountId) as CaptureClarificationRow | null) ?? null
  );
}

export function updateCaptureClarification(
  db: Database,
  input: {
    id: string;
    account_id: string;
    round: number;
    state_json: string;
    questions_json: string;
    status: "pending" | "resolved" | "expired";
    updated_at: string;
  }
): void {
  db.prepare(
    `UPDATE capture_clarifications
     SET round = ?, state_json = ?, questions_json = ?, status = ?, updated_at = ?
     WHERE id = ? AND account_id = ?`
  ).run(
    input.round,
    input.state_json,
    input.questions_json,
    input.status,
    input.updated_at,
    input.id,
    input.account_id
  );
}
