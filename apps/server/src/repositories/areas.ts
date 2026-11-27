import type { Database } from "bun:sqlite";
import { createId, DEFAULT_AREA_NAME, DEFAULT_PLANNING_DEFAULTS } from "@malamin/core";
import { nowIso } from "../db";

/**
 * Internal-only legacy helper for the `areas` table and `area_id` foreign keys.
 * Areas are no longer exposed in the public API; all tasks/drafts bind to the
 * account's internal default Area row.
 */
export function insertDefaultArea(
  db: Database,
  input: {
    id: string;
    accountId: string;
    createdAt: string;
  }
): string {
  db.prepare(
    `INSERT INTO areas (id, account_id, type, display_name, planning_defaults, source_ids, status, is_default, version, created_at, updated_at)
     VALUES (?, ?, 'personal', ?, ?, '[]', 'active', 1, 1, ?, ?)`
  ).run(
    input.id,
    input.accountId,
    DEFAULT_AREA_NAME,
    JSON.stringify(DEFAULT_PLANNING_DEFAULTS),
    input.createdAt,
    input.createdAt
  );
  return input.id;
}

export function getOrCreateDefaultAreaId(db: Database, accountId: string): string {
  const existingDefault = db
    .query("SELECT id FROM areas WHERE account_id = ? AND is_default = 1 LIMIT 1")
    .get(accountId) as { id: string } | null;
  if (existingDefault) return existingDefault.id;

  const anyArea = db
    .query("SELECT id FROM areas WHERE account_id = ? ORDER BY created_at ASC, id ASC LIMIT 1")
    .get(accountId) as { id: string } | null;
  if (anyArea) {
    db.prepare(
      "UPDATE areas SET is_default = 1, status = 'active', updated_at = ? WHERE id = ?"
    ).run(nowIso(), anyArea.id);
    return anyArea.id;
  }

  return insertDefaultArea(db, {
    id: createId("area"),
    accountId,
    createdAt: nowIso()
  });
}
