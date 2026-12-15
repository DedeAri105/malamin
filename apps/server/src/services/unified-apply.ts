import type { Database } from "bun:sqlite";
import type { FastifyRequest } from "fastify";
import {
  approvalRequired,
  computePlanHash,
  contextVersionConflict,
  createId,
  deriveRemindersFromRevision,
  notFound,
  validationFailed,
  z,
  type Energy,
  type PlanDraftInputStep,
  type PlanSession,
  type Priority,
  type TaskStatus
} from "@malamin/core";
import {
  DEFAULT_PLANNER_POLICY,
  DEFAULT_REMINDER_LEAD_MINUTES,
  PLAN_DRAFT_TTL_MINUTES
} from "../config";
import { withTransaction } from "../db";
import { recordAudit } from "../http/audit";
import { sha256Hex } from "../http/security";
import { getOrCreateDefaultAreaId } from "../repositories/areas";
import {
  getAssistantProposal,
  updateAssistantProposalPayloadAndStatus,
  type AssistantProposalRow
} from "../repositories/assistant";
import {
  discardTaskDraft,
  getTask,
  insertTask,
  insertTaskDraft,
  parseStringArray,
  updateTask
} from "../repositories/drafts";
import {
  bumpPlanningContextVersion,
  cancelActiveRemindersForAccount,
  getActivePlanRevision,
  getPlanningContextVersion,
  insertApproval,
  insertPlanDraft,
  insertPlanRevision,
  insertPreparationProposal,
  insertPreparationStep,
  insertReminder,
  markTasksScheduled,
  nextPlanRevisionNumber,
  reactivatePlanRevision,
  supersedeActivePlanRevision,
  toPlanRevision,
  updatePlanRevisionSchedule
} from "../repositories/planning";
import {
  getCommitment,
  insertCommitment,
  listActiveCommitmentsInRange,
  updateCommitmentRow,
  type CommitmentBlockKind,
  type CommitmentRow
} from "../repositories/routine";

// --- Payload shapes produced by the unified harness -------------------------

const instantSchema = z.string().trim().min(1);

const unifiedEventCandidateSchema = z.object({
  event_id: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1).max(200),
  start_at: instantSchema,
  end_at: instantSchema,
  kind: z.enum(["fixed", "flexible"]).default("flexible"),
  reason: z.string().optional()
});

const unifiedCalendarEventSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    start_at: instantSchema,
    end_at: instantSchema,
    kind: z.enum(["fixed", "flexible"]).default("fixed"),
    notes: z.string().optional()
  })
  .passthrough();

const strategyBlockSchema = z.object({
  title: z.string().trim().min(1).max(200),
  start_at: instantSchema,
  end_at: instantSchema,
  reason: z.string().min(1),
  order: z.number().int().nonnegative().optional()
});

const strategyPlanPayloadSchema = z.object({
  anchor_event: z
    .object({
      kind: z.enum(["fixed", "flexible"]).optional(),
      title: z.string().trim().min(1).max(200),
      start_at: instantSchema,
      end_at: instantSchema
    })
    .optional(),
  title: z.string().trim().min(1).max(160).optional(),
  blocks: z.array(strategyBlockSchema).min(1).max(200),
  summary: z.string().trim().min(1).max(500).optional(),
  deadline: instantSchema.optional()
});

const scheduleChangePayloadSchema = z.object({
  target: z.enum(["event", "session"]),
  target_id: z.string().trim().min(1),
  action: z.enum(["update_details", "shift", "cancel", "archive"]),
  before: z.unknown().optional(),
  after: z.unknown().nullable().optional(),
  reason: z.string().nullable().optional()
});

/**
 * True when a stored assistant proposal payload came from the unified harness
 * (event upsert, strategy plan, or schedule change) instead of the legacy
 * assistant proposal shapes.
 */
export function isUnifiedHarnessPayload(payload: Record<string, unknown>): boolean {
  if (Array.isArray(payload.blocks)) return true;
  if (
    typeof payload.target === "string" &&
    typeof payload.target_id === "string" &&
    typeof payload.action === "string"
  ) {
    return true;
  }
  if (payload.candidate && typeof payload.candidate === "object") return true;
  if (typeof payload.event_id === "string") return true;
  return false;
}

// --- Undo snapshots ---------------------------------------------------------

export type UnifiedCommitmentState = {
  id: string;
  title: string;
  start_at: string;
  end_at: string;
  status: "active" | "cancelled";
  block_kind: CommitmentBlockKind;
  version: number;
};

export type UnifiedRevisionState = {
  id: string;
  sessions_json: string;
  window_start_at: string;
  window_end_at: string;
  reasons_json: string;
  strategy_json: string;
};

export type UnifiedUndoSnapshot =
  | {
      kind: "unified_commitment";
      created_commitment_id: string | null;
      previous: UnifiedCommitmentState | null;
      applied_version: number;
    }
  | {
      kind: "unified_strategy_plan";
      created_revision_id: string;
      previous_revision_id: string | null;
      created_draft_id: string;
      created_task_id: string;
      anchor_commitment_id: string | null;
    }
  | {
      kind: "unified_schedule_change";
      target: "event" | "session";
      target_id: string;
      previous_commitment: UnifiedCommitmentState | null;
      applied_version: number | null;
      revision_id: string | null;
      previous_revision: UnifiedRevisionState | null;
      task_id: string | null;
      previous_task_deadline: string | null;
      task_deadline_changed: boolean;
    };

const UNIFIED_UNDO_KINDS = new Set([
  "unified_commitment",
  "unified_strategy_plan",
  "unified_schedule_change"
]);

export function isUnifiedUndoSnapshot(snapshot: {
  kind?: unknown;
}): snapshot is UnifiedUndoSnapshot {
  return typeof snapshot.kind === "string" && UNIFIED_UNDO_KINDS.has(snapshot.kind);
}

