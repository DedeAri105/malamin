import type { Database } from "bun:sqlite";
import {
  storageFailure,
  type FocusSession,
  type FocusSessionStatus,
  type Outcome,
  type OutcomeResult
} from "@malamin/core";

export type FocusSessionRow = {
  id: string;
  account_id: string;
  task_id: string;
  preparation_step_id: string | null;
  plan_session_id: string | null;
  status: string;
  started_at: string;
  ended_at: string | null;
  notes: string;
  version: number;
  created_at: string;
  updated_at: string;
};

export type OutcomeRow = {
  id: string;
  account_id: string;
  task_id: string;
  focus_session_id: string;
  result: string;
  actual_minutes: number;
  notes: string;
  barriers: string;
  occurred_at: string;
  version: number;
  created_at: string;
  updated_at: string;
};

export function toFocusSession(row: FocusSessionRow): FocusSession {
  return {
    id: row.id,
    account_id: row.account_id,
    task_id: row.task_id,
    preparation_step_id: row.preparation_step_id,
    plan_session_id: row.plan_session_id,
    status: row.status as FocusSessionStatus,
    started_at: row.started_at,
    ended_at: row.ended_at,
    notes: row.notes,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function toOutcome(row: OutcomeRow): Outcome {
  return {
    id: row.id,
    account_id: row.account_id,
    task_id: row.task_id,
    focus_session_id: row.focus_session_id,
    result: row.result as OutcomeResult,
    actual_minutes: row.actual_minutes,
    notes: row.notes,
    barriers: row.barriers,
    occurred_at: row.occurred_at,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function insertFocusSession(db: Database, row: FocusSessionRow): FocusSessionRow {
  db.prepare(
    `INSERT INTO focus_sessions
      (id, account_id, task_id, preparation_step_id, plan_session_id, status, started_at,
       ended_at, notes, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.account_id,
    row.task_id,
    row.preparation_step_id,
    row.plan_session_id,
    row.status,
    row.started_at,
    row.ended_at,
    row.notes,
    row.version,
    row.created_at,
    row.updated_at
  );
  return row;
}

export function getFocusSession(
  db: Database,
  accountId: string,
  focusSessionId: string
): FocusSessionRow | null {
  return (
    (db
      .query("SELECT * FROM focus_sessions WHERE account_id = ? AND id = ?")
      .get(accountId, focusSessionId) as FocusSessionRow | null) ?? null
  );
}

export function getActiveFocusSession(db: Database, accountId: string): FocusSessionRow | null {
  return (
    (db
      .query("SELECT * FROM focus_sessions WHERE account_id = ? AND status = 'active'")
      .get(accountId) as FocusSessionRow | null) ?? null
  );
}

export function listFocusSessions(
  db: Database,
  accountId: string,
  options: { taskId?: string; status?: FocusSessionStatus; limit: number }
): FocusSessionRow[] {
  const where = ["account_id = ?"];
  const params: Array<string | number> = [accountId];
  if (options.taskId) {
    where.push("task_id = ?");
    params.push(options.taskId);
  }
  if (options.status) {
    where.push("status = ?");
    params.push(options.status);
  }
  params.push(options.limit);
  return db
    .query(
      `SELECT * FROM focus_sessions WHERE ${where.join(" AND ")}
       ORDER BY started_at DESC, id DESC LIMIT ?`
    )
    .all(...params) as FocusSessionRow[];
}

export function updateFocusSessionRow(
  db: Database,
  row: FocusSessionRow
): FocusSessionRow {
  db.prepare(
    `UPDATE focus_sessions
     SET status = ?, ended_at = ?, notes = ?, version = ?, updated_at = ?
     WHERE account_id = ? AND id = ?`
  ).run(
    row.status,
    row.ended_at,
    row.notes,
    row.version,
    row.updated_at,
    row.account_id,
    row.id
  );
  const updated = getFocusSession(db, row.account_id, row.id);
  if (!updated) throw storageFailure(new Error("Focus session hilang setelah update"));
  return updated;
}

export function insertOutcome(db: Database, row: OutcomeRow): OutcomeRow {
  db.prepare(
    `INSERT INTO outcomes
      (id, account_id, task_id, focus_session_id, result, actual_minutes, notes, barriers,
       occurred_at, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.account_id,
    row.task_id,
    row.focus_session_id,
    row.result,
    row.actual_minutes,
    row.notes,
    row.barriers,
    row.occurred_at,
    row.version,
    row.created_at,
    row.updated_at
  );
  return row;
}

export function getOutcomeByFocusSession(
  db: Database,
  accountId: string,
  focusSessionId: string
): OutcomeRow | null {
  return (
    (db
      .query("SELECT * FROM outcomes WHERE account_id = ? AND focus_session_id = ?")
      .get(accountId, focusSessionId) as OutcomeRow | null) ?? null
  );
}

export function listOutcomes(
  db: Database,
  accountId: string,
  options: { taskId?: string; limit: number }
): OutcomeRow[] {
  const where = ["account_id = ?"];
  const params: Array<string | number> = [accountId];
  if (options.taskId) {
    where.push("task_id = ?");
    params.push(options.taskId);
  }
  params.push(options.limit);
  return db
    .query(
      `SELECT * FROM outcomes WHERE ${where.join(" AND ")}
       ORDER BY occurred_at DESC, id DESC LIMIT ?`
    )
    .all(...params) as OutcomeRow[];
}
