import type { Database } from "bun:sqlite";
import {
  decodeCursor,
  invalidRequest,
  storageFailure,
  type Energy,
  type Priority,
  type TagSummary,
  type Task,
  type TaskDraft,
  type TaskDraftStatus,
  type TaskStatus
} from "@malamin/core";

export type TaskDraftRow = {
  id: string;
  account_id: string;
  title: string;
  area_id: string | null;
  tags: string;
  deadline: string | null;
  estimate_minutes: number | null;
  progress: number;
  priority: string;
  energy_requirement: string;
  commitment_id: string | null;
  notes: string;
  missing_fields: string;
  assumed_fields: string;
  source: string;
  status: string;
  staged_task_id: string | null;
  version: number;
  created_at: string;
  updated_at: string;
};

export type TaskRow = {
  id: string;
  account_id: string;
  origin_draft_id: string;
  area_id: string;
  tags: string;
  commitment_id: string | null;
  title: string;
  deadline: string | null;
  estimate_minutes: number | null;
  progress: number;
  priority: string;
  energy_requirement: string;
  notes: string;
  source: string;
  status: string;
  version: number;
  created_at: string;
  updated_at: string;
};

export type TaskDraftValues = {
  id: string;
  account_id: string;
  title: string;
  area_id: string | null;
  tags: string[];
  deadline: string | null;
  estimate_minutes: number | null;
  progress: number;
  priority: Priority;
  energy_requirement: Energy;
  commitment_id: string | null;
  notes: string;
  missing_fields: string[];
  assumed_fields: string[];
  source: "manual" | "capture" | "import";
  status: TaskDraftStatus;
  staged_task_id: string | null;
  version: number;
  created_at: string;
  updated_at: string;
};

export type TaskValues = {
  id: string;
  account_id: string;
  origin_draft_id: string;
  area_id: string;
  tags: string[];
  commitment_id: string | null;
  title: string;
  deadline: string | null;
  estimate_minutes: number | null;
  progress: number;
  priority: Priority;
  energy_requirement: Energy;
  notes: string;
  source: "manual" | "capture" | "import";
  status: TaskStatus;
  version: number;
  created_at: string;
  updated_at: string;
};