// --- Apply outcomes --------------------------------------------------------

export type UnifiedApplyOutcome =
  | { status: "applied"; appliedResourceId: string; undoSnapshot: UnifiedUndoSnapshot | null }
  | { status: "pending"; reason: "conflict"; conflicts: string[] };

export interface ApplyUnifiedResult {
  receipt: Record<string, unknown>;
  appliedProposalIds: string[];
}

type ProposalIdentity = Pick<
  AssistantProposalRow,
  "id" | "expected_context_version" | "proposal_hash"
>;

// --- Shared helpers --------------------------------------------------------

function toCommitmentState(row: CommitmentRow): UnifiedCommitmentState {
  return {
    id: row.id,
    title: row.title,
    start_at: row.start_at,
    end_at: row.end_at,
    status: row.status as "active" | "cancelled",
    block_kind: row.block_kind,
    version: row.version
  };
}

function assertValidRange(startAt: string, endAt: string, label: string): void {
  const startMs = Date.parse(startAt);
  const endMs = Date.parse(endAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw validationFailed(`${label}: end_at harus setelah start_at.`, {
      start_at: startAt,
      end_at: endAt
    });
  }
}

function overlaps(
  left: { start_at: string; end_at: string },
  right: { start_at: string; end_at: string }
): boolean {
  return (
    Date.parse(left.start_at) < Date.parse(right.end_at) &&
    Date.parse(left.end_at) > Date.parse(right.start_at)
  );
}

function findScheduleConflicts(params: {
  db: Database;
  accountId: string;
  startAt: string;
  endAt: string;
  excludeCommitmentId?: string;
  excludeSessionId?: string;
}): string[] {
  const conflicts: string[] = [];
  for (const commitment of listActiveCommitmentsInRange(
    params.db,
    params.accountId,
    params.startAt,
    params.endAt
  )) {
    if (commitment.id === params.excludeCommitmentId) continue;
    conflicts.push(`Bentrok dengan komitmen "${commitment.title}"`);
  }
  const activeRevision = getActivePlanRevision(params.db, params.accountId);
  for (const session of activeRevision ? toPlanRevision(activeRevision).sessions : []) {
    if (session.id === params.excludeSessionId) continue;
    if (overlaps({ start_at: params.startAt, end_at: params.endAt }, session)) {
      conflicts.push(`Bentrok dengan jadwal "${session.title}"`);
    }
  }
  return conflicts;
}

function requireFreshContext(db: Database, accountId: string, expected: number): void {
  const current = getPlanningContextVersion(db, accountId);
  if (current !== expected) {
    throw contextVersionConflict(
      "Konteks perencanaan telah berubah sejak usulan dibuat. Minta asisten menyiapkan usulan terbaru.",
      { expected_context_version: expected, current_context_version: current }
    );
  }
}

function assertActiveRevision(db: Database, accountId: string, revisionId: string): void {
  const active = getActivePlanRevision(db, accountId);
  if (active?.id !== revisionId) {
    throw contextVersionConflict(
      "Revisi jadwal sudah berubah setelah perubahan ini diterapkan. Muat ulang jadwal sebelum membatalkan.",
      { expected_revision_id: revisionId, current_revision_id: active?.id ?? null }
    );
  }
}

function sortSessions(sessions: readonly PlanSession[]): PlanSession[] {
  return [...sessions].sort(
    (left, right) =>
      Date.parse(left.start_at) - Date.parse(right.start_at) ||
      Date.parse(left.end_at) - Date.parse(right.end_at) ||
      left.task_id.localeCompare(right.task_id) ||
      (left.preparation_step_id ?? "").localeCompare(right.preparation_step_id ?? "") ||
      left.chunk_index - right.chunk_index
  );
}

function windowOfSessions(
  sessions: readonly PlanSession[],
  fallback: { start_at: string; end_at: string; timezone: string }
): { start_at: string; end_at: string; timezone: string } {
  if (sessions.length === 0) return fallback;
  return sessions.reduce(
    (window, session) => ({
      start_at:
        Date.parse(session.start_at) < Date.parse(window.start_at)
          ? session.start_at
          : window.start_at,
      end_at: Date.parse(session.end_at) > Date.parse(window.end_at) ? session.end_at : window.end_at,
      timezone: window.timezone
    }),
    fallback
  );
}

/** Inserts the reminders derived from an active revision. */
export function deriveRemindersForRevision(
  db: Database,
  accountId: string,
  revision: ReturnType<typeof toPlanRevision>,
  now: string
): void {
  const availabilityRow = db
    .query("SELECT * FROM availability WHERE account_id = ?")
    .get(accountId) as {
    timezone: string;
    quiet_hours_start: string;
    quiet_hours_end: string;
  } | null;
  const quietHours = availabilityRow
    ? {
        timezone: availabilityRow.timezone,
        quiet_hours_start: availabilityRow.quiet_hours_start,
        quiet_hours_end: availabilityRow.quiet_hours_end
      }
    : null;
  const derived = deriveRemindersFromRevision({
    revision: {
      id: revision.id,
      status: "active",
      sessions: revision.sessions,
      window: revision.window
    },
    quietHours,
    now,
    leadMinutes: DEFAULT_REMINDER_LEAD_MINUTES
  });
  for (const rem of derived) {
    insertReminder(db, {
      id: createId("rem"),
      account_id: accountId,
      revision_id: rem.revision_id,
      task_id: rem.task_id,
      preparation_step_id: rem.preparation_step_id,
      session_id: rem.session_id,
      kind: rem.kind,
      title: rem.title,
      action_label: rem.action_label,
      scheduled_at: rem.scheduled_at,
      next_attempt_at: rem.next_attempt_at,
      status: "scheduled",
      retry_count: 0,
      version: 1,
      created_at: now,
      updated_at: now
    });
  }
}

