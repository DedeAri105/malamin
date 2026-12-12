import type { Database } from "bun:sqlite";
import {
  decodeCursor,
  invalidRequest,
  storageFailure,
  type Availability,
  type Commitment,
  type CommitmentStatus
} from "@malamin/core";

export type CommitmentBlockKind = "fixed" | "flexible";

export type AvailabilityRow = {
  id: string;
  account_id: string;
  timezone: string;
  sleep_start: string;
  sleep_end: string;
  quiet_hours_start: string;
  quiet_hours_end: string;
  weekly_windows: string;
  focus_start: string | null;
  focus_end: string | null;
  preferred_session_minutes: number | null;
  preferred_break_minutes: number | null;
  version: number;
  created_at: string;
  updated_at: string;
};

export type CommitmentRow = {
  id: string;
  account_id: string;
  title: string;
  start_at: string;
  end_at: string;
  source: string;
  status: string;
  block_kind: CommitmentBlockKind;
  version: number;
  created_at: string;
  updated_at: string;
  capture_origin_id: string | null;
};

export type AvailabilityValues = {
  id: string;
  account_id: string;
  timezone: string;
  sleep_start: string;
  sleep_end: string;
  quiet_hours_start: string;
  quiet_hours_end: string;
  weekly_windows: Array<{ day: number; start: string; end: string }>;
  focus_start?: string | null;
  focus_end?: string | null;
  preferred_session_minutes?: number | null;
  preferred_break_minutes?: number | null;
  version: number;
  created_at: string;
  updated_at: string;
};

