import type { Database } from "bun:sqlite";
import {
  decodeCursor,
  invalidRequest,
  storageFailure,
  type Approval,
  type ApprovalStatus,
  type Energy,
  type PlanAlternative,
  type PlanConflict,
  type PlanDiff,
  type PlanDraft,
  type PlanDraftInputStep,
  type PlanDraftStatus,
  type PlanRevision,
  type PlanRevisionStatus,
  type PlanSession,
  type PlannerPolicy,
  type PreparationProposal,
  type PreparationProposalStatus,
  type PreparationStep,
  type PreparationStepSource,
  type SessionOverride,
  type PreparationStepStatus,
  type Reminder,
  type ReminderKind,
  type ReminderStatus
} from "@malamin/core";

// --- Planning Context Version ---

export function getPlanningContextVersion(db: Database, accountId: string): number {
  const row = db
    .query("SELECT context_version FROM planning_contexts WHERE account_id = ?")
    .get(accountId) as { context_version: number } | null;
  return row ? row.context_version : 1;
}

export function bumpPlanningContextVersion(
  db: Database,
  accountId: string,
  updatedAt: string
): number {
  // Single atomic upsert: concurrent bumps must not read the same version and write it back.
  const row = db
    .query(
      `INSERT INTO planning_contexts (account_id, context_version, updated_at)
       VALUES (?, 2, ?)
       ON CONFLICT(account_id) DO UPDATE
         SET context_version = context_version + 1, updated_at = excluded.updated_at
       RETURNING context_version`
    )
    .get(accountId, updatedAt) as { context_version: number } | null;
  if (!row) throw storageFailure(new Error("Gagal memperbarui context version perencanaan."));
  return row.context_version;
}

// --- Preparation Proposals & Steps ---

export type PreparationProposalRow = {
  id: string;
  account_id: string;
  task_id: string;
  source: string;
  status: string;
  created_at: string;
  updated_at: string;
};

export type PreparationStepRow = {
  id: string;
  account_id: string;
  proposal_id: string;
  task_id: string;
  title: string;
  description: string;
  estimated_minutes: number;
  step_order: number;
  status: string;
  energy_requirement: string;
  source: string;
  needs_confirmation: number;
  version: number;
  created_at: string;
  updated_at: string;
};