// --- Event upsert ----------------------------------------------------------

function applyEventUpsertCreate(params: {
  db: Database;
  accountId: string;
  payload: Record<string, unknown>;
  now: string;
  allowApprovedConflicts: boolean;
}): UnifiedApplyOutcome {
  const { db, accountId, payload, now } = params;
  const candidate = unifiedEventCandidateSchema.parse(payload.candidate);
  assertValidRange(candidate.start_at, candidate.end_at, "Blok kalender");
  const conflicts = findScheduleConflicts({
    db,
    accountId,
    startAt: candidate.start_at,
    endAt: candidate.end_at
  });
  if (conflicts.length > 0 && !params.allowApprovedConflicts) {
    return { status: "pending", reason: "conflict", conflicts };
  }
  const inserted = insertCommitment(db, {
    id: createId("cmt"),
    accountId,
    title: candidate.title,
    startAt: candidate.start_at,
    endAt: candidate.end_at,
    source: "manual",
    createdAt: now,
    blockKind: candidate.kind
  });
  bumpPlanningContextVersion(db, accountId, now);
  return {
    status: "applied",
    appliedResourceId: inserted.id,
    undoSnapshot: {
      kind: "unified_commitment",
      created_commitment_id: inserted.id,
      previous: null,
      applied_version: inserted.version
    }
  };
}

function applyEventUpsertUpdate(params: {
  db: Database;
  accountId: string;
  payload: Record<string, unknown>;
  now: string;
  allowApprovedConflicts: boolean;
}): UnifiedApplyOutcome {
  const { db, accountId, payload, now } = params;
  const existing = getCommitment(db, accountId, String(payload.event_id ?? ""));
  if (!existing) throw notFound("Blok kalender tidak ditemukan.");
  if (existing.status === "cancelled") {
    throw approvalRequired("Blok kalender ini sudah dibatalkan dan tidak bisa diubah.", {
      commitment_id: existing.id
    });
  }

  const after = unifiedCalendarEventSchema
    .partial()
    .parse((payload.after ?? {}) as Record<string, unknown>);
  const startAt = after.start_at ?? existing.start_at;
  const endAt = after.end_at ?? existing.end_at;
  assertValidRange(startAt, endAt, "Blok kalender");
  const conflicts = findScheduleConflicts({
    db,
    accountId,
    startAt,
    endAt,
    excludeCommitmentId: existing.id
  });
  if (conflicts.length > 0 && !params.allowApprovedConflicts) {
    return { status: "pending", reason: "conflict", conflicts };
  }

  const previous = toCommitmentState(existing);
  const updated = updateCommitmentRow(db, {
    id: existing.id,
    accountId,
    title: after.title ?? existing.title,
    startAt,
    endAt,
    status: "active",
    blockKind: after.kind ?? existing.block_kind,
    version: existing.version + 1,
    updatedAt: now
  });
  bumpPlanningContextVersion(db, accountId, now);
  return {
    status: "applied",
    appliedResourceId: updated.id,
    undoSnapshot: {
      kind: "unified_commitment",
      created_commitment_id: null,
      previous,
      applied_version: updated.version
    }
  };
}

// --- Strategy plan ---------------------------------------------------------

