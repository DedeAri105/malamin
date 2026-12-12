import type { Database } from "bun:sqlite";
import {
  approvalRequired,
  computeDeterministicPlan,
  computePlanHash,
  constraintViolation,
  contextVersionConflict,
  createCommitmentSchema,
  createId,
  createTaskDraftSchema,
  deriveDraftReadiness,
  deriveRemindersFromRevision,
  energySchema,
  expandAwakeSlots,
  isEndAfterStart,
  isValidIanaZone,
  notFound,
  planDistributionModeSchema,
  planDraftInputStepSchema,
  plannerPolicySchema,
  planningWindowSchema,
  prioritySchema,
  saveAvailabilitySchema,
  sessionOverrideSchema,
  tagsSchema,
  updateTaskSchema,
  validationFailed,
  z,
  type Availability,
  type Energy,
  type PlanDistributionMode,
  type PlanDraftInputStep,
  type PlanSession,
  type PlannerTaskInput,
  type Priority,
  type PreparationStepStatus,
  type ReminderStatus,
  type SessionOverride,
  type TaskStatus
} from "@malamin/core";
import {
  DEFAULT_PLANNER_POLICY,
  DEFAULT_REMINDER_LEAD_MINUTES,
  PLAN_DRAFT_TTL_MINUTES
} from "../config";
import { buildPartialRescheduleInput } from "../ai/assistant-agent";
import { sha256Hex } from "../http/security";
import { getOrCreateDefaultAreaId } from "../repositories/areas";
import type { getAssistantProposal } from "../repositories/assistant";
import {
  getTask,
  getTaskDraft,
  discardTaskDraft,
  insertTask,
  insertTaskDraft,
  parseStringArray,
  updateTask,
  type TaskRow
} from "../repositories/drafts";
import {
  bumpPlanningContextVersion,
  cancelActiveRemindersForAccount,
  cancelActiveRemindersForTask,
  getActivePlanRevision,
  getPlanningContextVersion,
  getPreparationStep,
  getReminder,
  insertApproval,
  insertPlanDraft,
  insertPlanRevision,
  insertReminder,
  markPreparationStepsScheduled,
  markTasksScheduled,
  nextPlanRevisionNumber,
  reactivatePlanRevision,
  supersedeActivePlanRevision,
  toPlanRevision,
  updatePreparationStepRow,
  updateReminderRow
} from "../repositories/planning";
import {
  deleteAvailability,
  getAvailability,
  getCommitment,
  insertAvailability,
  insertCommitment,
  listActiveCommitmentsInRange,
  toAvailability,
  updateAvailabilityRow,
  updateCommitmentRow
} from "../repositories/routine";

type ProposalRow = NonNullable<ReturnType<typeof getAssistantProposal>>;

const applyReschedulePayloadSchema = z.object({
  task_ids: z.array(z.string().min(1)).min(1),
  preparation_steps: z.array(planDraftInputStepSchema).default([]),
  window: planningWindowSchema,
  current_energy: energySchema.default("medium"),
  distribution: planDistributionModeSchema.optional(),
  policy: plannerPolicySchema.optional(),
  session_overrides: z.array(sessionOverrideSchema).optional(),
  session_ids: z.array(z.string().min(1)).optional(),
  reason: z.string().optional()
});

const directSchedulePayloadSchema = z.object({
  title: z.string().trim().min(1).max(200),
  start_at: z.string().min(1),
  end_at: z.string().min(1),
  timezone: z.string().min(1),
  priority: prioritySchema.optional(),
  tags: tagsSchema.optional(),
  notes: z.string().max(1000).optional()
});

type UndoPreparationStepState = {
  step_id: string;
  status: PreparationStepStatus;
  needs_confirmation: boolean;
};

type UndoReminderState = {
  id: string;
  status: ReminderStatus;
  retry_count: number;
};

export type AssistantUndoSnapshot =
  | {
      kind: "update_availability";
      previous: {
        timezone: string;
        sleep_start: string;
        sleep_end: string;
        quiet_hours_start: string;
        quiet_hours_end: string;
        weekly_windows: Availability["weekly_windows"];
      } | null;
    }
  | { kind: "create_commitment"; commitment_id: string }
  | {
      kind: "create_task_draft";
      draft_id: string;
      resource_version: number;
      resource_updated_at: string;
    }
  | {
      kind: "update_task";
      task_id: string;
      previous: {
        title: string;
        deadline: string | null;
        estimate_minutes: number | null;
        priority: Priority;
        tags: string[];
        notes: string;
      };
      planning_relevant: boolean;
      resource_version: number;
      resource_updated_at: string;
    }
  | {
      kind: "reschedule_plan";
      created_revision_id: string;
      previous_revision_id: string | null;
      newly_scheduled_task_ids: string[];
      preparation_steps: UndoPreparationStepState[];
      reminders: UndoReminderState[];
    }
  | {
      kind: "schedule_direct_block";
      created_task_id: string;
      created_draft_id: string;
      created_revision_id: string;
      previous_revision_id: string | null;
      preparation_steps: UndoPreparationStepState[];
      reminders: UndoReminderState[];
    };

const UNDO_KINDS = new Set([
  "update_availability",
  "create_commitment",
  "create_task_draft",
  "update_task",
  "reschedule_plan",
  "schedule_direct_block"
]);

export function parseUndoSnapshot(payload: Record<string, unknown>): AssistantUndoSnapshot | null {
  const snap = payload.undo_snapshot;
  if (!snap || typeof snap !== "object") return null;
  const kind = (snap as { kind?: unknown }).kind;
  if (typeof kind !== "string" || !UNDO_KINDS.has(kind)) return null;
  return snap as AssistantUndoSnapshot;
}

