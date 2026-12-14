import type { Database } from "bun:sqlite";
import type { Account } from "@malamin/core";

export type UserRow = {
  id: string;
  display_name: string;
  pin_hash: string;
  timezone: string;
  onboarding_completed: number;
  version: number;
  created_at: string;
  updated_at: string;
};

export type SessionRow = {
  id: string;
  account_id: string;
  token_hash: string;
  device_name: string;
  platform: string;
  created_at: string;
  last_used_at: string;
  expires_at: string;
  revoked_at: string | null;
};

export function toAccount(row: UserRow): Account {
  return {
    id: row.id,
    display_name: row.display_name,
    timezone: row.timezone,
    onboarding_completed: row.onboarding_completed === 1,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function countUsers(db: Database): number {
  const row = db.query("SELECT COUNT(*) AS count FROM users").get() as { count: number };
  return row.count;
}

export function getUserById(db: Database, id: string): UserRow | null {
  return (db.query("SELECT * FROM users WHERE id = ?").get(id) as UserRow | null) ?? null;
}

export function getUserByDisplayName(db: Database, displayName: string): UserRow | null {
  return (
    (db.query("SELECT * FROM users WHERE display_name = ?").get(displayName) as UserRow | null) ?? null
  );
}

export function insertUser(db: Database, row: UserRow): void {
  db.prepare(
    `INSERT INTO users (id, display_name, pin_hash, timezone, onboarding_completed, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.display_name,
    row.pin_hash,
    row.timezone,
    row.onboarding_completed,
    row.version,
    row.created_at,
    row.updated_at
  );
}

export function setOnboardingCompleted(
  db: Database,
  id: string,
  completed: boolean,
  updatedAt: string
): UserRow | null {
  db.prepare(
    "UPDATE users SET onboarding_completed = ?, version = version + 1, updated_at = ? WHERE id = ?"
  ).run(completed ? 1 : 0, updatedAt, id);
  return getUserById(db, id);
}

export function insertSession(db: Database, row: SessionRow): void {
  db.prepare(
    `INSERT INTO sessions (id, account_id, token_hash, device_name, platform, created_at, last_used_at, expires_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.account_id,
    row.token_hash,
    row.device_name,
    row.platform,
    row.created_at,
    row.last_used_at,
    row.expires_at,
    row.revoked_at
  );
}

export function findSessionByTokenHash(db: Database, tokenHash: string): SessionRow | null {
  return (
    (db.query("SELECT * FROM sessions WHERE token_hash = ?").get(tokenHash) as SessionRow | null) ?? null
  );
}

export function getSessionForAccount(
  db: Database,
  accountId: string,
  sessionId: string
): SessionRow | null {
  return (
    (db
      .query("SELECT * FROM sessions WHERE account_id = ? AND id = ?")
      .get(accountId, sessionId) as SessionRow | null) ?? null
  );
}

export function listSessions(db: Database, accountId: string, limit = 100): SessionRow[] {
  return db
    .query("SELECT * FROM sessions WHERE account_id = ? ORDER BY created_at DESC, id DESC LIMIT ?")
    .all(accountId, limit) as SessionRow[];
}

export function touchSession(db: Database, sessionId: string, usedAt: string): void {
  db.prepare("UPDATE sessions SET last_used_at = ? WHERE id = ?").run(usedAt, sessionId);
}

export function revokeSession(db: Database, sessionId: string, revokedAt: string): void {
  db.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ?").run(revokedAt, sessionId);
}

export function listUsers(db: Database): UserRow[] {
  return db.query("SELECT * FROM users ORDER BY created_at ASC, id ASC").all() as UserRow[];
}

export function updateUserPinHash(
  db: Database,
  id: string,
  pinHash: string,
  updatedAt: string
): void {
  db.prepare("UPDATE users SET pin_hash = ?, version = version + 1, updated_at = ? WHERE id = ?").run(
    pinHash,
    updatedAt,
    id
  );
}

export function deleteAllSessions(db: Database, accountId: string): void {
  db.prepare("DELETE FROM sessions WHERE account_id = ?").run(accountId);
}

// Every account-owned table from src/db/migrations/*.sql, ordered child -> parent
// so foreign keys (including the NO ACTION references between tasks, drafts,
// areas, commitments, plan revisions, approvals and plan drafts) never block a
// delete. `schema_migrations` is deliberately absent. Caller must run this
// inside a transaction.
const ACCOUNT_DATA_TABLES_CHILD_FIRST = [
  "outcomes",
  "focus_sessions",
  "reminders",
  "preparation_steps",
  "preparation_proposals",
  "assistant_proposals",
  "assistant_messages",
  "assistant_sessions",
  "agent_capture_sessions",
  "capture_clarifications",
  "plan_revisions",
  "approvals",
  "plan_drafts",
  "tasks",
  "task_drafts",
  "commitments",
  "areas",
  "ai_selections",
  "availability",
  "planning_contexts",
  "device_pairing_tokens",
  "sessions",
  "audit_events"
] as const;

const KNOWN_ACCOUNT_DATA_TABLES = new Set<string>(ACCOUNT_DATA_TABLES_CHILD_FIRST);

export function deleteAllAccountData(db: Database, accountId: string): void {
  for (const table of ACCOUNT_DATA_TABLES_CHILD_FIRST) {
    db.prepare(`DELETE FROM "${table}" WHERE account_id = ?`).run(accountId);
  }

  // Sweep any account_id table added by a later migration that is not listed
  // above yet, so a reset can never silently leave a future table behind.
  const tables = db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[];
  for (const { name } of tables) {
    if (name === "schema_migrations" || name === "users" || name === "idempotency_keys") continue;
    if (KNOWN_ACCOUNT_DATA_TABLES.has(name)) continue;
    const quoted = name.replaceAll('"', '""');
    const columns = db.query(`PRAGMA table_info("${quoted}")`).all() as { name: string }[];
    if (columns.some((column) => column.name === "account_id")) {
      db.prepare(`DELETE FROM "${quoted}" WHERE account_id = ?`).run(accountId);
    }
  }

  // Idempotency rows are keyed by scope = account id (see http/idempotency.ts);
  // their stored responses can contain a previous session token.
  db.prepare("DELETE FROM idempotency_keys WHERE scope = ?").run(accountId);
  db.prepare("DELETE FROM users WHERE id = ?").run(accountId);
}