function applyStrategyPlan(params: {
  db: Database;
  accountId: string;
  proposal: ProposalIdentity;
  payload: Record<string, unknown>;
  now: string;
  expectedContextVersion: number;
}): UnifiedApplyOutcome {
  const { db, accountId, now } = params;
  const plan = strategyPlanPayloadSchema.parse(params.payload);
  requireFreshContext(db, accountId, params.expectedContextVersion);

  const ranges = [...(plan.anchor_event ? [plan.anchor_event] : []), ...plan.blocks];
  for (const range of ranges) assertValidRange(range.start_at, range.end_at, range.title);

  const conflicts: string[] = [];
  for (const range of ranges) {
    conflicts.push(
      ...findScheduleConflicts({
        db,
        accountId,
        startAt: range.start_at,
        endAt: range.end_at
      })
    );
  }
  for (let left = 0; left < ranges.length; left += 1) {
    for (let right = left + 1; right < ranges.length; right += 1) {
      const a = ranges[left]!;
      const b = ranges[right]!;
      if (overlaps(a, b)) conflicts.push(`Blok "${a.title}" bentrok dengan "${b.title}"`);
    }
  }
  if (conflicts.length > 0) {
    throw approvalRequired(
      "Strategi ini kini bertabrakan dengan jadwal lain. Minta asisten menyusun ulang.",
      { conflicts: Array.from(new Set(conflicts)) }
    );
  }

  const previousRevisionRow = getActivePlanRevision(db, accountId);
  const previousRevision = previousRevisionRow ? toPlanRevision(previousRevisionRow) : null;

  let anchorCommitmentId: string | null = null;
  if (plan.anchor_event) {
    anchorCommitmentId = createId("cmt");
    insertCommitment(db, {
      id: anchorCommitmentId,
      accountId,
      title: plan.anchor_event.title,
      startAt: plan.anchor_event.start_at,
      endAt: plan.anchor_event.end_at,
      source: "manual",
      createdAt: now,
      blockKind: "fixed"
    });
  }

  const areaId = getOrCreateDefaultAreaId(db, accountId);
  const totalMinutes = plan.blocks.reduce(
    (sum, block) => sum + Math.round((Date.parse(block.end_at) - Date.parse(block.start_at)) / 60_000),
    0
  );
  const latestBlockEnd = plan.blocks.reduce(
    (latest, block) => (Date.parse(block.end_at) > Date.parse(latest) ? block.end_at : latest),
    plan.blocks[0]!.end_at
  );
  const orderedBlocks = [...plan.blocks].sort(
    (left, right) => (left.order ?? 0) - (right.order ?? 0)
  );
  const deadline = plan.deadline ?? plan.anchor_event?.start_at ?? latestBlockEnd;
  const taskId = createId("tsk");
  const taskDraftId = createId("tdr");
  const cleanedSummary = plan.summary
    ? plan.summary.slice(0, 160).trim().replace(/\.+$/, "").trim()
    : "";
  const strategyTitle =
    plan.title ??
    plan.anchor_event?.title ??
    orderedBlocks[0]?.title ??
    (cleanedSummary || undefined) ??
    "Rencana strategi kegiatan";
  const notes = plan.summary ?? "";

  insertTaskDraft(db, {
    id: taskDraftId,
    account_id: accountId,
    title: strategyTitle,
    area_id: areaId,
    tags: [],
    deadline,
    estimate_minutes: totalMinutes,
    progress: 0,
    priority: "medium" as Priority,
    energy_requirement: "medium" as Energy,
    commitment_id: null,
    notes,
    missing_fields: [],
    assumed_fields: [],
    source: "capture",
    status: "staged",
    staged_task_id: taskId,
    version: 1,
    created_at: now,
    updated_at: now
  });
  insertTask(db, {
    id: taskId,
    account_id: accountId,
    origin_draft_id: taskDraftId,
    area_id: areaId,
    tags: [],
    commitment_id: null,
    title: strategyTitle,
    deadline,
    estimate_minutes: totalMinutes,
    progress: 0,
    priority: "medium" as Priority,
    energy_requirement: "medium" as Energy,
    notes,
    source: "capture",
    status: "scheduled",
    version: 1,
    created_at: now,
    updated_at: now
  });

  // Blok strategi yang sudah disetujui lewat approval proposal langsung
  // terjadwal: proposal mengikuti pola planning.ts ("proposed" saat dibuat),
  // step-nya "scheduled" + needs_confirmation = 0 seperti
  // markPreparationStepsScheduled pada apply PlanDraft. step_order memakai
  // index + 1 (selaras chunk_index sesi) agar selalu >= 1 dan mempertahankan
  // urutan blok terurut, dan estimated_minutes dijepit ke rentang CHECK DB
  // 5..1440 tanpa mengubah durasi blok yang normal.
  const preparationProposalId = createId("prp");
  insertPreparationProposal(db, {
    id: preparationProposalId,
    account_id: accountId,
    task_id: taskId,
    source: "ai_proposal",
    status: "proposed",
    created_at: now,
    updated_at: now
  });
  const newStepRows = orderedBlocks.map((block, index) =>
    insertPreparationStep(db, {
      id: createId("step"),
      account_id: accountId,
      proposal_id: preparationProposalId,
      task_id: taskId,
      title: block.title,
      description: block.reason,
      estimated_minutes: Math.min(
        1440,
        Math.max(5, Math.round((Date.parse(block.end_at) - Date.parse(block.start_at)) / 60_000))
      ),
      step_order: index + 1,
      status: "scheduled",
      energy_requirement: "medium",
      source: "ai_proposal",
      needs_confirmation: 0,
      version: 1,
      created_at: now,
      updated_at: now
    })
  );
  const newPlanSteps: PlanDraftInputStep[] = newStepRows.map((row) => ({
    id: row.id,
    task_id: row.task_id,
    title: row.title,
    estimated_minutes: row.estimated_minutes,
    order: row.step_order,
    energy_requirement: row.energy_requirement as Energy
  }));
  const newSessions: PlanSession[] = orderedBlocks.map((block, index) => ({
    id: createId("ses"),
    task_id: taskId,
    preparation_step_id: newStepRows[index]!.id,
    title: block.title,
    start_at: block.start_at,
    end_at: block.end_at,
    duration_minutes: Math.max(
      1,
      Math.round((Date.parse(block.end_at) - Date.parse(block.start_at)) / 60_000)
    ),
    chunk_index: index + 1,
    chunk_count: orderedBlocks.length,
    energy_requirement: "medium" as Energy,
    reason: block.reason
  }));

  const preservedTaskIds = (previousRevision?.task_ids ?? []).filter((taskIdToCheck) => {
    const task = getTask(db, accountId, taskIdToCheck);
    return task !== null && task.status !== "archived" && task.status !== "completed";
  });
  const preservedTaskIdSet = new Set(preservedTaskIds);
  const preservedSteps = (previousRevision?.preparation_steps ?? []).filter((step) =>
    preservedTaskIdSet.has(step.task_id)
  );
  const preservedSessions = (previousRevision?.sessions ?? []).filter((session) =>
    preservedTaskIdSet.has(session.task_id)
  );

  const finalTaskIds = [...preservedTaskIds, taskId];
  const finalSessions = sortSessions([...newSessions, ...preservedSessions]);
  const finalSteps: PlanDraftInputStep[] = [...preservedSteps, ...newPlanSteps].sort(
    (left, right) =>
      left.task_id.localeCompare(right.task_id) ||
      left.order - right.order ||
      left.id.localeCompare(right.id)
  );
  const finalWindow = windowOfSessions(finalSessions, {
    start_at: ranges[0]!.start_at,
    end_at: latestBlockEnd,
    timezone: previousRevision?.window.timezone ?? "UTC"
  });

  const nextContextVersion = bumpPlanningContextVersion(db, accountId, now);
  const policy = DEFAULT_PLANNER_POLICY;
  const planHash = computePlanHash({
    task_ids: finalTaskIds,
    preparation_steps: finalSteps,
    sessions: finalSessions,
    window: finalWindow,
    current_energy: "medium",
    policy,
    expected_context_version: nextContextVersion
  });
  const reasons = [
    `Strategi "${strategyTitle}" berisi ${plan.blocks.length} blok (${totalMinutes} menit).`,
    ...(plan.anchor_event ? [`Acara inti: ${plan.anchor_event.title}.`] : []),
    ...(preservedSessions.length > 0
      ? ["Jadwal kegiatan aktif lainnya tetap dipertahankan."]
      : [])
  ];
  const strategyJson = JSON.stringify({
    anchor_event: plan.anchor_event ?? null,
    blocks: plan.blocks,
    summary: plan.summary ?? null
  });
  const planDraftId = createId("pln");
  const approvalId = createId("apr");
  const revisionId = createId("rev");
  const expiresAt = new Date(Date.parse(now) + PLAN_DRAFT_TTL_MINUTES * 60_000)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");

  insertPlanDraft(db, {
    id: planDraftId,
    account_id: accountId,
    status: "applied",
    planning_source: "deterministic",
    distribution: "auto",
    session_overrides_json: JSON.stringify([]),
    version: 1,
    plan_hash: planHash,
    expected_context_version: nextContextVersion,
    window_start_at: finalWindow.start_at,
    window_end_at: finalWindow.end_at,
    window_timezone: finalWindow.timezone,
    current_energy: "medium",
    policy_json: JSON.stringify(policy),
    task_ids_json: JSON.stringify(finalTaskIds),
    preparation_steps_json: JSON.stringify(finalSteps),
    sessions_json: JSON.stringify(finalSessions),
    reasons_json: JSON.stringify(reasons),
    assumptions_json: JSON.stringify([]),
    conflicts_json: JSON.stringify([]),
    alternatives_json: JSON.stringify([]),
    diff_json: JSON.stringify({
      before: (previousRevision?.sessions ?? []).map((session) => ({
        task_id: session.task_id,
        title: session.title,
        start_at: session.start_at,
        end_at: session.end_at
      })),
      after: finalSessions.map((session) => ({
        task_id: session.task_id,
        title: session.title,
        start_at: session.start_at,
        end_at: session.end_at
      }))
    }),
    expires_at: expiresAt,
    created_at: now,
    updated_at: now,
    strategy_json: strategyJson
  });

  insertApproval(db, {
    id: approvalId,
    account_id: accountId,
    draft_id: planDraftId,
    plan_hash: planHash,
    expected_context_version: nextContextVersion,
    scope: "unified_strategy",
    status: "consumed",
    token_hash: sha256Hex(params.proposal.proposal_hash),
    expires_at: expiresAt,
    decided_at: now,
    consumed_at: now,
    created_at: now
  });

  supersedeActivePlanRevision(db, accountId, now);
  const insertedRevision = insertPlanRevision(db, {
    id: revisionId,
    account_id: accountId,
    revision_number: nextPlanRevisionNumber(db, accountId),
    source_draft_id: planDraftId,
    approval_id: approvalId,
    plan_hash: planHash,
    context_version: nextContextVersion,
    status: "active",
    planning_source: "deterministic",
    window_start_at: finalWindow.start_at,
    window_end_at: finalWindow.end_at,
    window_timezone: finalWindow.timezone,
    task_ids_json: JSON.stringify(finalTaskIds),
    preparation_steps_json: JSON.stringify(finalSteps),
    sessions_json: JSON.stringify(finalSessions),
    reasons_json: JSON.stringify(reasons),
    assumptions_json: JSON.stringify([]),
    created_at: now,
    superseded_at: null,
    strategy_json: strategyJson
  });

  markTasksScheduled(db, accountId, [taskId], now);
  cancelActiveRemindersForAccount(db, accountId, now);
  deriveRemindersForRevision(db, accountId, toPlanRevision(insertedRevision), now);

  return {
    status: "applied",
    appliedResourceId: revisionId,
    undoSnapshot: {
      kind: "unified_strategy_plan",
      created_revision_id: revisionId,
      previous_revision_id: previousRevision?.id ?? null,
      created_draft_id: taskDraftId,
      created_task_id: taskId,
      anchor_commitment_id: anchorCommitmentId
    }
  };
}