export function parseStringArray(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

export function toTaskDraft(row: TaskDraftRow): TaskDraft {
  return {
    id: row.id,
    account_id: row.account_id,
    title: row.title,
    tags: parseStringArray(row.tags),
    deadline: row.deadline,
    estimate_minutes: row.estimate_minutes,
    progress: row.progress,
    priority: row.priority as Priority,
    energy_requirement: row.energy_requirement as Energy,
    commitment_id: row.commitment_id,
    notes: row.notes,
    missing_fields: parseStringArray(row.missing_fields),
    assumed_fields: parseStringArray(row.assumed_fields),
    source: row.source as TaskDraft["source"],
    status: row.status as TaskDraftStatus,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    account_id: row.account_id,
    origin_draft_id: row.origin_draft_id,
    tags: parseStringArray(row.tags),
    title: row.title,
    deadline: row.deadline,
    estimate_minutes: row.estimate_minutes,
    progress: row.progress,
    priority: row.priority as Priority,
    energy_requirement: row.energy_requirement as Energy,
    commitment_id: row.commitment_id,
    notes: row.notes,
    source: row.source as Task["source"],
    status: row.status as TaskStatus,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function getTaskDraft(db: Database, accountId: string, draftId: string): TaskDraftRow | null {
  return (
    (db
      .query("SELECT * FROM task_drafts WHERE account_id = ? AND id = ?")
      .get(accountId, draftId) as TaskDraftRow | null) ?? null
  );
}

export function insertTaskDraft(db: Database, values: TaskDraftValues): TaskDraftRow {
  db.prepare(
    `INSERT INTO task_drafts
      (id, account_id, title, area_id, tags, deadline, estimate_minutes, progress, priority, energy_requirement,
       commitment_id, notes, missing_fields, assumed_fields, source, status, staged_task_id, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    values.id,
    values.account_id,
    values.title,
    values.area_id,
    JSON.stringify(values.tags),
    values.deadline,
    values.estimate_minutes,
    values.progress,
    values.priority,
    values.energy_requirement,
    values.commitment_id,
    values.notes,
    JSON.stringify(values.missing_fields),
    JSON.stringify(values.assumed_fields),
    values.source,
    values.status,
    values.staged_task_id,
    values.version,
    values.created_at,
    values.updated_at
  );

  const row = getTaskDraft(db, values.account_id, values.id);
  if (!row) throw storageFailure(new Error("TaskDraft tidak tersimpan"));
  return row;
}

export function updateTaskDraftRow(db: Database, values: TaskDraftValues): TaskDraftRow {
  db.prepare(
    `UPDATE task_drafts
     SET title = ?, area_id = ?, tags = ?, deadline = ?, estimate_minutes = ?, progress = ?, priority = ?,
         energy_requirement = ?, commitment_id = ?, notes = ?, missing_fields = ?, assumed_fields = ?,
         source = ?, status = ?, staged_task_id = ?, version = ?, updated_at = ?
     WHERE account_id = ? AND id = ?`
  ).run(
    values.title,
    values.area_id,
    JSON.stringify(values.tags),
    values.deadline,
    values.estimate_minutes,
    values.progress,
    values.priority,
    values.energy_requirement,
    values.commitment_id,
    values.notes,
    JSON.stringify(values.missing_fields),
    JSON.stringify(values.assumed_fields),
    values.source,
    values.status,
    values.staged_task_id,
    values.version,
    values.updated_at,
    values.account_id,
    values.id
  );

  const row = getTaskDraft(db, values.account_id, values.id);
  if (!row) throw storageFailure(new Error("TaskDraft hilang setelah update"));
  return row;
}

export function getTaskByOriginDraft(
  db: Database,
  accountId: string,
  draftId: string
): TaskRow | null {
  return (
    (db
      .query("SELECT * FROM tasks WHERE account_id = ? AND origin_draft_id = ?")
      .get(accountId, draftId) as TaskRow | null) ?? null
  );
}

export function getTask(db: Database, accountId: string, taskId: string): TaskRow | null {
  return (
    (db.query("SELECT * FROM tasks WHERE account_id = ? AND id = ?").get(accountId, taskId) as
      | TaskRow
      | null) ?? null
  );
}

export function insertTask(db: Database, values: TaskValues): TaskRow {
  db.prepare(
    `INSERT INTO tasks
      (id, account_id, origin_draft_id, area_id, tags, commitment_id, title, deadline, estimate_minutes, progress,
       priority, energy_requirement, notes, source, status, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    values.id,
    values.account_id,
    values.origin_draft_id,
    values.area_id,
    JSON.stringify(values.tags),
    values.commitment_id,
    values.title,
    values.deadline,
    values.estimate_minutes,
    values.progress,
    values.priority,
    values.energy_requirement,
    values.notes,
    values.source,
    values.status,
    values.version,
    values.created_at,
    values.updated_at
  );

  const row = getTask(db, values.account_id, values.id);
  if (!row) throw storageFailure(new Error("Task tidak tersimpan"));
  return row;
}

export function updateTask(db: Database, values: TaskValues): TaskRow {
  db.prepare(
    `UPDATE tasks
     SET origin_draft_id = ?, area_id = ?, tags = ?, commitment_id = ?, title = ?, deadline = ?,
         estimate_minutes = ?, progress = ?, priority = ?, energy_requirement = ?, notes = ?,
         source = ?, status = ?, version = ?, updated_at = ?
     WHERE account_id = ? AND id = ?`
  ).run(
    values.origin_draft_id,
    values.area_id,
    JSON.stringify(values.tags),
    values.commitment_id,
    values.title,
    values.deadline,
    values.estimate_minutes,
    values.progress,
    values.priority,
    values.energy_requirement,
    values.notes,
    values.source,
    values.status,
    values.version,
    values.updated_at,
    values.account_id,
    values.id
  );

  const row = getTask(db, values.account_id, values.id);
  if (!row) throw storageFailure(new Error("Task hilang setelah update"));
  return row;
}

export function discardTaskDraft(
  db: Database,
  accountId: string,
  draftId: string,
  now: string
): void {
  const draftRow = getTaskDraft(db, accountId, draftId);
  if (!draftRow || draftRow.status === "discarded") return;
  updateTaskDraftRow(db, {
    id: draftRow.id,
    account_id: draftRow.account_id,
    title: draftRow.title,
    area_id: draftRow.area_id,
    tags: parseStringArray(draftRow.tags),
    deadline: draftRow.deadline,
    estimate_minutes: draftRow.estimate_minutes,
    progress: draftRow.progress,
    priority: draftRow.priority as Priority,
    energy_requirement: draftRow.energy_requirement as Energy,
    commitment_id: draftRow.commitment_id,
    notes: draftRow.notes,
    missing_fields: parseStringArray(draftRow.missing_fields),
    assumed_fields: parseStringArray(draftRow.assumed_fields),
    source: draftRow.source as "manual" | "capture" | "import",
    status: "discarded",
    staged_task_id: draftRow.staged_task_id,
    version: draftRow.version + 1,
    created_at: draftRow.created_at,
    updated_at: now
  });
}

export function listTaskDrafts(
  db: Database,
  accountId: string,
  options: { status?: TaskDraftStatus; limit: number; cursor?: string }
): TaskDraftRow[] {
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
      `SELECT * FROM task_drafts WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ?`
    )
    .all(...params) as TaskDraftRow[];
}

export function listTasks(
  db: Database,
  accountId: string,
  options: {
    status?: TaskStatus;
    tag?: string;
    deadlineFrom?: string;
    deadlineTo?: string;
    limit: number;
    cursor?: string;
  }
): TaskRow[] {
  const where = ["account_id = ?"];
  const params: Array<string | number> = [accountId];

  if (options.status) {
    where.push("status = ?");
    params.push(options.status);
  }
  if (options.tag) {
    where.push("EXISTS (SELECT 1 FROM json_each(tasks.tags) WHERE value = ?)");
    params.push(options.tag);
  }
  if (options.deadlineFrom) {
    where.push("deadline IS NOT NULL AND deadline >= ?");
    params.push(options.deadlineFrom);
  }
  if (options.deadlineTo) {
    where.push("deadline IS NOT NULL AND deadline <= ?");
    params.push(options.deadlineTo);
  }
  if (options.cursor) {
    const cursor = decodeCursor(options.cursor);
    if (!cursor.created_at || !cursor.id) throw invalidRequest("Cursor tidak valid.");
    where.push("(created_at < ? OR (created_at = ? AND id < ?))");
    params.push(cursor.created_at, cursor.created_at, cursor.id);
  }

  params.push(options.limit + 1);

  return db
    .query(`SELECT * FROM tasks WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(...params) as TaskRow[];
}

export function listTasksForScheduleSort(
  db: Database,
  accountId: string,
  options: {
    status?: TaskStatus;
    tag?: string;
    deadlineFrom?: string;
    deadlineTo?: string;
  }
): TaskRow[] {
  const where = ["account_id = ?"];
  const params: Array<string | number> = [accountId];

  if (options.status) {
    where.push("status = ?");
    params.push(options.status);
  }
  if (options.tag) {
    where.push("EXISTS (SELECT 1 FROM json_each(tasks.tags) WHERE value = ?)");
    params.push(options.tag);
  }
  if (options.deadlineFrom) {
    where.push("deadline IS NOT NULL AND deadline >= ?");
    params.push(options.deadlineFrom);
  }
  if (options.deadlineTo) {
    where.push("deadline IS NOT NULL AND deadline <= ?");
    params.push(options.deadlineTo);
  }

  return db
    .query(
      `SELECT * FROM tasks WHERE ${where.join(" AND ")}
       ORDER BY created_at DESC, id DESC`
    )
    .all(...params) as TaskRow[];
}

export function listAllTasksForAccount(db: Database, accountId: string): TaskRow[] {
  return db
    .query("SELECT * FROM tasks WHERE account_id = ? ORDER BY created_at DESC, id ASC")
    .all(accountId) as TaskRow[];
}

export function listTags(db: Database, accountId: string, limit = 50): TagSummary[] {
  return db
    .query(
      `SELECT j.value AS tag, COUNT(*) AS count
       FROM (
         SELECT tags FROM tasks WHERE account_id = ? AND status != 'archived'
         UNION ALL
         SELECT tags FROM task_drafts WHERE account_id = ? AND status NOT IN ('staged', 'discarded')
       ) src,
       json_each(src.tags) AS j
       WHERE typeof(j.value) = 'text' AND j.value <> ''
       GROUP BY j.value
       ORDER BY count DESC, tag ASC
       LIMIT ?`
    )
    .all(accountId, accountId, limit) as TagSummary[];
}