export function toPreparationStep(row: PreparationStepRow): PreparationStep {
  return {
    id: row.id,
    account_id: row.account_id,
    proposal_id: row.proposal_id,
    task_id: row.task_id,
    title: row.title,
    description: row.description,
    estimated_minutes: row.estimated_minutes,
    order: row.step_order,
    status: row.status as PreparationStepStatus,
    energy_requirement: row.energy_requirement as Energy,
    source: row.source as PreparationStepSource,
    needs_confirmation: row.needs_confirmation === 1,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function toPreparationProposal(
  row: PreparationProposalRow,
  stepRows: PreparationStepRow[]
): PreparationProposal {
  return {
    id: row.id,
    account_id: row.account_id,
    task_id: row.task_id,
    source: row.source as PreparationStepSource,
    status: row.status as PreparationProposalStatus,
    steps: stepRows.map(toPreparationStep),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function insertPreparationProposal(
  db: Database,
  row: PreparationProposalRow
): PreparationProposalRow {
  db.prepare(
    `INSERT INTO preparation_proposals (id, account_id, task_id, source, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.account_id,
    row.task_id,
    row.source,
    row.status,
    row.created_at,
    row.updated_at
  );
  return row;
}

export function insertPreparationStep(
  db: Database,
  row: PreparationStepRow
): PreparationStepRow {
  db.prepare(
    `INSERT INTO preparation_steps
      (id, account_id, proposal_id, task_id, title, description, estimated_minutes, step_order,
       status, energy_requirement, source, needs_confirmation, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.account_id,
    row.proposal_id,
    row.task_id,
    row.title,
    row.description,
    row.estimated_minutes,
    row.step_order,
    row.status,
    row.energy_requirement,
    row.source,
    row.needs_confirmation,
    row.version,
    row.created_at,
    row.updated_at
  );
  return row;
}

export function getPreparationStep(
  db: Database,
  accountId: string,
  stepId: string
): PreparationStepRow | null {
  return (
    (db
      .query("SELECT * FROM preparation_steps WHERE account_id = ? AND id = ?")
      .get(accountId, stepId) as PreparationStepRow | null) ?? null
  );
}

export function listPreparationStepsForTasks(
  db: Database,
  accountId: string,
  taskIds: readonly string[]
): PreparationStepRow[] {
  if (taskIds.length === 0) return [];
  const placeholders = taskIds.map(() => "?").join(", ");
  return db
    .query(
      `SELECT s.* FROM preparation_steps s
       WHERE s.account_id = ? AND s.task_id IN (${placeholders}) AND s.status NOT IN ('completed', 'skipped')
         AND s.proposal_id = (
           SELECT p.id FROM preparation_proposals p
           WHERE p.account_id = s.account_id AND p.task_id = s.task_id
           ORDER BY p.created_at DESC, p.rowid DESC LIMIT 1
         )
       ORDER BY s.task_id ASC, s.step_order ASC, s.id ASC`
    )
    .all(accountId, ...taskIds) as PreparationStepRow[];
}

export function updatePreparationStepRow(
  db: Database,
  row: PreparationStepRow
): PreparationStepRow {
  db.prepare(
    `UPDATE preparation_steps
     SET title = ?, description = ?, estimated_minutes = ?, step_order = ?, status = ?,
         energy_requirement = ?, needs_confirmation = ?, version = ?, updated_at = ?
     WHERE account_id = ? AND id = ?`
  ).run(
    row.title,
    row.description,
    row.estimated_minutes,
    row.step_order,
    row.status,
    row.energy_requirement,
    row.needs_confirmation,
    row.version,
    row.updated_at,
    row.account_id,
    row.id
  );
  const updated = getPreparationStep(db, row.account_id, row.id);
  if (!updated) throw storageFailure(new Error("PreparationStep hilang setelah update"));
  return updated;
}

export function markPreparationStepsScheduled(
  db: Database,
  accountId: string,
  stepIds: readonly string[],
  updatedAt: string
): void {
  if (stepIds.length === 0) return;
  const stmt = db.prepare(
    `UPDATE preparation_steps
     SET status = 'scheduled', needs_confirmation = 0, version = version + 1, updated_at = ?
     WHERE account_id = ? AND id = ? AND status IN ('proposed', 'confirmed')`
  );
  for (const stepId of stepIds) {
    stmt.run(updatedAt, accountId, stepId);
  }
}

export function markTasksScheduled(
  db: Database,
  accountId: string,
  taskIds: readonly string[],
  updatedAt: string
): void {
  if (taskIds.length === 0) return;
  const stmt = db.prepare(
    `UPDATE tasks
     SET status = 'scheduled', version = version + 1, updated_at = ?
     WHERE account_id = ? AND id = ? AND status = 'draft'`
  );
  for (const taskId of taskIds) {
    stmt.run(updatedAt, accountId, taskId);
  }
}

// --- Plan Drafts ---

export type PlanDraftRow = {
  id: string;
  account_id: string;
  status: string;
  planning_source: string;
  distribution: string;
  session_overrides_json: string;
  version: number;
  plan_hash: string;
  expected_context_version: number;
  window_start_at: string;
  window_end_at: string;
  window_timezone: string;
  current_energy: string;
  policy_json: string;
  task_ids_json: string;
  preparation_steps_json: string;
  sessions_json: string;
  reasons_json: string;
  assumptions_json: string;
  conflicts_json: string;
  alternatives_json: string;
  diff_json: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
  strategy_json?: string;
};

function parseJson<T>(raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw storageFailure(error);
  }
}

export function toPlanDraft(row: PlanDraftRow): PlanDraft {
  return {
    id: row.id,
    account_id: row.account_id,
    status: row.status as PlanDraftStatus,
    planning_source: row.planning_source as PlanDraft["planning_source"],
    distribution: row.distribution as PlanDraft["distribution"],
    session_overrides: parseJson<SessionOverride[]>(row.session_overrides_json),
    version: row.version,
    plan_hash: row.plan_hash,
    expected_context_version: row.expected_context_version,
    window: {
      start_at: row.window_start_at,
      end_at: row.window_end_at,
      timezone: row.window_timezone
    },
    current_energy: row.current_energy as Energy,
    task_ids: parseJson<string[]>(row.task_ids_json),
    preparation_steps: parseJson<PlanDraftInputStep[]>(row.preparation_steps_json),
    sessions: parseJson<PlanSession[]>(row.sessions_json),
    reasons: parseJson<string[]>(row.reasons_json),
    assumptions: parseJson<string[]>(row.assumptions_json),
    conflicts: parseJson<PlanConflict[]>(row.conflicts_json),
    alternatives: parseJson<PlanAlternative[]>(row.alternatives_json),
    diff: parseJson<PlanDiff>(row.diff_json),
    expires_at: row.expires_at,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function getPlanDraftPolicy(row: PlanDraftRow): PlannerPolicy {
  return parseJson<PlannerPolicy>(row.policy_json);
}

export function getPlanDraftSessionOverrides(row: PlanDraftRow): SessionOverride[] {
  return parseJson<SessionOverride[]>(row.session_overrides_json);
}

export function insertPlanDraft(db: Database, row: PlanDraftRow): PlanDraftRow {
  db.prepare(
    `INSERT INTO plan_drafts
      (id, account_id, status, planning_source, distribution, session_overrides_json, version, plan_hash, expected_context_version,
       window_start_at, window_end_at, window_timezone, current_energy, policy_json,
       task_ids_json, preparation_steps_json, sessions_json, reasons_json, assumptions_json,
       conflicts_json, alternatives_json, diff_json, expires_at, created_at, updated_at, strategy_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.account_id,
    row.status,
    row.planning_source,
    row.distribution,
    row.session_overrides_json,
    row.version,
    row.plan_hash,
    row.expected_context_version,
    row.window_start_at,
    row.window_end_at,
    row.window_timezone,
    row.current_energy,
    row.policy_json,
    row.task_ids_json,
    row.preparation_steps_json,
    row.sessions_json,
    row.reasons_json,
    row.assumptions_json,
    row.conflicts_json,
    row.alternatives_json,
    row.diff_json,
    row.expires_at,
    row.created_at,
    row.updated_at,
    row.strategy_json ?? "{}"
  );

  const stored = getPlanDraft(db, row.account_id, row.id);
  if (!stored) throw storageFailure(new Error("PlanDraft tidak tersimpan"));
  return stored;
}

export function getPlanDraft(
  db: Database,
  accountId: string,
  draftId: string
): PlanDraftRow | null {
  return (
    (db
      .query("SELECT * FROM plan_drafts WHERE account_id = ? AND id = ?")
      .get(accountId, draftId) as PlanDraftRow | null) ?? null
  );
}

export function updatePlanDraftRow(db: Database, row: PlanDraftRow): PlanDraftRow {
  db.prepare(
    `UPDATE plan_drafts
         SET status = ?, planning_source = ?, distribution = ?, session_overrides_json = ?, version = ?, plan_hash = ?, expected_context_version = ?,
         window_start_at = ?, window_end_at = ?, window_timezone = ?, current_energy = ?,
         policy_json = ?, task_ids_json = ?, preparation_steps_json = ?, sessions_json = ?,
         reasons_json = ?, assumptions_json = ?, conflicts_json = ?, alternatives_json = ?,
         diff_json = ?, expires_at = ?, updated_at = ?
     WHERE account_id = ? AND id = ?`
  ).run(
    row.status,
    row.planning_source,
    row.distribution,
    row.session_overrides_json,
    row.version,
    row.plan_hash,
    row.expected_context_version,
    row.window_start_at,
    row.window_end_at,
    row.window_timezone,
    row.current_energy,
    row.policy_json,
    row.task_ids_json,
    row.preparation_steps_json,
    row.sessions_json,
    row.reasons_json,
    row.assumptions_json,
    row.conflicts_json,
    row.alternatives_json,
    row.diff_json,
    row.expires_at,
    row.updated_at,
    row.account_id,
    row.id
  );

  const stored = getPlanDraft(db, row.account_id, row.id);
  if (!stored) throw storageFailure(new Error("PlanDraft hilang setelah update"));
  return stored;
}

// --- Approvals ---

export type ApprovalRow = {
  id: string;
  account_id: string;
  draft_id: string;
  plan_hash: string;
  expected_context_version: number;
  scope: string;
  status: string;
  token_hash: string | null;
  expires_at: string;
  decided_at: string | null;
  consumed_at: string | null;
  created_at: string;
};

export function toApproval(row: ApprovalRow, plaintextToken: string | null = null): Approval {
  return {
    id: row.id,
    account_id: row.account_id,
    draft_id: row.draft_id,
    plan_hash: row.plan_hash,
    expected_context_version: row.expected_context_version,
    scope: row.scope,
    status: row.status as ApprovalStatus,
    approval_token: plaintextToken,
    expires_at: row.expires_at,
    decided_at: row.decided_at,
    consumed_at: row.consumed_at,
    created_at: row.created_at
  };
}

export function insertApproval(db: Database, row: ApprovalRow): ApprovalRow {
  db.prepare(
    `INSERT INTO approvals
      (id, account_id, draft_id, plan_hash, expected_context_version, scope, status,
       token_hash, expires_at, decided_at, consumed_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.account_id,
    row.draft_id,
    row.plan_hash,
    row.expected_context_version,
    row.scope,
    row.status,
    row.token_hash,
    row.expires_at,
    row.decided_at,
    row.consumed_at,
    row.created_at
  );
  return row;
}

export function findApprovalByTokenHash(
  db: Database,
  accountId: string,
  draftId: string,
  tokenHash: string
): ApprovalRow | null {
  return (
    (db
      .query(
        "SELECT * FROM approvals WHERE account_id = ? AND draft_id = ? AND token_hash = ?"
      )
      .get(accountId, draftId, tokenHash) as ApprovalRow | null) ?? null
  );
}

export function expireOpenApprovalsForDraft(
  db: Database,
  accountId: string,
  draftId: string
): void {
  db.prepare(
    `UPDATE approvals
     SET status = 'expired'
     WHERE account_id = ? AND draft_id = ? AND status IN ('pending', 'approved')`
  ).run(accountId, draftId);
}

export function updateApprovalStatus(
  db: Database,
  accountId: string,
  approvalId: string,
  status: ApprovalStatus,
  consumedAt: string | null = null
): void {
  db.prepare(
    `UPDATE approvals SET status = ?, consumed_at = COALESCE(?, consumed_at)
     WHERE account_id = ? AND id = ?`
  ).run(status, consumedAt, accountId, approvalId);
}

// --- Plan Revisions ---

export type PlanRevisionRow = {
  id: string;
  account_id: string;
  revision_number: number;
  source_draft_id: string;
  approval_id: string;
  plan_hash: string;
  context_version: number;
  status: string;
  planning_source: string;
  window_start_at: string;
  window_end_at: string;
  window_timezone: string;
  task_ids_json: string;
  preparation_steps_json: string;
  sessions_json: string;
  reasons_json: string;
  assumptions_json: string;
  created_at: string;
  superseded_at: string | null;
  strategy_json?: string;
};

export function toPlanRevision(row: PlanRevisionRow): PlanRevision {
  return {
    id: row.id,
    account_id: row.account_id,
    revision_number: row.revision_number,
    source_draft_id: row.source_draft_id,
    approval_id: row.approval_id,
    plan_hash: row.plan_hash,
    context_version: row.context_version,
    status: row.status as PlanRevisionStatus,
    planning_source: row.planning_source as PlanDraft["planning_source"],
    window: {
      start_at: row.window_start_at,
      end_at: row.window_end_at,
      timezone: row.window_timezone
    },
    task_ids: parseJson<string[]>(row.task_ids_json),
    preparation_steps: parseJson<PlanDraftInputStep[]>(row.preparation_steps_json),
    sessions: parseJson<PlanSession[]>(row.sessions_json),
    reasons: parseJson<string[]>(row.reasons_json),
    assumptions: parseJson<string[]>(row.assumptions_json),
    created_at: row.created_at,
    superseded_at: row.superseded_at
  };
}

export function getActivePlanRevision(
  db: Database,
  accountId: string
): PlanRevisionRow | null {
  return (
    (db
      .query("SELECT * FROM plan_revisions WHERE account_id = ? AND status = 'active'")
      .get(accountId) as PlanRevisionRow | null) ?? null
  );
}

export function getPlanRevisionById(
  db: Database,
  accountId: string,
  revisionId: string
): PlanRevisionRow | null {
  return (
    (db
      .query("SELECT * FROM plan_revisions WHERE account_id = ? AND id = ?")
      .get(accountId, revisionId) as PlanRevisionRow | null) ?? null
  );
}

export function getPlanRevisionBySourceDraft(
  db: Database,
  accountId: string,
  draftId: string
): PlanRevisionRow | null {
  return (
    (db
      .query("SELECT * FROM plan_revisions WHERE account_id = ? AND source_draft_id = ?")
      .get(accountId, draftId) as PlanRevisionRow | null) ?? null
  );
}

/**
 * Audit event written in the same transaction as the active revision.
 * Idempotent apply replays must return that real ID, never a freshly minted one.
 */
export function findApplyAuditEventId(
  db: Database,
  accountId: string,
  revisionId: string
): string | null {
  const row = db
    .query(
      "SELECT id FROM audit_events WHERE account_id = ? AND action = 'plan.apply' AND resource_type = 'plan_revision' AND resource_id = ? ORDER BY created_at DESC LIMIT 1"
    )
    .get(accountId, revisionId) as { id: string } | null;
  return row?.id ?? null;
}

export function nextPlanRevisionNumber(db: Database, accountId: string): number {
  const row = db
    .query("SELECT MAX(revision_number) AS max_num FROM plan_revisions WHERE account_id = ?")
    .get(accountId) as { max_num: number | null };
  return (row.max_num ?? 0) + 1;
}

export function supersedeActivePlanRevision(
  db: Database,
  accountId: string,
  supersededAt: string
): void {
  db.prepare(
    "UPDATE plan_revisions SET status = 'superseded', superseded_at = ? WHERE account_id = ? AND status = 'active'"
  ).run(supersededAt, accountId);
}

export function reactivatePlanRevision(
  db: Database,
  accountId: string,
  revisionId: string
): PlanRevisionRow | null {
  db.prepare(
    "UPDATE plan_revisions SET status = 'active', superseded_at = NULL WHERE account_id = ? AND id = ?"
  ).run(accountId, revisionId);
  return getPlanRevisionById(db, accountId, revisionId);
}

export function insertPlanRevision(db: Database, row: PlanRevisionRow): PlanRevisionRow {
  db.prepare(
    `INSERT INTO plan_revisions
      (id, account_id, revision_number, source_draft_id, approval_id, plan_hash, context_version,
       status, planning_source, window_start_at, window_end_at, window_timezone, task_ids_json,
       preparation_steps_json, sessions_json, reasons_json, assumptions_json, created_at, superseded_at, strategy_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.account_id,
    row.revision_number,
    row.source_draft_id,
    row.approval_id,
    row.plan_hash,
    row.context_version,
    row.status,
    row.planning_source,
    row.window_start_at,
    row.window_end_at,
    row.window_timezone,
    row.task_ids_json,
    row.preparation_steps_json,
    row.sessions_json,
    row.reasons_json,
    row.assumptions_json,
    row.created_at,
    row.superseded_at,
    row.strategy_json ?? "{}"
  );

  const stored = getPlanRevisionById(db, row.account_id, row.id);
  if (!stored) throw storageFailure(new Error("PlanRevision tidak tersimpan"));
  return stored;
}

export function updatePlanRevisionSchedule(
  db: Database,
  values: {
    id: string;
    accountId: string;
    sessionsJson: string;
    windowStartAt: string;
    windowEndAt: string;
    reasonsJson?: string;
    strategyJson?: string;
  }
): PlanRevisionRow {
  db.prepare(
    `UPDATE plan_revisions
     SET sessions_json = ?,
         window_start_at = ?,
         window_end_at = ?,
         reasons_json = COALESCE(?, reasons_json),
         strategy_json = COALESCE(?, strategy_json)
     WHERE account_id = ? AND id = ?`
  ).run(
    values.sessionsJson,
    values.windowStartAt,
    values.windowEndAt,
    values.reasonsJson ?? null,
    values.strategyJson ?? null,
    values.accountId,
    values.id
  );
  const row = getPlanRevisionById(db, values.accountId, values.id);
  if (!row) throw storageFailure(new Error("PlanRevision hilang setelah update"));
  return row;
}

export function listPlanRevisions(
  db: Database,
  accountId: string,
  options: { status?: PlanRevisionStatus; limit: number; cursor?: string }
): PlanRevisionRow[] {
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
      `SELECT * FROM plan_revisions WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ?`
    )
    .all(...params) as PlanRevisionRow[];
}

// --- Reminders ---

export type ReminderRow = {
  id: string;
  account_id: string;
  revision_id: string;
  task_id: string;
  preparation_step_id: string | null;
  session_id: string | null;
  kind: string;
  title: string;
  action_label: string;
  scheduled_at: string;
  next_attempt_at: string;
  status: string;
  retry_count: number;
  version: number;
  created_at: string;
  updated_at: string;
};

export function toReminder(row: ReminderRow): Reminder {
  return {
    id: row.id,
    account_id: row.account_id,
    revision_id: row.revision_id,
    task_id: row.task_id,
    preparation_step_id: row.preparation_step_id,
    session_id: row.session_id,
    kind: row.kind as ReminderKind,
    title: row.title,
    action_label: row.action_label,
    scheduled_at: row.scheduled_at,
    next_attempt_at: row.next_attempt_at,
    status: row.status as ReminderStatus,
    retry_count: row.retry_count,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function insertReminder(db: Database, row: ReminderRow): ReminderRow {
  db.prepare(
    `INSERT INTO reminders
      (id, account_id, revision_id, task_id, preparation_step_id, session_id, kind, title,
       action_label, scheduled_at, next_attempt_at, status, retry_count, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.account_id,
    row.revision_id,
    row.task_id,
    row.preparation_step_id,
    row.session_id,
    row.kind,
    row.title,
    row.action_label,
    row.scheduled_at,
    row.next_attempt_at,
    row.status,
    row.retry_count,
    row.version,
    row.created_at,
    row.updated_at
  );
  return row;
}

export function getReminder(
  db: Database,
  accountId: string,
  reminderId: string
): ReminderRow | null {
  return (
    (db
      .query("SELECT * FROM reminders WHERE account_id = ? AND id = ?")
      .get(accountId, reminderId) as ReminderRow | null) ?? null
  );
}

export function cancelActiveRemindersForAccount(
  db: Database,
  accountId: string,
  updatedAt: string
): void {
  db.prepare(
    `UPDATE reminders
     SET status = 'cancelled', version = version + 1, updated_at = ?
     WHERE account_id = ? AND status IN ('scheduled', 'snoozed')`
  ).run(updatedAt, accountId);
}

export function cancelActiveRemindersForTask(
  db: Database,
  accountId: string,
  taskId: string,
  updatedAt: string
): void {
  db.prepare(
    `UPDATE reminders
     SET status = 'cancelled', version = version + 1, updated_at = ?
     WHERE account_id = ? AND task_id = ? AND status IN ('scheduled', 'snoozed')`
  ).run(updatedAt, accountId, taskId);
}

export function updateReminderRow(db: Database, row: ReminderRow): ReminderRow {
  db.prepare(
    `UPDATE reminders
     SET next_attempt_at = ?, status = ?, retry_count = ?, version = ?, updated_at = ?
     WHERE account_id = ? AND id = ?`
  ).run(
    row.next_attempt_at,
    row.status,
    row.retry_count,
    row.version,
    row.updated_at,
    row.account_id,
    row.id
  );
  const stored = getReminder(db, row.account_id, row.id);
  if (!stored) throw storageFailure(new Error("Reminder hilang setelah update"));
  return stored;
}

export function listTodayReminders(
  db: Database,
  accountId: string,
  cutoffIso: string,
  limit: number
): ReminderRow[] {
  return db
    .query(
      `SELECT * FROM reminders
       WHERE account_id = ?
         AND status IN ('scheduled', 'snoozed', 'delivered')
         AND next_attempt_at <= ?
       ORDER BY next_attempt_at ASC, id ASC
       LIMIT ?`
    )
    .all(accountId, cutoffIso, limit) as ReminderRow[];
}

export function listReminders(
  db: Database,
  accountId: string,
  options: { status?: ReminderStatus; revisionId?: string; limit: number; cursor?: string }
): ReminderRow[] {
  const where = ["account_id = ?"];
  const params: Array<string | number> = [accountId];

  if (options.status) {
    where.push("status = ?");
    params.push(options.status);
  }
  if (options.revisionId) {
    where.push("revision_id = ?");
    params.push(options.revisionId);
  }
  if (options.cursor) {
    const cursor = decodeCursor(options.cursor);
    if (!cursor.scheduled_at || !cursor.id) throw invalidRequest("Cursor tidak valid.");
    where.push("(scheduled_at > ? OR (scheduled_at = ? AND id > ?))");
    params.push(cursor.scheduled_at, cursor.scheduled_at, cursor.id);
  }

  params.push(options.limit + 1);

  return db
    .query(
      `SELECT * FROM reminders WHERE ${where.join(" AND ")} ORDER BY scheduled_at ASC, id ASC LIMIT ?`
    )
    .all(...params) as ReminderRow[];
}

/** Every reminder derived for one revision (used when replaying an applied plan). */
export function listRemindersForRevision(
  db: Database,
  accountId: string,
  revisionId: string
): ReminderRow[] {
  return db
    .query(
      `SELECT * FROM reminders
       WHERE account_id = ? AND revision_id = ?
       ORDER BY scheduled_at ASC, id ASC`
    )
    .all(accountId, revisionId) as ReminderRow[];
}