// --- Schedule change -------------------------------------------------------

function applyScheduleChange(params: {
  db: Database;
  accountId: string;
  payload: Record<string, unknown>;
  now: string;
  expectedContextVersion: number;
  allowApprovedConflicts: boolean;
}): UnifiedApplyOutcome {
  const { db, accountId, now } = params;
  const change = scheduleChangePayloadSchema.parse(params.payload);
  requireFreshContext(db, accountId, params.expectedContextVersion);
  const after = (change.after ?? {}) as Record<string, unknown>;

  if (change.target === "event") {
    const existing = getCommitment(db, accountId, change.target_id);
    if (!existing) throw notFound("Blok kalender tidak ditemukan.");
    const previous = toCommitmentState(existing);
    let title = existing.title;
    let startAt = existing.start_at;
    let endAt = existing.end_at;
    let status = existing.status as "active" | "cancelled";

    if (change.action === "cancel" || change.action === "archive") {
      status = "cancelled";
    } else if (change.action === "shift") {
      startAt = typeof after.start_at === "string" ? after.start_at : existing.start_at;
      endAt = typeof after.end_at === "string" ? after.end_at : existing.end_at;
      assertValidRange(startAt, endAt, "Blok kalender");
      const conflicts = findScheduleConflicts({
        db,
        accountId,
        startAt,
        endAt,
        excludeCommitmentId: existing.id
      });
      if (conflicts.length > 0 && !params.allowApprovedConflicts) {
        return { status: "pending", reason: "conflict", conflicts };
      }
    } else if (typeof after.title === "string" && after.title.trim().length > 0) {
      title = after.title.trim();
    }

    const updated = updateCommitmentRow(db, {
      id: existing.id,
      accountId,
      title,
      startAt,
      endAt,
      status,
      blockKind: existing.block_kind,
      version: existing.version + 1,
      updatedAt: now
    });
    bumpPlanningContextVersion(db, accountId, now);
    return {
      status: "applied",
      appliedResourceId: updated.id,
      undoSnapshot: {
        kind: "unified_schedule_change",
        target: "event",
        target_id: updated.id,
        previous_commitment: previous,
        applied_version: updated.version,
        revision_id: null,
        previous_revision: null,
        task_id: null,
        previous_task_deadline: null,
        task_deadline_changed: false
      }
    };
  }

  const revisionRow = getActivePlanRevision(db, accountId);
  if (!revisionRow) throw notFound("Jadwal aktif tidak ditemukan.");
  const revision = toPlanRevision(revisionRow);
  const index = revision.sessions.findIndex((session) => session.id === change.target_id);
  if (index < 0) throw notFound("Sesi jadwal tidak ditemukan.");
  const session = revision.sessions[index]!;
  const previousRevision: UnifiedRevisionState = {
    id: revisionRow.id,
    sessions_json: revisionRow.sessions_json,
    window_start_at: revisionRow.window_start_at,
    window_end_at: revisionRow.window_end_at,
    reasons_json: revisionRow.reasons_json,
    strategy_json: revisionRow.strategy_json ?? "{}"
  };
  const sessions = [...revision.sessions];
  let reasonNote = `Perubahan jadwal: ${change.action} "${session.title}".`;

  if (change.action === "shift") {
    const startAt = typeof after.start_at === "string" ? after.start_at : session.start_at;
    const endAt = typeof after.end_at === "string" ? after.end_at : session.end_at;
    assertValidRange(startAt, endAt, "Sesi jadwal");
    const conflicts = findScheduleConflicts({
      db,
      accountId,
      startAt,
      endAt,
      excludeSessionId: session.id
    });
    if (conflicts.length > 0 && !params.allowApprovedConflicts) {
      return { status: "pending", reason: "conflict", conflicts };
    }
    sessions[index] = {
      ...session,
      start_at: startAt,
      end_at: endAt,
      duration_minutes: Math.max(1, Math.round((Date.parse(endAt) - Date.parse(startAt)) / 60_000))
    };
    reasonNote = `Sesi "${session.title}" digeser ke ${startAt} – ${endAt}.`;
  } else if (change.action === "update_details") {
    const title =
      typeof after.title === "string" && after.title.trim().length > 0
        ? after.title.trim()
        : session.title;
    sessions[index] = { ...session, title };
    reasonNote = `Judul sesi "${session.title}" diubah menjadi "${title}".`;
  } else {
    sessions.splice(index, 1);
    reasonNote = `Sesi "${session.title}" ${change.action === "archive" ? "diarsipkan" : "dibatalkan"}.`;
  }

  const task = getTask(db, accountId, session.task_id);
  const previousTaskDeadline = task?.deadline ?? null;
  let taskDeadlineChanged = false;
  if (task && "deadline" in after) {
    const deadline = after.deadline === null ? null : String(after.deadline);
    updateTask(db, {
      id: task.id,
      account_id: task.account_id,
      origin_draft_id: task.origin_draft_id,
      area_id: task.area_id,
      tags: parseStringArray(task.tags),
      commitment_id: task.commitment_id,
      title: task.title,
      deadline,
      estimate_minutes: task.estimate_minutes,
      progress: task.progress,
      priority: task.priority as Priority,
      energy_requirement: task.energy_requirement as Energy,
      notes: task.notes,
      source: task.source as "manual" | "capture" | "import",
      status: task.status as TaskStatus,
      version: task.version + 1,
      created_at: task.created_at,
      updated_at: now
    });
    taskDeadlineChanged = true;
    reasonNote = `${reasonNote} Tenggat tugas diperbarui.`;
  }

  const sorted = sortSessions(sessions);
  const window = windowOfSessions(sorted, revision.window);
  const updatedRevision = updatePlanRevisionSchedule(db, {
    id: revisionRow.id,
    accountId,
    sessionsJson: JSON.stringify(sorted),
    windowStartAt: window.start_at,
    windowEndAt: window.end_at,
    reasonsJson: JSON.stringify([...revision.reasons, reasonNote])
  });
  cancelActiveRemindersForAccount(db, accountId, now);
  deriveRemindersForRevision(db, accountId, toPlanRevision(updatedRevision), now);
  bumpPlanningContextVersion(db, accountId, now);

  return {
    status: "applied",
    appliedResourceId: revisionRow.id,
    undoSnapshot: {
      kind: "unified_schedule_change",
      target: "session",
      target_id: session.id,
      previous_commitment: null,
      applied_version: null,
      revision_id: revisionRow.id,
      previous_revision: previousRevision,
      task_id: task?.id ?? null,
      previous_task_deadline: previousTaskDeadline,
      task_deadline_changed: taskDeadlineChanged
    }
  };
}

