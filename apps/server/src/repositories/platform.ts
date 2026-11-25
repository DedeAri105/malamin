import type { Database } from "bun:sqlite";

export type AuditRow = {
  id: string;
  request_id: string;
  account_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  method: string;
  path: string;
  status_code: number;
  error_code: string | null;
  details: string;
  duration_ms: number;
  created_at: string;
};

export type IdempotencyRow = {
  id: string;
  scope: string;
  method: string;
  path: string;
  key: string;
  request_hash: string;
  response_status: number;
  response_body: string;
  response_headers: string;
  created_at: string;
  expires_at: string;
};

export function insertAuditEvent(db: Database, row: AuditRow): void {
  db.prepare(
    `INSERT INTO audit_events
      (id, request_id, account_id, action, resource_type, resource_id, method, path, status_code, error_code, details, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.request_id,
    row.account_id,
    row.action,
    row.resource_type,
    row.resource_id,
    row.method,
    row.path,
    row.status_code,
    row.error_code,
    row.details,
    row.duration_ms,
    row.created_at
  );
}

export function listAuditEvents(db: Database, limit = 200): AuditRow[] {
  return db
    .query("SELECT * FROM audit_events ORDER BY created_at DESC, id DESC LIMIT ?")
    .all(limit) as AuditRow[];
}

export function findIdempotency(
  db: Database,
  scope: string,
  method: string,
  path: string,
  key: string
): IdempotencyRow | null {
  return (
    (db
      .query(
        "SELECT * FROM idempotency_keys WHERE scope = ? AND method = ? AND path = ? AND key = ?"
      )
      .get(scope, method, path, key) as IdempotencyRow | null) ?? null
  );
}

export function insertIdempotency(db: Database, row: IdempotencyRow): void {
  db.prepare(
    `INSERT INTO idempotency_keys
      (id, scope, method, path, key, request_hash, response_status, response_body, response_headers, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.scope,
    row.method,
    row.path,
    row.key,
    row.request_hash,
    row.response_status,
    row.response_body,
    row.response_headers,
    row.created_at,
    row.expires_at
  );
}

export function deleteIdempotency(db: Database, id: string): void {
  db.prepare("DELETE FROM idempotency_keys WHERE id = ?").run(id);
}

export function purgeExpiredIdempotency(db: Database, now: string): void {
  db.prepare("DELETE FROM idempotency_keys WHERE expires_at <= ?").run(now);
}