function formatClockInZone(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: isValidIanaZone(timezone) ? timezone : "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function scheduleConflicts(params: {
  db: Database;
  accountId: string;
  startAt: string;
  endAt: string;
  timezone: string;
  excludeCommitmentId?: string;
  includeSleep?: boolean;
  detailed?: boolean;
}): string[] {
  const startMs = Date.parse(params.startAt);
  const endMs = Date.parse(params.endAt);
  const conflicts: string[] = [];
  if (params.includeSleep) {
    const availabilityRow = getAvailability(params.db, params.accountId);
    if (availabilityRow) {
      const availability = toAvailability(availabilityRow);
      const awakeSlots = expandAwakeSlots(
        startMs,
        endMs,
        params.timezone,
        availability
      );
      if (
        awakeSlots.length !== 1 ||
        awakeSlots[0]?.startMs !== startMs ||
        awakeSlots[0]?.endMs !== endMs
      ) {
        conflicts.push(
          `Bentrok dengan jam tidur ${availability.sleep_start}–${availability.sleep_end} (${availability.timezone})`
        );
      }
    }
  }
  for (const commitment of listActiveCommitmentsInRange(
    params.db,
    params.accountId,
    params.startAt,
    params.endAt
  )) {
    if (commitment.id === params.excludeCommitmentId) continue;
    conflicts.push(
      params.detailed
        ? `Bentrok dengan komitmen "${commitment.title}" (${formatClockInZone(commitment.start_at, params.timezone)}–${formatClockInZone(commitment.end_at, params.timezone)})`
        : `Bentrok dengan komitmen "${commitment.title}"`
    );
  }
  const activeRevision = getActivePlanRevision(params.db, params.accountId);
  for (const session of activeRevision ? toPlanRevision(activeRevision).sessions : []) {
    if (Date.parse(session.start_at) < endMs && Date.parse(session.end_at) > startMs) {
      conflicts.push(
        params.detailed
          ? `Bentrok dengan jadwal "${session.title}" (${formatClockInZone(session.start_at, params.timezone)}–${formatClockInZone(session.end_at, params.timezone)})`
          : `Bentrok dengan jadwal "${session.title}"`
      );
    }
  }
  return conflicts;
}

function requireApprovedConflicts(
  payload: Record<string, unknown>,
  conflicts: readonly string[],
  allowApprovedConflicts: boolean
): void {
  if (conflicts.length === 0) return;
  const approved = Array.isArray(payload.conflicts)
    ? payload.conflicts.filter((value): value is string => typeof value === "string")
    : [];
  if (!allowApprovedConflicts || conflicts.some((conflict) => !approved.includes(conflict))) {
    throw approvalRequired(
      "Jadwal bertabrakan dengan data terbaru. Tinjau ulang usulan sebelum menyetujui.",
      { conflicts }
    );
  }
}

function snapshotPreparationSteps(
  db: Database,
  accountId: string,
  stepIds: readonly string[]
): UndoPreparationStepState[] {
  const states: UndoPreparationStepState[] = [];
  for (const stepId of new Set(stepIds)) {
    const row = getPreparationStep(db, accountId, stepId);
    if (!row) continue;
    states.push({
      step_id: row.id,
      status: row.status as PreparationStepStatus,
      needs_confirmation: row.needs_confirmation === 1
    });
  }
  return states;
}

function snapshotActiveReminders(db: Database, accountId: string): UndoReminderState[] {
  const rows = db
    .query(
      `SELECT id, status, retry_count FROM reminders
       WHERE account_id = ? AND status IN ('scheduled', 'snoozed')`
    )
    .all(accountId) as Array<{ id: string; status: string; retry_count: number }>;
  return rows.map((row) => ({
    id: row.id,
    status: row.status as ReminderStatus,
    retry_count: row.retry_count
  }));
}

function assertResourceVersion(
  resource: { id: string; version: number; updated_at: string },
  snapshot: { resource_version: number; resource_updated_at: string },
  label: string
): void {
  if (
    resource.version !== snapshot.resource_version ||
    resource.updated_at !== snapshot.resource_updated_at
  ) {
    throw contextVersionConflict(
      `${label} sudah berubah setelah perubahan ini diterapkan. Muat ulang data sebelum membatalkan.`,
      {
        resource_id: resource.id,
        expected_version: snapshot.resource_version,
        current_version: resource.version
      }
    );
  }
}

function assertCreatedRevisionIsActive(
  db: Database,
  accountId: string,
  createdRevisionId: string
): void {
  const activeRevision = getActivePlanRevision(db, accountId);
  if (activeRevision?.id !== createdRevisionId) {
    throw contextVersionConflict(
      "Revisi jadwal sudah berubah setelah perubahan ini diterapkan. Muat ulang jadwal sebelum membatalkan.",
      {
        expected_revision_id: createdRevisionId,
        current_revision_id: activeRevision?.id ?? null
      }
    );
  }
}

function taskPlanningFieldsChanged(
  row: TaskRow,
  input: { deadline?: string | null; estimate_minutes?: number | null; priority?: Priority }
): boolean {
  return (
    (input.deadline !== undefined && input.deadline !== row.deadline) ||
    (input.estimate_minutes !== undefined && input.estimate_minutes !== row.estimate_minutes) ||
    (input.priority !== undefined && input.priority !== row.priority)
  );
}