export function toAvailability(row: AvailabilityRow): Availability {
  let windows: unknown;
  try {
    windows = JSON.parse(row.weekly_windows);
  } catch (error) {
    throw storageFailure(error);
  }
  if (!Array.isArray(windows)) throw storageFailure(new Error("weekly_windows rusak"));

  return {
    id: row.id,
    account_id: row.account_id,
    timezone: row.timezone,
    sleep_start: row.sleep_start,
    sleep_end: row.sleep_end,
    quiet_hours_start: row.quiet_hours_start,
    quiet_hours_end: row.quiet_hours_end,
    weekly_windows: windows as Availability["weekly_windows"],
    focus_start: row.focus_start ?? undefined,
    focus_end: row.focus_end ?? undefined,
    preferred_session_minutes: row.preferred_session_minutes ?? undefined,
    preferred_break_minutes: row.preferred_break_minutes ?? undefined,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function toCommitment(row: CommitmentRow): Commitment {
  return {
    id: row.id,
    account_id: row.account_id,
    title: row.title,
    start_at: row.start_at,
    end_at: row.end_at,
    source: row.source as Commitment["source"],
    status: row.status as CommitmentStatus,
    block_kind: row.block_kind,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function normalizeStoredInstant(value: string): string {
  return new Date(value).toISOString();
}

export function getAvailability(db: Database, accountId: string): AvailabilityRow | null {
  return (
    (db.query("SELECT * FROM availability WHERE account_id = ?").get(accountId) as
      | AvailabilityRow
      | null) ?? null
  );
}

export function insertAvailability(db: Database, values: AvailabilityValues): AvailabilityRow {
  db.prepare(
    `INSERT INTO availability
      (id, account_id, timezone, sleep_start, sleep_end, quiet_hours_start, quiet_hours_end, weekly_windows,
       focus_start, focus_end, preferred_session_minutes, preferred_break_minutes, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    values.id,
    values.account_id,
    values.timezone,
    values.sleep_start,
    values.sleep_end,
    values.quiet_hours_start,
    values.quiet_hours_end,
    JSON.stringify(values.weekly_windows),
    values.focus_start ?? null,
    values.focus_end ?? null,
    values.preferred_session_minutes ?? null,
    values.preferred_break_minutes ?? null,
    values.version,
    values.created_at,
    values.updated_at
  );

  const row = getAvailability(db, values.account_id);
  if (!row) throw storageFailure(new Error("Availability tidak tersimpan"));
  return row;
}

export function updateAvailabilityRow(db: Database, values: AvailabilityValues): AvailabilityRow {
  const assignments = [
    "timezone = ?",
    "sleep_start = ?",
    "sleep_end = ?",
    "quiet_hours_start = ?",
    "quiet_hours_end = ?",
    "weekly_windows = ?",
    "version = ?",
    "updated_at = ?"
  ];
  const parameters: Array<string | number | null> = [
    values.timezone,
    values.sleep_start,
    values.sleep_end,
    values.quiet_hours_start,
    values.quiet_hours_end,
    JSON.stringify(values.weekly_windows),
    values.version,
    values.updated_at
  ];
  if (values.focus_start !== undefined) {
    assignments.push("focus_start = ?");
    parameters.push(values.focus_start);
  }
  if (values.focus_end !== undefined) {
    assignments.push("focus_end = ?");
    parameters.push(values.focus_end);
  }
  if (values.preferred_session_minutes !== undefined) {
    assignments.push("preferred_session_minutes = ?");
    parameters.push(values.preferred_session_minutes);
  }
  if (values.preferred_break_minutes !== undefined) {
    assignments.push("preferred_break_minutes = ?");
    parameters.push(values.preferred_break_minutes);
  }
  parameters.push(values.account_id);

  db.prepare(
    `UPDATE availability SET ${assignments.join(", ")} WHERE account_id = ?`
  ).run(...parameters);

  const row = getAvailability(db, values.account_id);
  if (!row) throw storageFailure(new Error("Availability hilang setelah update"));
  return row;
}

export function deleteAvailability(db: Database, accountId: string): void {
  db.prepare("DELETE FROM availability WHERE account_id = ?").run(accountId);
}

export function getCommitment(
  db: Database,
  accountId: string,
  commitmentId: string
): CommitmentRow | null {
  return (
    (db
      .query("SELECT * FROM commitments WHERE account_id = ? AND id = ?")
      .get(accountId, commitmentId) as CommitmentRow | null) ?? null
  );
}

export function insertCommitment(
  db: Database,
  values: {
    id: string;
    accountId: string;
    title: string;
    startAt: string;
    endAt: string;
    source: Commitment["source"];
    createdAt: string;
    captureOriginId?: string | null;
    blockKind?: CommitmentBlockKind;
  }
): CommitmentRow {
  db.prepare(
    `INSERT INTO commitments (id, account_id, title, start_at, end_at, source, status, block_kind, version, created_at, updated_at, capture_origin_id)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?, 1, ?, ?, ?)`
  ).run(
    values.id,
    values.accountId,
    values.title,
    normalizeStoredInstant(values.startAt),
    normalizeStoredInstant(values.endAt),
    values.source,
    values.blockKind ?? "fixed",
    values.createdAt,
    values.createdAt,
    values.captureOriginId ?? null
  );

  const row = getCommitment(db, values.accountId, values.id);
  if (!row) throw storageFailure(new Error("Commitment tidak tersimpan"));
  return row;
}

export function updateCommitmentRow(
  db: Database,
  values: {
    id: string;
    accountId: string;
    title: string;
    startAt: string;
    endAt: string;
    status: CommitmentStatus;
    blockKind?: CommitmentBlockKind;
    version: number;
    updatedAt: string;
  }
): CommitmentRow {
  db.prepare(
    `UPDATE commitments
    SET title = ?, start_at = ?, end_at = ?, status = ?, block_kind = COALESCE(?, block_kind), version = ?, updated_at = ?
     WHERE account_id = ? AND id = ?`
  ).run(
    values.title,
    normalizeStoredInstant(values.startAt),
    normalizeStoredInstant(values.endAt),
    values.status,
    values.blockKind ?? null,
    values.version,
    values.updatedAt,
    values.accountId,
    values.id
  );

  const row = getCommitment(db, values.accountId, values.id);
  if (!row) throw storageFailure(new Error("Commitment hilang setelah update"));
  return row;
}

export function listCommitments(
  db: Database,
  accountId: string,
  options: { status?: CommitmentStatus; limit: number; cursor?: string }
): CommitmentRow[] {
  const where = ["account_id = ?"];
  const params: Array<string | number> = [accountId];

  if (options.status) {
    where.push("status = ?");
    params.push(options.status);
  }
  if (options.cursor) {
    const cursor = decodeCursor(options.cursor);
    if (!cursor.start_at || !cursor.id) throw invalidRequest("Cursor tidak valid.");
    const cursorStart = normalizeStoredInstant(cursor.start_at);
    where.push("(start_at > ? OR (start_at = ? AND id > ?))");
    params.push(cursorStart, cursorStart, cursor.id);
  }

  params.push(options.limit + 1);

  return db
    .query(
      `SELECT * FROM commitments WHERE ${where.join(" AND ")} ORDER BY start_at ASC, id ASC LIMIT ?`
    )
    .all(...params) as CommitmentRow[];
}

export function listActiveCommitmentsInRange(
  db: Database,
  accountId: string,
  fromIso: string,
  toIso: string
): CommitmentRow[] {
  return db
    .query(
      `SELECT * FROM commitments
       WHERE account_id = ? AND status = 'active' AND start_at < ? AND end_at > ?
       ORDER BY start_at ASC`
    )
    .all(accountId, normalizeStoredInstant(toIso), normalizeStoredInstant(fromIso)) as CommitmentRow[];
}
