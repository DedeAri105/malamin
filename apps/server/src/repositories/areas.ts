import type { Database } from "bun:sqlite";
import {
  decodeCursor,
  invalidRequest,
  planningDefaultsSchema,
  storageFailure,
  type Area,
  type AreaStatus,
  type AreaType,
  type PlanningDefaults
} from "@malamin/core";

export type AreaRow = {
  id: string;
  account_id: string;
  type: string;
  display_name: string;
  planning_defaults: string;
  source_ids: string;
  status: string;
  is_default: number;
  version: number;
  created_at: string;
  updated_at: string;
};

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch (error) {
    throw storageFailure(error);
  }
}

export function toArea(row: AreaRow): Area {
  const planning = planningDefaultsSchema.safeParse(parseJson(row.planning_defaults));
  if (!planning.success) throw storageFailure(planning.error);

  const sourceIds = parseJson(row.source_ids);
  if (!Array.isArray(sourceIds) || sourceIds.some((item) => typeof item !== "string")) {
    throw storageFailure(new Error("source_ids rusak"));
  }

  return {
    id: row.id,
    account_id: row.account_id,
    type: row.type as AreaType,
    display_name: row.display_name,
    planning_defaults: planning.data,
    source_ids: sourceIds,
    status: row.status as AreaStatus,
    is_default: row.is_default === 1,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function getArea(db: Database, accountId: string, areaId: string): AreaRow | null {
  return (
    (db
      .query("SELECT * FROM areas WHERE account_id = ? AND id = ?")
      .get(accountId, areaId) as AreaRow | null) ?? null
  );
}

export function getDefaultActiveArea(db: Database, accountId: string): AreaRow | null {
  return (
    (db
      .query("SELECT * FROM areas WHERE account_id = ? AND is_default = 1 AND status = 'active'")
      .get(accountId) as AreaRow | null) ?? null
  );
}

export function countOtherActiveAreas(db: Database, accountId: string, excludeAreaId: string): number {
  const row = db
    .query(
      "SELECT COUNT(*) AS count FROM areas WHERE account_id = ? AND status = 'active' AND id <> ?"
    )
    .get(accountId, excludeAreaId) as { count: number };
  return row.count;
}

export function promoteOldestActiveArea(
  db: Database,
  accountId: string,
  excludeAreaId: string,
  updatedAt: string
): AreaRow | null {
  const candidate = db
    .query(
      `SELECT * FROM areas
       WHERE account_id = ? AND status = 'active' AND id <> ?
       ORDER BY created_at ASC, id ASC LIMIT 1`
    )
    .get(accountId, excludeAreaId) as AreaRow | null;
  if (!candidate) return null;

  db.prepare(
    "UPDATE areas SET is_default = 1, version = version + 1, updated_at = ? WHERE id = ?"
  ).run(updatedAt, candidate.id);
  return getArea(db, accountId, candidate.id);
}

export function listAreas(
  db: Database,
  accountId: string,
  options: { status?: AreaStatus; limit: number; cursor?: string }
): AreaRow[] {
  const where = ["account_id = ?"];
  const params: Array<string | number> = [accountId];

  if (options.status) {
    where.push("status = ?");
    params.push(options.status);
  }

  if (options.cursor) {
    const cursor = decodeCursor(options.cursor);
    if (!cursor.created_at || !cursor.id) throw invalidRequest("Cursor tidak valid.");
    where.push("(created_at < ? OR (created_at = ? AND id < ?))");
    params.push(cursor.created_at, cursor.created_at, cursor.id);
  }

  params.push(options.limit + 1);

  return db
    .query(
      `SELECT * FROM areas WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ?`
    )
    .all(...params) as AreaRow[];
}

export function insertArea(
  db: Database,
  row: {
    id: string;
    accountId: string;
    type: AreaType;
    displayName: string;
    planningDefaults: PlanningDefaults;
    isDefault: boolean;
    createdAt: string;
  }
): AreaRow {
  db.prepare(
    `INSERT INTO areas (id, account_id, type, display_name, planning_defaults, source_ids, status, is_default, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '[]', 'active', ?, 1, ?, ?)`
  ).run(
    row.id,
    row.accountId,
    row.type,
    row.displayName,
    JSON.stringify(row.planningDefaults),
    row.isDefault ? 1 : 0,
    row.createdAt,
    row.createdAt
  );

  return getArea(db, row.accountId, row.id) as AreaRow;
}

export function updateArea(
  db: Database,
  row: {
    id: string;
    type: AreaType;
    displayName: string;
    planningDefaults: PlanningDefaults;
    status: AreaStatus;
    isDefault: boolean;
    version: number;
    updatedAt: string;
  }
): AreaRow {
  db.prepare(
    `UPDATE areas
     SET type = ?, display_name = ?, planning_defaults = ?, status = ?, is_default = ?, version = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    row.type,
    row.displayName,
    JSON.stringify(row.planningDefaults),
    row.status,
    row.isDefault ? 1 : 0,
    row.version,
    row.updatedAt,
    row.id
  );

  const updated = db.query("SELECT * FROM areas WHERE id = ?").get(row.id) as AreaRow | null;
  if (!updated) throw storageFailure(new Error("Area hilang setelah update"));
  return updated;
}