function commitmentRangeWithOverrides(
  window: { start_at: string; end_at: string },
  overrides?: readonly SessionOverride[]
): { start_at: string; end_at: string } {
  if (!overrides || overrides.length === 0) return window;
  let startMs = Date.parse(window.start_at);
  let endMs = Date.parse(window.end_at);
  for (const override of overrides) {
    const ms = Date.parse(override.start_at);
    if (!Number.isFinite(ms)) continue;
    if (ms < startMs) startMs = ms;
    const paddedEndMs = ms + 24 * 60 * 60 * 1000;
    if (paddedEndMs > endMs) endMs = paddedEndMs;
  }
  return {
    start_at: new Date(startMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
    end_at: new Date(endMs).toISOString().replace(/\.\d{3}Z$/, "Z")
  };
}

function sortSessions(sessions: PlanSession[]): PlanSession[] {
  return [...sessions].sort(
    (left, right) =>
      Date.parse(left.start_at) - Date.parse(right.start_at) ||
      Date.parse(left.end_at) - Date.parse(right.end_at) ||
      left.task_id.localeCompare(right.task_id) ||
      (left.preparation_step_id ?? "").localeCompare(right.preparation_step_id ?? "") ||
      left.chunk_index - right.chunk_index
  );
}

function deriveRemindersForRevision(
  db: Database,
  accountId: string,
  revision: ReturnType<typeof toPlanRevision>,
  now: string
): void {
  const availabilityRow = getAvailability(db, accountId);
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

function setTaskStatus(db: Database, row: TaskRow, status: TaskStatus, now: string): void {
  updateTask(db, {
    id: row.id,
    account_id: row.account_id,
    origin_draft_id: row.origin_draft_id,
    area_id: row.area_id,
    tags: parseStringArray(row.tags),
    commitment_id: row.commitment_id,
    title: row.title,
    deadline: row.deadline,
    estimate_minutes: row.estimate_minutes,
    progress: row.progress,
    priority: row.priority as Priority,
    energy_requirement: row.energy_requirement as Energy,
    notes: row.notes,
    source: row.source as "manual" | "capture" | "import",
    status,
    version: row.version + 1,
    created_at: row.created_at,
    updated_at: now
  });
}

/**
 * Applies a staged assistant proposal atomically (caller wraps in a transaction).
 * Returns the applied resource id and an undo snapshot when the action is reversible.
 */
export function applyProposalActionInTx(params: {
  db: Database;
  accountId: string;
  proposalRow: ProposalRow;
  payload: Record<string, unknown>;
  now: string;
  expectedContextVersion?: number;
  allowApprovedConflicts?: boolean;
}): { appliedResourceId: string; undoSnapshot: AssistantUndoSnapshot | null } {
  const { db, accountId, proposalRow, payload, now } = params;
  let appliedResourceId = "";
  let undoSnapshot: AssistantUndoSnapshot | null = null;
  let planningRelevant = true;

  if (proposalRow.action_type === "create_task_draft") {
    planningRelevant = false;
  } else if (proposalRow.action_type === "update_task") {
    const existingTask = getTask(db, accountId, String(payload.task_id ?? ""));
    if (!existingTask) throw notFound("Task tidak ditemukan.");
    const { task_id: _taskId, ...rest } = payload;
    planningRelevant = taskPlanningFieldsChanged(existingTask, updateTaskSchema.parse(rest));
  }

  const currentContextVersion = getPlanningContextVersion(db, accountId);
  const expectedContextVersion = params.expectedContextVersion ?? proposalRow.expected_context_version;
  if (planningRelevant && currentContextVersion !== expectedContextVersion) {
    throw contextVersionConflict(
      "Konteks perencanaan telah berubah sejak usulan dibuat. Minta asisten menyiapkan usulan terbaru.",
      {
        expected_context_version: expectedContextVersion,
        current_context_version: currentContextVersion
      }
    );
  }

  switch (proposalRow.action_type) {
    case "update_availability": {
      const parsed = saveAvailabilitySchema.parse(payload);
      if (!isValidIanaZone(parsed.timezone)) {
        throw validationFailed("Timezone IANA tidak valid.", { field: "timezone" });
      }
      const existing = getAvailability(db, accountId);
      let previous: Extract<AssistantUndoSnapshot, { kind: "update_availability" }>["previous"] = null;
      if (existing) {
        const avail = toAvailability(existing);
        previous = {
          timezone: avail.timezone,
          sleep_start: avail.sleep_start,
          sleep_end: avail.sleep_end,
          quiet_hours_start: avail.quiet_hours_start,
          quiet_hours_end: avail.quiet_hours_end,
          weekly_windows: avail.weekly_windows
        };
      }
      const saved = existing
        ? updateAvailabilityRow(db, {
            id: existing.id,
            account_id: existing.account_id,
            timezone: parsed.timezone,
            sleep_start: parsed.sleep_start,
            sleep_end: parsed.sleep_end,
            quiet_hours_start: parsed.quiet_hours_start,
            quiet_hours_end: parsed.quiet_hours_end,
            weekly_windows: parsed.weekly_windows,
            version: existing.version + 1,
            created_at: existing.created_at,
            updated_at: now
          })
        : insertAvailability(db, {
            id: createId("avl"),
            account_id: accountId,
            timezone: parsed.timezone,
            sleep_start: parsed.sleep_start,
            sleep_end: parsed.sleep_end,
            quiet_hours_start: parsed.quiet_hours_start,
            quiet_hours_end: parsed.quiet_hours_end,
            weekly_windows: parsed.weekly_windows,
            version: 1,
            created_at: now,
            updated_at: now
          });
      bumpPlanningContextVersion(db, accountId, now);
      appliedResourceId = saved.id;
      undoSnapshot = { kind: "update_availability", previous };
      break;
    }
    case "create_commitment": {
      const parsed = createCommitmentSchema.parse(payload);
      requireApprovedConflicts(
        payload,
        scheduleConflicts({
          db,
          accountId,
          startAt: parsed.start_at,
          endAt: parsed.end_at,
          timezone: "UTC",
          includeSleep: true
        }),
        params.allowApprovedConflicts === true
      );
      const row = insertCommitment(db, {
        id: createId("cmt"),
        accountId,
        title: parsed.title,
        startAt: parsed.start_at,
        endAt: parsed.end_at,
        source: parsed.source ?? "manual",
        createdAt: now
      });
      bumpPlanningContextVersion(db, accountId, now);
      appliedResourceId = row.id;
      undoSnapshot = { kind: "create_commitment", commitment_id: row.id };
      break;
    }
    case "update_commitment": {
      const row = getCommitment(db, accountId, String(payload.commitment_id ?? ""));
      if (!row) throw notFound("Commitment tidak ditemukan.");
      if (row.status === "cancelled") {
        throw constraintViolation("Commitment yang sudah dibatalkan tidak bisa diubah.", {
          status: row.status
        });
      }
      const startAt = typeof payload.start_at === "string" ? payload.start_at : row.start_at;
      const endAt = typeof payload.end_at === "string" ? payload.end_at : row.end_at;
      if (!isEndAfterStart(startAt, endAt)) {
        throw validationFailed("end_at harus setelah start_at.", { field: "end_at" });
      }
      requireApprovedConflicts(
        payload,
        scheduleConflicts({
          db,
          accountId,
          startAt,
          endAt,
          timezone: "UTC",
          includeSleep: true,
          excludeCommitmentId: row.id
        }),
        params.allowApprovedConflicts === true
      );
      const updated = updateCommitmentRow(db, {
        id: row.id,
        accountId: row.account_id,
        title: typeof payload.title === "string" ? payload.title : row.title,
        startAt,
        endAt,
        status: "active",
        version: row.version + 1,
        updatedAt: now
      });
      bumpPlanningContextVersion(db, accountId, now);
      appliedResourceId = updated.id;
      break;
    }
    case "cancel_commitment": {
      const row = getCommitment(db, accountId, String(payload.commitment_id ?? ""));
      if (!row) throw notFound("Commitment tidak ditemukan.");
      if (row.status === "cancelled") {
        throw constraintViolation("Commitment sudah dibatalkan.", { status: row.status });
      }
      const updated = updateCommitmentRow(db, {
        id: row.id,
        accountId: row.account_id,
        title: row.title,
        startAt: row.start_at,
        endAt: row.end_at,
        status: "cancelled",
        version: row.version + 1,
        updatedAt: now
      });
      bumpPlanningContextVersion(db, accountId, now);
      appliedResourceId = updated.id;
      break;
    }
    case "create_task_draft": {
      const parsed = createTaskDraftSchema.parse(payload);
      const readiness = deriveDraftReadiness({
        estimate_minutes: parsed.estimate_minutes ?? null
      });
      const row = insertTaskDraft(db, {
        id: createId("tdr"),
        account_id: accountId,
        title: parsed.title,
        area_id: getOrCreateDefaultAreaId(db, accountId),
        tags: parsed.tags ?? [],
        deadline: parsed.deadline ?? null,
        estimate_minutes: parsed.estimate_minutes ?? null,
        progress: parsed.progress ?? 0,
        priority: (parsed.priority ?? "medium") as Priority,
        energy_requirement: (parsed.energy_requirement ?? "medium") as Energy,
        commitment_id: parsed.commitment_id ?? null,
        notes: parsed.notes ?? "",
        missing_fields: readiness.missing_fields,
        assumed_fields: readiness.assumed_fields,
        source: parsed.source ?? "capture",
        status: readiness.status,
        staged_task_id: null,
        version: 1,
        created_at: now,
        updated_at: now
      });
      appliedResourceId = row.id;
      undoSnapshot = {
        kind: "create_task_draft",
        draft_id: row.id,
        resource_version: row.version,
        resource_updated_at: row.updated_at
      };
      break;
    }
    case "update_task": {
      const row = getTask(db, accountId, String(payload.task_id ?? ""));
      if (!row) throw notFound("Task tidak ditemukan.");
      if (row.status === "archived" || row.status === "completed") {
        throw constraintViolation("Kegiatan ini sudah tidak bisa diubah pada statusnya sekarang.", {
          status: row.status
        });
      }
      const previous = {
        title: row.title,
        deadline: row.deadline,
        estimate_minutes: row.estimate_minutes,
        priority: row.priority as Priority,
        tags: parseStringArray(row.tags),
        notes: row.notes
      };
      const { task_id: _taskId, ...rest } = payload;
      const parsed = updateTaskSchema.parse(rest);
      const updated = updateTask(db, {
        id: row.id,
        account_id: row.account_id,
        origin_draft_id: row.origin_draft_id,
        area_id: row.area_id || getOrCreateDefaultAreaId(db, accountId),
        tags: parsed.tags === undefined ? parseStringArray(row.tags) : parsed.tags,
        commitment_id: row.commitment_id,
        title: parsed.title ?? row.title,
        deadline: parsed.deadline === undefined ? row.deadline : parsed.deadline,
        estimate_minutes:
          parsed.estimate_minutes === undefined ? row.estimate_minutes : parsed.estimate_minutes,
        progress: row.progress,
        priority: (parsed.priority ?? row.priority) as Priority,
        energy_requirement: row.energy_requirement as Energy,
        notes: parsed.notes ?? row.notes,
        source: row.source as "manual" | "capture" | "import",
        status: row.status as TaskStatus,
        version: row.version + 1,
        created_at: row.created_at,
        updated_at: now
      });
      if (planningRelevant) bumpPlanningContextVersion(db, accountId, now);
      appliedResourceId = updated.id;
      undoSnapshot = {
        kind: "update_task",
        task_id: updated.id,
        previous,
        planning_relevant: planningRelevant,
        resource_version: updated.version,
        resource_updated_at: updated.updated_at
      };
      break;
    }
    case "archive_task": {
      const row = getTask(db, accountId, String(payload.task_id ?? ""));
      if (!row) throw notFound("Task tidak ditemukan.");
      if (row.status === "archived") {
        throw constraintViolation("Task sudah diarsipkan.", { status: row.status });
      }
      setTaskStatus(db, row, "archived", now);
      cancelActiveRemindersForTask(db, accountId, row.id, now);
      bumpPlanningContextVersion(db, accountId, now);
      appliedResourceId = row.id;
      break;
    }
    case "reschedule_plan": {
      const parsed = applyReschedulePayloadSchema.parse(payload);
      const targetTasks: PlannerTaskInput[] = [];
      const newlyScheduledTaskIds: string[] = [];
      for (const taskId of Array.from(new Set(parsed.task_ids))) {
        const taskRow = getTask(db, accountId, taskId);
        if (!taskRow) throw notFound(`Kegiatan '${taskId}' tidak ditemukan.`);
        if (taskRow.status === "archived" || taskRow.status === "completed") {
          throw constraintViolation(
            "Kegiatan ini sudah tidak bisa dijadwalkan ulang pada statusnya sekarang.",
            { task_id: taskRow.id, status: taskRow.status }
          );
        }
        if (taskRow.status === "draft") newlyScheduledTaskIds.push(taskRow.id);
        targetTasks.push({
          id: taskRow.id,
          title: taskRow.title,
          deadline: taskRow.deadline,
          estimate_minutes: taskRow.estimate_minutes,
          progress: taskRow.progress,
          priority: taskRow.priority as Priority,
          energy_requirement: taskRow.energy_requirement as Energy
        });
      }

      const policy = parsed.policy ?? DEFAULT_PLANNER_POLICY;
      const availabilityRow = getAvailability(db, accountId);
      const availability = availabilityRow ? toAvailability(availabilityRow) : null;
      const commitmentRange = commitmentRangeWithOverrides(parsed.window, parsed.session_overrides);
      const commitments = listActiveCommitmentsInRange(
        db,
        accountId,
        commitmentRange.start_at,
        commitmentRange.end_at
      );
      const prevRevRow = getActivePlanRevision(db, accountId);
      const prevRev = prevRevRow ? toPlanRevision(prevRevRow) : null;
      const prevSessions = prevRev?.sessions ?? [];
      const targetTaskIdSet = new Set(targetTasks.map((t) => t.id));
      const preservedTaskPriorityMap: Record<string, Priority> = {};
      const preservedTaskIds = (prevRev?.task_ids ?? []).filter((taskId) => {
        if (targetTaskIdSet.has(taskId)) return false;
        const task = getTask(db, accountId, taskId);
        if (task !== null && task.status !== "archived" && task.status !== "completed") {
          preservedTaskPriorityMap[task.id] = task.priority as Priority;
          return true;
        }
        return false;
      });
      const preservedTaskIdSet = new Set(preservedTaskIds);
      const preservedSteps = (prevRev?.preparation_steps ?? []).filter((step) =>
        preservedTaskIdSet.has(step.task_id)
      );
      const targetSteps = parsed.preparation_steps as PlanDraftInputStep[];
      const partial =
        parsed.session_ids && parsed.session_ids.length > 0
          ? buildPartialRescheduleInput({
              previousSessions: prevSessions,
              targetTasks,
              movedSessionIds: parsed.session_ids
            })
          : null;
      if (partial && !partial.ok) {
        throw constraintViolation(partial.error, { field: "session_ids" });
      }
      if (partial && partial.tasks.length === 0) {
        throw constraintViolation(
          "Sesi yang dipilih tidak menyisakan pekerjaan untuk dijadwalkan ulang.",
          { field: "session_ids" }
        );
      }
      const preservedSessions = [
        ...prevSessions.filter((session) => preservedTaskIdSet.has(session.task_id)),
        ...(partial?.preservedSessions ?? [])
      ];
      const plannerTasks = partial ? partial.tasks : targetTasks;
      const plannerSteps = partial ? partial.preparationSteps : targetSteps;
      const currentEnergy: Energy = parsed.current_energy ?? "medium";

      const recomputed = computeDeterministicPlan({
        tasks: plannerTasks,
        preparation_steps: plannerSteps,
        window: parsed.window,
        current_energy: currentEnergy,
        distribution: (parsed.distribution ?? "auto") as PlanDistributionMode,
        pinned_sessions: parsed.session_overrides,
        commitments,
        availability,
        expected_context_version: currentContextVersion,
        policy,
        now,
        draft_ttl_minutes: PLAN_DRAFT_TTL_MINUTES,
        previous_sessions: prevSessions,
        preserved_sessions: preservedSessions,
        preserved_session_priorities: preservedTaskPriorityMap
      });

      const blocking = recomputed.conflicts.filter((c) => c.severity === "blocking");
      if (blocking.length > 0 || recomputed.sessions.length === 0) {
        throw constraintViolation(
          "Usulan jadwal ulang kini memiliki konflik baru. Minta asisten menyusun ulang usulan.",
          { conflicts: blocking.map((c) => c.code) }
        );
      }

      const mappingBySyntheticId = new Map(
        (partial?.sessionMappings ?? []).map((mapping) => [mapping.syntheticStepId, mapping])
      );
      const recomputedSessions = recomputed.sessions.map((session) => {
        const mapping = session.preparation_step_id
          ? mappingBySyntheticId.get(session.preparation_step_id)
          : null;
        if (!mapping) return session;
        return {
          ...session,
          preparation_step_id: mapping.preparationStepId,
          title: mapping.title,
          chunk_index: mapping.chunkIndex,
          chunk_count: mapping.chunkCount
        };
      });
      const finalTaskIds = [...targetTasks.map((t) => t.id), ...preservedTaskIds];
      const finalSteps = [...targetSteps, ...preservedSteps];
      const finalSessions = sortSessions([...recomputedSessions, ...preservedSessions]);
      const finalWindow = preservedSessions.reduce(
        (window, session) => ({
          start_at:
            Date.parse(session.start_at) < Date.parse(window.start_at)
              ? session.start_at
              : window.start_at,
          end_at:
            Date.parse(session.end_at) > Date.parse(window.end_at) ? session.end_at : window.end_at,
          timezone: window.timezone
        }),
        { ...recomputed.window }
      );

      const draftId = createId("pln");
      const approvalId = createId("apr");
      const revisionId = createId("rev");
      const baseReasons = parsed.reason
        ? [`Replan asisten: ${parsed.reason}`, ...recomputed.reasons]
        : recomputed.reasons;
      const finalReasons =
        preservedSessions.length > 0
          ? [
              ...baseReasons,
              "Jadwal task lain dari revisi aktif dipertahankan agar rencana lama tidak hilang."
            ]
          : baseReasons;
      const finalDiff = {
        before: recomputed.diff.before,
        after: [
          ...recomputed.diff.after,
          ...preservedSessions.map((session) => ({
            task_id: session.task_id,
            preparation_step_id: session.preparation_step_id,
            title: session.title,
            start_at: session.start_at,
            end_at: session.end_at
          }))
        ].sort(
          (left, right) =>
            Date.parse(left.start_at) - Date.parse(right.start_at) ||
            Date.parse(left.end_at) - Date.parse(right.end_at) ||
            left.task_id.localeCompare(right.task_id) ||
            (left.preparation_step_id ?? "").localeCompare(right.preparation_step_id ?? "") ||
            (left.title < right.title ? -1 : left.title > right.title ? 1 : 0)
        )
      };
      const finalPlanHash = computePlanHash({
        task_ids: finalTaskIds,
        preparation_steps: finalSteps,
        sessions: finalSessions,
        window: finalWindow,
        current_energy: currentEnergy,
        policy,
        expected_context_version: currentContextVersion
      });
      // Bump before writing the applied rows so the revision and its approval reference
      // the context version that is current once this transaction commits.
      const nextContextVersion = bumpPlanningContextVersion(db, accountId, now);

      insertPlanDraft(db, {
        id: draftId,
        account_id: accountId,
        status: "applied",
        planning_source: "deterministic",
        distribution: parsed.distribution ?? "auto",
        session_overrides_json: JSON.stringify(parsed.session_overrides ?? []),
        version: 1,
        plan_hash: finalPlanHash,
        expected_context_version: currentContextVersion,
        window_start_at: finalWindow.start_at,
        window_end_at: finalWindow.end_at,
        window_timezone: finalWindow.timezone,
        current_energy: currentEnergy,
        policy_json: JSON.stringify(policy),
        task_ids_json: JSON.stringify(finalTaskIds),
        preparation_steps_json: JSON.stringify(finalSteps),
        sessions_json: JSON.stringify(finalSessions),
        reasons_json: JSON.stringify(finalReasons),
        assumptions_json: JSON.stringify(recomputed.assumptions),
        conflicts_json: JSON.stringify(recomputed.conflicts),
        alternatives_json: JSON.stringify(recomputed.alternatives),
        diff_json: JSON.stringify(finalDiff),
        expires_at: recomputed.expires_at,
        created_at: now,
        updated_at: now
      });

      insertApproval(db, {
        id: approvalId,
        account_id: accountId,
        draft_id: draftId,
        plan_hash: finalPlanHash,
        expected_context_version: nextContextVersion,
        scope: "assistant_reschedule",
        status: "consumed",
        token_hash: sha256Hex(proposalRow.proposal_hash),
        expires_at: recomputed.expires_at,
        decided_at: now,
        consumed_at: now,
        created_at: now
      });

      supersedeActivePlanRevision(db, accountId, now);
      const insertedRev = insertPlanRevision(db, {
        id: revisionId,
        account_id: accountId,
        revision_number: nextPlanRevisionNumber(db, accountId),
        source_draft_id: draftId,
        approval_id: approvalId,
        plan_hash: finalPlanHash,
        context_version: nextContextVersion,
        status: "active",
        planning_source: "deterministic",
        window_start_at: finalWindow.start_at,
        window_end_at: finalWindow.end_at,
        window_timezone: finalWindow.timezone,
        task_ids_json: JSON.stringify(finalTaskIds),
        preparation_steps_json: JSON.stringify(finalSteps),
        sessions_json: JSON.stringify(finalSessions),
        reasons_json: JSON.stringify(finalReasons),
        assumptions_json: JSON.stringify(recomputed.assumptions),
        created_at: now,
        superseded_at: null
      });

      const scheduledStepIds = Array.from(
        new Set(
          finalSessions
            .map((s) => s.preparation_step_id)
            .filter((id): id is string => id !== null)
        )
      );
      const preparationSteps = snapshotPreparationSteps(db, accountId, scheduledStepIds);
      const reminders = snapshotActiveReminders(db, accountId);
      markTasksScheduled(db, accountId, Array.from(new Set(finalSessions.map((s) => s.task_id))), now);
      markPreparationStepsScheduled(db, accountId, scheduledStepIds, now);
      cancelActiveRemindersForAccount(db, accountId, now);
      deriveRemindersForRevision(db, accountId, toPlanRevision(insertedRev), now);

      appliedResourceId = revisionId;
      undoSnapshot = {
        kind: "reschedule_plan",
        created_revision_id: revisionId,
        previous_revision_id: prevRev?.id ?? null,
        newly_scheduled_task_ids: newlyScheduledTaskIds,
        preparation_steps: preparationSteps,
        reminders
      };
      break;
    }
    case "schedule_direct_block": {
      const parsed = directSchedulePayloadSchema.parse(payload);
      if (!isValidIanaZone(parsed.timezone)) {
        throw validationFailed("Timezone IANA tidak valid.", { field: "timezone" });
      }
      if (!isEndAfterStart(parsed.start_at, parsed.end_at)) {
        throw validationFailed("end_at harus setelah start_at.", { field: "end_at" });
      }
      const durationMinutes = Math.round(
        (Date.parse(parsed.end_at) - Date.parse(parsed.start_at)) / 60_000
      );
      if (durationMinutes < 5 || durationMinutes > 720) {
        throw validationFailed("Durasi jadwal langsung harus antara 5 hingga 720 menit.", {
          field: "end_at"
        });
      }

      requireApprovedConflicts(
        payload,
        scheduleConflicts({
          db,
          accountId,
          startAt: parsed.start_at,
          endAt: parsed.end_at,
          timezone: parsed.timezone,
          includeSleep: true,
          detailed: true
        }),
        params.allowApprovedConflicts === true
      );
      const areaId = getOrCreateDefaultAreaId(db, accountId);
      const draftId = createId("tdr");
      const taskId = createId("tsk");
      const priority: Priority = parsed.priority ?? "medium";
      const tags = parsed.tags ?? [];
      const notes = parsed.notes ?? "";

      insertTaskDraft(db, {
        id: draftId,
        account_id: accountId,
        title: parsed.title,
        area_id: areaId,
        tags,
        deadline: null,
        estimate_minutes: durationMinutes,
        progress: 0,
        priority,
        energy_requirement: "medium",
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
        origin_draft_id: draftId,
        area_id: areaId,
        tags,
        commitment_id: null,
        title: parsed.title,
        deadline: null,
        estimate_minutes: durationMinutes,
        progress: 0,
        priority,
        energy_requirement: "medium",
        notes,
        source: "capture",
        status: "scheduled",
        version: 1,
        created_at: now,
        updated_at: now
      });

      const prevRevRow = getActivePlanRevision(db, accountId);
      const prevRev = prevRevRow ? toPlanRevision(prevRevRow) : null;
      const preservedTaskIds = (prevRev?.task_ids ?? []).filter((existingId) => {
        const t = getTask(db, accountId, existingId);
        return t !== null && t.status !== "archived" && t.status !== "completed";
      });
      const preservedTaskIdSet = new Set(preservedTaskIds);
      const preservedSteps = (prevRev?.preparation_steps ?? []).filter((step) =>
        preservedTaskIdSet.has(step.task_id)
      );
      const preservedSessions = (prevRev?.sessions ?? []).filter((session) =>
        preservedTaskIdSet.has(session.task_id)
      );

      const newSession: PlanSession = {
        id: createId("ses"),
        task_id: taskId,
        preparation_step_id: null,
        title: parsed.title,
        start_at: parsed.start_at,
        end_at: parsed.end_at,
        duration_minutes: durationMinutes,
        chunk_index: 1,
        chunk_count: 1,
        energy_requirement: "medium",
        reason:
          priority === "low"
            ? "Jadwal santai/fleksibel (boleh ditumpuk bila muncul tenggat penting)."
            : "Dijadwalkan langsung pada waktu pilihan pengguna."
      };

      const finalTaskIds = [...preservedTaskIds, taskId];
      const finalSteps = preservedSteps;
      const finalSessions = sortSessions([...preservedSessions, newSession]);
      const finalWindow = finalSessions.reduce(
        (window, session) => ({
          start_at:
            Date.parse(session.start_at) < Date.parse(window.start_at)
              ? session.start_at
              : window.start_at,
          end_at:
            Date.parse(session.end_at) > Date.parse(window.end_at) ? session.end_at : window.end_at,
          timezone: window.timezone
        }),
        {
          start_at: prevRev?.window.start_at ?? parsed.start_at,
          end_at: prevRev?.window.end_at ?? parsed.end_at,
          timezone: prevRev?.window.timezone ?? parsed.timezone
        }
      );

      const nextContextVersion = bumpPlanningContextVersion(db, accountId, now);
      const policy = DEFAULT_PLANNER_POLICY;
      const finalPlanHash = computePlanHash({
        task_ids: finalTaskIds,
        preparation_steps: finalSteps,
        sessions: finalSessions,
        window: finalWindow,
        current_energy: "medium",
        policy,
        expected_context_version: nextContextVersion
      });
      const planDraftId = createId("pln");
      const approvalId = createId("apr");
      const revisionId = createId("rev");
      const expiresAt = new Date(Date.parse(now) + PLAN_DRAFT_TTL_MINUTES * 60_000)
        .toISOString()
        .replace(/\.\d{3}Z$/, "Z");
      const reasons = [
        priority === "low"
          ? `"${parsed.title}" dipasang langsung sebagai jadwal santai yang fleksibel.`
          : `"${parsed.title}" dipasang langsung sesuai waktu pilihanmu.`
      ];
      if (preservedSessions.length > 0) {
        reasons.push("Jadwal kegiatan aktif lainnya tetap dipertahankan.");
      }

      insertPlanDraft(db, {
        id: planDraftId,
        account_id: accountId,
        status: "applied",
        planning_source: "deterministic",
        distribution: "auto",
        session_overrides_json: JSON.stringify([]),
        version: 1,
        plan_hash: finalPlanHash,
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
          before: (prevRev?.sessions ?? []).map((session) => ({
            task_id: session.task_id,
            preparation_step_id: session.preparation_step_id,
            title: session.title,
            start_at: session.start_at,
            end_at: session.end_at
          })),
          after: finalSessions.map((session) => ({
            task_id: session.task_id,
            preparation_step_id: session.preparation_step_id,
            title: session.title,
            start_at: session.start_at,
            end_at: session.end_at
          }))
        }),
        expires_at: expiresAt,
        created_at: now,
        updated_at: now
      });

      insertApproval(db, {
        id: approvalId,
        account_id: accountId,
        draft_id: planDraftId,
        plan_hash: finalPlanHash,
        expected_context_version: nextContextVersion,
        scope: "assistant_direct_schedule",
        status: "consumed",
        token_hash: sha256Hex(proposalRow.proposal_hash),
        expires_at: expiresAt,
        decided_at: now,
        consumed_at: now,
        created_at: now
      });

      supersedeActivePlanRevision(db, accountId, now);
      const insertedRev = insertPlanRevision(db, {
        id: revisionId,
        account_id: accountId,
        revision_number: nextPlanRevisionNumber(db, accountId),
        source_draft_id: planDraftId,
        approval_id: approvalId,
        plan_hash: finalPlanHash,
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
        superseded_at: null
      });

      const reminders = snapshotActiveReminders(db, accountId);
      cancelActiveRemindersForAccount(db, accountId, now);
      deriveRemindersForRevision(db, accountId, toPlanRevision(insertedRev), now);

      appliedResourceId = revisionId;
      undoSnapshot = {
        kind: "schedule_direct_block",
        created_task_id: taskId,
        created_draft_id: draftId,
        created_revision_id: revisionId,
        previous_revision_id: prevRev?.id ?? null,
        preparation_steps: [],
        reminders
      };
      break;
    }
  }

  return { appliedResourceId, undoSnapshot };
}