// --- Entry points ----------------------------------------------------------

/**
 * Applies one stored unified-harness proposal inside the caller's transaction.
 * Conflict-only failures are reported as `pending` for the batch entry point;
 * the approve endpoint turns that into a 409 because the user can retry later.
 */
export function applyUnifiedProposalRowInTx(params: {
  db: Database;
  accountId: string;
  proposalRow: ProposalIdentity;
  payload: Record<string, unknown>;
  now: string;
  expectedContextVersion?: number;
  allowApprovedConflicts?: boolean;
}): UnifiedApplyOutcome {
  const expectedContextVersion =
    params.expectedContextVersion ?? params.proposalRow.expected_context_version;

  if (Array.isArray(params.payload.blocks)) {
    return applyStrategyPlan({
      db: params.db,
      accountId: params.accountId,
      proposal: params.proposalRow,
      payload: params.payload,
      now: params.now,
      expectedContextVersion
    });
  }
  if (
    typeof params.payload.target === "string" &&
    typeof params.payload.target_id === "string" &&
    typeof params.payload.action === "string"
  ) {
    return applyScheduleChange({
      db: params.db,
      accountId: params.accountId,
      payload: params.payload,
      now: params.now,
      expectedContextVersion,
      allowApprovedConflicts: params.allowApprovedConflicts === true
    });
  }
  if (
    typeof params.payload.event_id === "string" &&
    params.payload.candidate === undefined
  ) {
    requireFreshContext(params.db, params.accountId, expectedContextVersion);
    return applyEventUpsertUpdate({
      db: params.db,
      accountId: params.accountId,
      payload: params.payload,
      now: params.now,
      allowApprovedConflicts: params.allowApprovedConflicts === true
    });
  }
  if (params.payload.candidate && typeof params.payload.candidate === "object") {
    requireFreshContext(params.db, params.accountId, expectedContextVersion);
    return applyEventUpsertCreate({
      db: params.db,
      accountId: params.accountId,
      payload: params.payload,
      now: params.now,
      allowApprovedConflicts: params.allowApprovedConflicts === true
    });
  }
  throw validationFailed("Payload proposal harness tidak dikenali.", {
    proposal_id: params.proposalRow.id
  });
}

