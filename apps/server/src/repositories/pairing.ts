import { createHash, randomBytes } from "node:crypto";
import type { Database } from "bun:sqlite";
import { createId } from "@malamin/core";

export type DevicePairingTokenRow = {
  id: string;
  account_id: string;
  token_hash: string;
  device_hint: string | null;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
};

export type ConsumePairingTokenResult =
  | { ok: true; accountId: string }
  | { ok: false; reason: "not_found" | "expired" | "consumed" };

function hashPairingToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function normalizeInstant(value: string): string {
  return new Date(value).toISOString();
}

/**
 * Creates a one-time pairing token. Only the SHA-256 hash is stored; the
 * plaintext token is returned once and can never be recovered from the DB.
 */
export function createPairingToken(
  db: Database,
  values: { accountId: string; ttlMs: number; now: string; deviceHint?: string | null }
): { token: string; expiresAt: string } {
  const now = normalizeInstant(values.now);
  const expiresAt = new Date(new Date(now).getTime() + values.ttlMs).toISOString();
  const token = randomBytes(32).toString("base64url");

  db.prepare(
    `INSERT INTO device_pairing_tokens
      (id, account_id, token_hash, device_hint, expires_at, consumed_at, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?)`
  ).run(
    createId("dpt"),
    values.accountId,
    hashPairingToken(token),
    values.deviceHint ?? null,
    expiresAt,
    now
  );

  return { token, expiresAt };
}

/**
 * Atomically claims a pairing token with a single conditional UPDATE. When the
 * claim loses, the stored row is inspected to distinguish 401 (not_found) from
 * 410 (expired/consumed).
 */
export function consumePairingToken(
  db: Database,
  values: { token: string; now: string }
): ConsumePairingTokenResult {
  const now = normalizeInstant(values.now);
  const tokenHash = hashPairingToken(values.token);

  const claimed = db
    .prepare(
      `UPDATE device_pairing_tokens
       SET consumed_at = ?
       WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > ?
       RETURNING account_id`
    )
    .get(now, tokenHash, now) as { account_id: string } | null;

  if (claimed) return { ok: true, accountId: claimed.account_id };

  const row = db
    .query(
      "SELECT account_id, expires_at, consumed_at FROM device_pairing_tokens WHERE token_hash = ?"
    )
    .get(tokenHash) as
    | { account_id: string; expires_at: string; consumed_at: string | null }
    | null;

  if (!row) return { ok: false, reason: "not_found" };
  if (row.consumed_at !== null) return { ok: false, reason: "consumed" };
  if (row.expires_at <= now) return { ok: false, reason: "expired" };
  return { ok: false, reason: "not_found" };
}

export function deleteExpiredPairingTokens(db: Database, now: string): number {
  const result = db
    .prepare("DELETE FROM device_pairing_tokens WHERE expires_at <= ?")
    .run(normalizeInstant(now));
  return result.changes;
}