function restorePreviousRevision(
  db: Database,
  accountId: string,
  previousRevisionId: string | null,
  preparationSteps: readonly UndoPreparationStepState[],
  reminders: readonly UndoReminderState[],
  now: string
): void {
  supersedeActivePlanRevision(db, accountId, now);
  cancelActiveRemindersForAccount(db, accountId, now);
  if (previousRevisionId) {
    const restored = reactivatePlanRevision(db, accountId, previousRevisionId);
    if (!restored) {
      throw contextVersionConflict("Revisi jadwal sebelumnya tidak tersedia lagi.", {
        previous_revision_id: previousRevisionId
      });
    }
  }
  for (const step of preparationSteps) {
    const row = getPreparationStep(db, accountId, step.step_id);
    if (!row) continue;
    updatePreparationStepRow(db, {
      ...row,
      status: step.status,
      needs_confirmation: step.needs_confirmation ? 1 : 0,
      version: row.version + 1,
      updated_at: now
    });
  }
  for (const reminder of reminders) {
    const row = getReminder(db, accountId, reminder.id);
    if (!row) continue;
    updateReminderRow(db, {
      ...row,
      status: reminder.status,
      retry_count: reminder.retry_count,
      version: row.version + 1,
      updated_at: now
    });
  }
}

function cancelRemindersForRevision(
  db: Database,
  accountId: string,
  revisionId: string,
  now: string
): void {
  db.prepare(
    `UPDATE reminders
     SET status = 'cancelled', version = version + 1, updated_at = ?
     WHERE account_id = ? AND revision_id = ? AND status != 'cancelled'`
  ).run(now, accountId, revisionId);
}