/**
 * Applies a batch of unified-harness proposals in one SQLite transaction.
 * Non-conflicting proposals are applied and receive an Undo snapshot; proposals
 * that still conflict stay pending for an explicit user approval.
 */
export function applyUnifiedProposalIds(
  db: Database,
  input: {
    accountId: string;
    proposalIds: string[];
    request: FastifyRequest;
    now: string;
  }
): ApplyUnifiedResult {
  const work = (): ApplyUnifiedResult => {
    const appliedProposalIds: string[] = [];
    const pending: Array<{ proposal_id: string; reason: string; conflicts?: string[] }> = [];

    for (const proposalId of input.proposalIds) {
      const row = getAssistantProposal(db, input.accountId, proposalId);
      if (!row || row.status !== "pending") continue;
      const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
      if (!isUnifiedHarnessPayload(payload)) {
        throw validationFailed("Proposal ini bukan proposal harness terpadu.", {
          proposal_id: row.id
        });
      }

      const expectedContextVersion =
        appliedProposalIds.length === 0
          ? row.expected_context_version
          : getPlanningContextVersion(db, input.accountId);

      const outcome = applyUnifiedProposalRowInTx({
        db,
        accountId: input.accountId,
        proposalRow: row,
        payload,
        now: input.now,
        expectedContextVersion,
        allowApprovedConflicts: false
      });

      if (outcome.status === "pending") {
        pending.push({
          proposal_id: row.id,
          reason: outcome.reason,
          conflicts: outcome.conflicts
        });
        continue;
      }

      const contextVersion = getPlanningContextVersion(db, input.accountId);
      updateAssistantProposalPayloadAndStatus(db, {
        id: row.id,
        accountId: input.accountId,
        status: "approved",
        payloadJson: JSON.stringify({
          ...payload,
          auto_applied: true,
          applied_context_version: contextVersion,
          undo_snapshot: outcome.undoSnapshot
        }),
        appliedResourceId: outcome.appliedResourceId,
        decidedAt: input.now
      });
      recordAudit(db, input.request, {
        action: "unified.proposal.auto_apply",
        resourceType: "assistant_proposal",
        resourceId: row.id,
        statusCode: 200,
        details: {
          applied_resource_id: outcome.appliedResourceId,
          context_version: contextVersion
        }
      });
      appliedProposalIds.push(row.id);
    }

    const receipt: Record<string, unknown> = {
      receipt_id: createId("rct"),
      status:
        appliedProposalIds.length > 0 ? "applied" : pending.length > 0 ? "pending" : "rejected",
      summary:
        appliedProposalIds.length > 0
          ? `${appliedProposalIds.length} perubahan diterapkan otomatis dan bisa dibatalkan.`
          : pending.length > 0
            ? `${pending.length} usulan masih bentrok dan menunggu persetujuan.`
            : "Tidak ada usulan yang bisa diterapkan.",
      undoable: appliedProposalIds.length > 0,
      proposal_id: appliedProposalIds[0] ?? null,
      applied_proposal_ids: appliedProposalIds,
      pending_proposals: pending,
      created_at: input.now
    };

    return { receipt, appliedProposalIds };
  };
  return (db as Database & { inTransaction?: boolean }).inTransaction === true
    ? work()
    : withTransaction(db, work);
}

