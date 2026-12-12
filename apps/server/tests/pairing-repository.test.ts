import { createHash, randomBytes } from "node:crypto";
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runMigrations } from "../src/db";
import {
  consumePairingToken,
  createPairingToken,
  deleteExpiredPairingTokens
} from "../src/repositories/pairing";

const NOW = "2026-12-01T10:00:00.000Z";

let db: Database;

beforeEach(() => {
  db = new Database(":memory:");
  runMigrations(db);
});

afterEach(() => {
  db.close(true);
});

function tokenRow(token: string): {
  token_hash: string;
  device_hint: string | null;
  expires_at: string;
  consumed_at: string | null;
} {
  return db
    .query("SELECT token_hash, device_hint, expires_at, consumed_at FROM device_pairing_tokens WHERE token_hash = ?")
    .get(createHash("sha256").update(token).digest("hex")) as {
    token_hash: string;
    device_hint: string | null;
    expires_at: string;
    consumed_at: string | null;
  };
}

describe("pairing repository", () => {
  it("stores only the SHA-256 hash and returns the plaintext token once", () => {
    const created = createPairingToken(db, {
      accountId: "usr_pair",
      ttlMs: 60_000,
      now: NOW,
      deviceHint: "Pixel 9"
    });

    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.expiresAt).toBe("2026-12-01T10:01:00.000Z");

    const row = tokenRow(created.token);
    expect(row.token_hash).toBe(createHash("sha256").update(created.token).digest("hex"));
    expect(row.token_hash).not.toBe(created.token);
    expect(row.device_hint).toBe("Pixel 9");
    expect(row.expires_at).toBe(created.expiresAt);
    expect(row.consumed_at).toBeNull();

    const plaintextMatches = db
      .query("SELECT COUNT(*) AS count FROM device_pairing_tokens WHERE token_hash = ?")
      .get(created.token) as { count: number };
    expect(plaintextMatches.count).toBe(0);
  });

  it("consumes a token exactly once and reports a replay as consumed", () => {
    const created = createPairingToken(db, { accountId: "usr_pair", ttlMs: 60_000, now: NOW });

    expect(consumePairingToken(db, { token: created.token, now: NOW })).toEqual({
      ok: true,
      accountId: "usr_pair"
    });
    expect(tokenRow(created.token).consumed_at).toBe(NOW);

    expect(consumePairingToken(db, { token: created.token, now: NOW })).toEqual({
      ok: false,
      reason: "consumed"
    });
  });

  it("reports expired tokens and never marks them consumed", () => {
    const created = createPairingToken(db, { accountId: "usr_pair", ttlMs: 1_000, now: NOW });

    expect(
      consumePairingToken(db, { token: created.token, now: "2026-12-01T10:00:02.000Z" })
    ).toEqual({ ok: false, reason: "expired" });
    expect(tokenRow(created.token).consumed_at).toBeNull();

    // expires_at > now is strict: the exact expiry instant is already expired.
    expect(
      consumePairingToken(db, { token: created.token, now: "2026-12-01T10:00:01.000Z" })
    ).toEqual({ ok: false, reason: "expired" });
  });

  it("reports unknown tokens as not_found", () => {
    expect(
      consumePairingToken(db, { token: randomBytes(32).toString("base64url"), now: NOW })
    ).toEqual({ ok: false, reason: "not_found" });
  });

  it("deletes only expired tokens", () => {
    createPairingToken(db, { accountId: "usr_pair", ttlMs: 1_000, now: NOW });
    const active = createPairingToken(db, {
      accountId: "usr_pair",
      ttlMs: 3_600_000,
      now: NOW
    });
    const consumed = createPairingToken(db, { accountId: "usr_pair", ttlMs: 1_000, now: NOW });
    consumePairingToken(db, { token: consumed.token, now: NOW });

    expect(deleteExpiredPairingTokens(db, NOW)).toBe(0);
    expect(deleteExpiredPairingTokens(db, "2026-12-01T10:00:01.000Z")).toBe(2);

    const remaining = db.query("SELECT COUNT(*) AS count FROM device_pairing_tokens").get() as {
      count: number;
    };
    expect(remaining.count).toBe(1);
    expect(tokenRow(active.token).consumed_at).toBeNull();
  });
});