/** Reverts an auto-applied/approved assistant proposal using its stored undo snapshot. */
export function undoProposalActionInTx(params: {
  db: Database;
  accountId: string;
  snapshot: AssistantUndoSnapshot;
  now: string;
}): void {
  const { db, accountId, snapshot, now } = params;
  switch (snapshot.kind) {
    case "update_availability": {
      const existing = getAvailability(db, accountId);
      if (existing && snapshot.previous) {
        updateAvailabilityRow(db, {
          id: existing.id,
          account_id: existing.account_id,
          ...snapshot.previous,
          version: existing.version + 1,
          created_at: existing.created_at,
          updated_at: now
        });
      } else if (existing) {
        deleteAvailability(db, accountId);
      }
      bumpPlanningContextVersion(db, accountId, now);
      break;
    }
    case "create_commitment": {
      const row = getCommitment(db, accountId, snapshot.commitment_id);
      if (row && row.status !== "cancelled") {
        updateCommitmentRow(db, {
          id: row.id,
          accountId: row.account_id,
          title: row.title,
          startAt: row.start_at,
          endAt: row.end_at,
          status: "cancelled",
          version: row.version + 1,
          updatedAt: now
        });
        bumpPlanningContextVersion(db, accountId, now);
      }
      break;
    }
    case "create_task_draft": {
      const draftRow = getTaskDraft(db, accountId, snapshot.draft_id);
      if (!draftRow) {
        throw contextVersionConflict("Draf sudah berubah atau dihapus sebelum Undo.", {
          draft_id: snapshot.draft_id
        });
      }
      assertResourceVersion(draftRow, snapshot, "Draf");
      if (draftRow.staged_task_id) {
        throw constraintViolation(
          "Draf ini sudah dijadikan kegiatan, jadi tidak bisa dibatalkan lewat Undo.",
          { draft_id: draftRow.id }
        );
      }
      discardTaskDraft(db, accountId, snapshot.draft_id, now);
      break;
    }
    case "update_task": {
      const row = getTask(db, accountId, snapshot.task_id);
      if (!row) {
        throw contextVersionConflict("Kegiatan sudah berubah atau dihapus sebelum Undo.", {
          task_id: snapshot.task_id
        });
      }
      assertResourceVersion(row, snapshot, "Kegiatan");
      if (row.status !== "archived" && row.status !== "completed") {
        updateTask(db, {
          id: row.id,
          account_id: row.account_id,
          origin_draft_id: row.origin_draft_id,
          area_id: row.area_id,
          tags: snapshot.previous.tags,
          commitment_id: row.commitment_id,
          title: snapshot.previous.title,
          deadline: snapshot.previous.deadline,
          estimate_minutes: snapshot.previous.estimate_minutes,
          progress: row.progress,
          priority: snapshot.previous.priority,
          energy_requirement: row.energy_requirement as Energy,
          notes: snapshot.previous.notes,
          source: row.source as "manual" | "capture" | "import",
          status: row.status as TaskStatus,
          version: row.version + 1,
          created_at: row.created_at,
          updated_at: now
        });
        if (snapshot.planning_relevant) bumpPlanningContextVersion(db, accountId, now);
      }
      break;
    }
    case "reschedule_plan": {
      if (
        !Array.isArray(snapshot.newly_scheduled_task_ids) ||
        !Array.isArray(snapshot.preparation_steps) ||
        !Array.isArray(snapshot.reminders)
      ) {
        throw contextVersionConflict("Snapshot Undo jadwal belum lengkap. Muat ulang data terbaru.", {
          created_revision_id: snapshot.created_revision_id
        });
      }
      assertCreatedRevisionIsActive(db, accountId, snapshot.created_revision_id);
      for (const taskId of snapshot.newly_scheduled_task_ids) {
        const taskRow = getTask(db, accountId, taskId);
        if (taskRow && taskRow.status === "scheduled") setTaskStatus(db, taskRow, "draft", now);
      }
      cancelRemindersForRevision(db, accountId, snapshot.created_revision_id, now);
      restorePreviousRevision(
        db,
        accountId,
        snapshot.previous_revision_id,
        snapshot.preparation_steps,
        snapshot.reminders,
        now
      );
      bumpPlanningContextVersion(db, accountId, now);
      break;
    }
    case "schedule_direct_block": {
      if (!Array.isArray(snapshot.preparation_steps) || !Array.isArray(snapshot.reminders)) {
        throw contextVersionConflict("Snapshot Undo jadwal belum lengkap. Muat ulang data terbaru.", {
          created_revision_id: snapshot.created_revision_id
        });
      }
      assertCreatedRevisionIsActive(db, accountId, snapshot.created_revision_id);
      const taskRow = getTask(db, accountId, snapshot.created_task_id);
      if (taskRow && taskRow.status !== "archived") setTaskStatus(db, taskRow, "archived", now);
      discardTaskDraft(db, accountId, snapshot.created_draft_id, now);
      cancelRemindersForRevision(db, accountId, snapshot.created_revision_id, now);
      restorePreviousRevision(
        db,
        accountId,
        snapshot.previous_revision_id,
        snapshot.preparation_steps,
        snapshot.reminders,
        now
      );
      bumpPlanningContextVersion(db, accountId, now);
      break;
    }
  }
}