/** Reverts a unified-harness undo snapshot inside the caller's transaction. */
export function undoUnifiedSnapshot(params: {
  db: Database;
  accountId: string;
  snapshot: UnifiedUndoSnapshot;
  now: string;
}): void {
  const { db, accountId, snapshot, now } = params;
  switch (snapshot.kind) {
    case "unified_commitment": {
      if (snapshot.created_commitment_id) {
        const row = getCommitment(db, accountId, snapshot.created_commitment_id);
        if (row && row.status !== "cancelled") {
          updateCommitmentRow(db, {
            id: row.id,
            accountId,
            title: row.title,
            startAt: row.start_at,
            endAt: row.end_at,
            status: "cancelled",
            blockKind: row.block_kind,
            version: row.version + 1,
            updatedAt: now
          });
          bumpPlanningContextVersion(db, accountId, now);
        }
        return;
      }
      const previous = snapshot.previous;
      if (!previous) return;
      const row = getCommitment(db, accountId, previous.id);
      if (!row) {
        throw contextVersionConflict("Blok kalender sudah dihapus sebelum Undo.", {
          commitment_id: previous.id
        });
      }
      if (row.version !== snapshot.applied_version) {
        throw contextVersionConflict("Blok kalender sudah berubah sebelum Undo.", {
          commitment_id: row.id,
          expected_version: snapshot.applied_version,
          current_version: row.version
        });
      }
      updateCommitmentRow(db, {
        id: row.id,
        accountId,
        title: previous.title,
        startAt: previous.start_at,
        endAt: previous.end_at,
        status: previous.status,
        blockKind: previous.block_kind,
        version: row.version + 1,
        updatedAt: now
      });
      bumpPlanningContextVersion(db, accountId, now);
      return;
    }
    case "unified_strategy_plan": {
      assertActiveRevision(db, accountId, snapshot.created_revision_id);
      supersedeActivePlanRevision(db, accountId, now);
      cancelActiveRemindersForAccount(db, accountId, now);
      if (snapshot.previous_revision_id) {
        const restored = reactivatePlanRevision(db, accountId, snapshot.previous_revision_id);
        if (!restored) {
          throw contextVersionConflict("Revisi jadwal sebelumnya tidak tersedia lagi.", {
            previous_revision_id: snapshot.previous_revision_id
          });
        }
        deriveRemindersForRevision(db, accountId, toPlanRevision(restored), now);
      }
      const task = getTask(db, accountId, snapshot.created_task_id);
      if (task && task.status !== "archived") {
        updateTask(db, {
          id: task.id,
          account_id: task.account_id,
          origin_draft_id: task.origin_draft_id,
          area_id: task.area_id,
          tags: parseStringArray(task.tags),
          commitment_id: task.commitment_id,
          title: task.title,
          deadline: task.deadline,
          estimate_minutes: task.estimate_minutes,
          progress: task.progress,
          priority: task.priority as Priority,
          energy_requirement: task.energy_requirement as Energy,
          notes: task.notes,
          source: task.source as "manual" | "capture" | "import",
          status: "archived",
          version: task.version + 1,
          created_at: task.created_at,
          updated_at: now
        });
      }
      discardTaskDraft(db, accountId, snapshot.created_draft_id, now);
      // Task strategi hanya diarsipkan (bukan dihapus) saat Undo, jadi
      // ON DELETE CASCADE tidak berjalan: hapus proposal + step persiapan
      // task ini agar tidak menjadi yatim yang muncul lagi lewat
      // listPreparationStepsForTasks sebagai proposal terbaru task tersebut.
      db.prepare("DELETE FROM preparation_steps WHERE account_id = ? AND task_id = ?").run(
        accountId,
        snapshot.created_task_id
      );
      db.prepare("DELETE FROM preparation_proposals WHERE account_id = ? AND task_id = ?").run(
        accountId,
        snapshot.created_task_id
      );
      if (snapshot.anchor_commitment_id) {
        const anchor = getCommitment(db, accountId, snapshot.anchor_commitment_id);
        if (anchor && anchor.status !== "cancelled") {
          updateCommitmentRow(db, {
            id: anchor.id,
            accountId,
            title: anchor.title,
            startAt: anchor.start_at,
            endAt: anchor.end_at,
            status: "cancelled",
            blockKind: anchor.block_kind,
            version: anchor.version + 1,
            updatedAt: now
          });
        }
      }
      bumpPlanningContextVersion(db, accountId, now);
      return;
    }
    case "unified_schedule_change": {
      if (snapshot.target === "event") {
        const previous = snapshot.previous_commitment;
        if (!previous) return;
        const row = getCommitment(db, accountId, snapshot.target_id);
        if (!row) {
          throw contextVersionConflict("Blok kalender sudah dihapus sebelum Undo.", {
            commitment_id: snapshot.target_id
          });
        }
        if (row.version !== snapshot.applied_version) {
          throw contextVersionConflict("Blok kalender sudah berubah sebelum Undo.", {
            commitment_id: row.id,
            expected_version: snapshot.applied_version,
            current_version: row.version
          });
        }
        updateCommitmentRow(db, {
          id: row.id,
          accountId,
          title: previous.title,
          startAt: previous.start_at,
          endAt: previous.end_at,
          status: previous.status,
          blockKind: previous.block_kind,
          version: row.version + 1,
          updatedAt: now
        });
        bumpPlanningContextVersion(db, accountId, now);
        return;
      }

      if (!snapshot.revision_id || !snapshot.previous_revision) {
        throw contextVersionConflict("Snapshot Undo jadwal belum lengkap. Muat ulang data terbaru.", {
          target_id: snapshot.target_id
        });
      }
      assertActiveRevision(db, accountId, snapshot.revision_id);
      const restored = updatePlanRevisionSchedule(db, {
        id: snapshot.revision_id,
        accountId,
        sessionsJson: snapshot.previous_revision.sessions_json,
        windowStartAt: snapshot.previous_revision.window_start_at,
        windowEndAt: snapshot.previous_revision.window_end_at,
        reasonsJson: snapshot.previous_revision.reasons_json,
        strategyJson: snapshot.previous_revision.strategy_json
      });
      cancelActiveRemindersForAccount(db, accountId, now);
      deriveRemindersForRevision(db, accountId, toPlanRevision(restored), now);
      if (snapshot.task_deadline_changed && snapshot.task_id) {
        const task = getTask(db, accountId, snapshot.task_id);
        if (task) {
          updateTask(db, {
            id: task.id,
            account_id: task.account_id,
            origin_draft_id: task.origin_draft_id,
            area_id: task.area_id,
            tags: parseStringArray(task.tags),
            commitment_id: task.commitment_id,
            title: task.title,
            deadline: snapshot.previous_task_deadline,
            estimate_minutes: task.estimate_minutes,
            progress: task.progress,
            priority: task.priority as Priority,
            energy_requirement: task.energy_requirement as Energy,
            notes: task.notes,
            source: task.source as "manual" | "capture" | "import",
            status: task.status as TaskStatus,
            version: task.version + 1,
            created_at: task.created_at,
            updated_at: now
          });
        }
      }
      bumpPlanningContextVersion(db, accountId, now);
      return;
    }
  }
}
