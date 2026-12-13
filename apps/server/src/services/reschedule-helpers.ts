import type { Database } from "bun:sqlite";
import {
  computeDeterministicPlan,
  isEndAfterStart,
  isValidIanaZone,
  type AssistantProposalActionType,
  type AssistantProposalDiffItem,
  type AssistantScheduleChangeItem,
  type AssistantScheduleDiff,
  type PlanDistributionMode,
  type PlanDraftInputStep,
  type PlannerPolicy,
  type PlannerTaskInput,
  type PlanSession,
  type Priority,
  type SessionOverride
} from "@malamin/core";
import { DEFAULT_PLANNER_POLICY, PLAN_DRAFT_TTL_MINUTES } from "../config";
import { getTask } from "../repositories/drafts";
import {
  getActivePlanRevision,
  getPlanningContextVersion,
  toPlanRevision
} from "../repositories/planning";
import {
  getAvailability,
  listActiveCommitmentsInRange,
  toAvailability
} from "../repositories/routine";

const DAY_MS = 24 * 60 * 60 * 1000;

export type StagedAssistantProposal = {
  action_type: AssistantProposalActionType;
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  diff: AssistantProposalDiffItem[];
  expected_context_version: number;
  autoApplyEligible?: boolean;
};

function formatIsoBrief(iso: string | null, timezone: string): string {
  if (!iso) return "(tidak ada)";
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: isValidIanaZone(timezone) ? timezone : "UTC",
      dateStyle: "medium",
      timeStyle: "short",
      hour12: false
    }).format(new Date(iso));
  } catch {
    return iso;
  }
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

function formatScheduleLines(
  sessions: ReadonlyArray<{ title: string; start_at: string; end_at: string }>,
  timezone: string
): string {
  if (sessions.length === 0) return "(belum ada jadwal)";
  const maxShown = 5;
  const lines = sessions.slice(0, maxShown).map((s) => {
    const start = formatIsoBrief(s.start_at, timezone);
    let endClock = "";
    try {
      endClock = new Intl.DateTimeFormat("id-ID", {
        timeZone: isValidIanaZone(timezone) ? timezone : "UTC",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).format(new Date(s.end_at));
    } catch {
      endClock = s.end_at;
    }
    return `• ${s.title} (${start}–${endClock})`;
  });
  if (sessions.length > maxShown) {
    lines.push(`• ... dan ${sessions.length - maxShown} jadwal lainnya`);
  }
  return lines.join("\n");
}

function indexSessionsByItemOccurrence(
  sessions: readonly PlanSession[]
): Map<string, PlanSession> {
  const grouped = new Map<string, PlanSession[]>();
  for (const session of sessions) {
    const baseKey = `${session.task_id}:${session.preparation_step_id ?? "task"}`;
    const list = grouped.get(baseKey) ?? [];
    list.push(session);
    grouped.set(baseKey, list);
  }
  const indexed = new Map<string, PlanSession>();
  for (const [baseKey, list] of grouped.entries()) {
    list.sort(
      (a, b) =>
        a.chunk_index - b.chunk_index ||
        Date.parse(a.start_at) - Date.parse(b.start_at) ||
        a.id.localeCompare(b.id)
    );
    for (let i = 0; i < list.length; i += 1) {
      indexed.set(`${baseKey}:${i + 1}`, list[i]!);
    }
  }
  return indexed;
}

export function computeScheduleDiff(
  prevSessions: readonly PlanSession[],
  nextSessions: readonly PlanSession[],
  timezone: string
): AssistantScheduleDiff {
  const prevMap = indexSessionsByItemOccurrence(prevSessions);
  const nextMap = indexSessionsByItemOccurrence(nextSessions);
  const allKeys = Array.from(new Set([...prevMap.keys(), ...nextMap.keys()]));

  const changes: AssistantScheduleChangeItem[] = allKeys.map((key) => {
    const prev = prevMap.get(key) ?? null;
    const next = nextMap.get(key) ?? null;
    const ref = next ?? prev!;
    let change: AssistantScheduleChangeItem["change"];
    if (prev && next) {
      change =
        prev.start_at === next.start_at && prev.end_at === next.end_at ? "unchanged" : "moved";
    } else if (next) {
      change = "added";
    } else {
      change = "removed";
    }

    return {
      key,
      task_id: ref.task_id,
      preparation_step_id: ref.preparation_step_id,
      title: ref.title,
      change,
      before: prev ? { start_at: prev.start_at, end_at: prev.end_at } : null,
      after: next ? { start_at: next.start_at, end_at: next.end_at } : null
    };
  });

  changes.sort((a, b) => {
    const aMs = Date.parse(a.after?.start_at ?? a.before?.start_at ?? "");
    const bMs = Date.parse(b.after?.start_at ?? b.before?.start_at ?? "");
    if (Number.isFinite(aMs) && Number.isFinite(bMs) && aMs !== bMs) {
      return aMs - bMs;
    }
    return a.key.localeCompare(b.key);
  });

  return { timezone, changes };
}

function summarizeScheduleDiff(changes: readonly AssistantScheduleChangeItem[]): string {
  let moved = 0;
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  for (const item of changes) {
    if (item.change === "moved") moved += 1;
    else if (item.change === "added") added += 1;
    else if (item.change === "removed") removed += 1;
    else unchanged += 1;
  }
  const parts: string[] = [];
  if (moved > 0) parts.push(`${moved} jadwal digeser`);
  if (added > 0) parts.push(`${added} jadwal baru`);
  if (removed > 0) parts.push(`${removed} jadwal dihapus`);
  if (unchanged > 0) parts.push(`${unchanged} jadwal tidak berubah`);
  return parts.length > 0 ? parts.join(", ") : "Jadwal diperbarui";
}

export function buildPartialRescheduleInput(params: {
  previousSessions: readonly PlanSession[];
  targetTasks: readonly PlannerTaskInput[];
  movedSessionIds: readonly string[];
}):
  | {
      ok: true;
      tasks: PlannerTaskInput[];
      preparationSteps: PlanDraftInputStep[];
      preservedSessions: PlanSession[];
      sessionMappings: Array<{
        syntheticStepId: string;
        preparationStepId: string | null;
        title: string;
        chunkIndex: number;
        chunkCount: number;
      }>;
    }
  | { ok: false; error: string } {
  const targetTaskIdSet = new Set(params.targetTasks.map((task) => task.id));
  const movedIdSet = new Set(params.movedSessionIds);
  const movedSessions = params.previousSessions.filter((session) => movedIdSet.has(session.id));

  if (movedSessions.length !== movedIdSet.size) {
    const found = new Set(movedSessions.map((session) => session.id));
    const missing = [...movedIdSet].filter((id) => !found.has(id));
    return {
      ok: false,
      error: `Sesi yang ingin dipindahkan tidak ditemukan pada rencana aktif: ${missing.join(", ")}.`
    };
  }
  for (const session of movedSessions) {
    if (!targetTaskIdSet.has(session.task_id)) {
      return {
        ok: false,
        error: `Sesi '${session.id}' bukan bagian dari kegiatan target.`
      };
    }
  }

  const preservedSessions = params.previousSessions.filter(
    (session) => targetTaskIdSet.has(session.task_id) && !movedIdSet.has(session.id)
  );
  const movedTaskIdSet = new Set(movedSessions.map((session) => session.task_id));
  const tasks = params.targetTasks.filter((task) => movedTaskIdSet.has(task.id));
  const orderedMoved = [...movedSessions].sort(
    (left, right) =>
      Date.parse(left.start_at) - Date.parse(right.start_at) ||
      left.id.localeCompare(right.id)
  );
  const sessionMappings: Array<{
    syntheticStepId: string;
    preparationStepId: string | null;
    title: string;
    chunkIndex: number;
    chunkCount: number;
  }> = [];
  const preparationSteps = orderedMoved.map((session, index) => {
    const syntheticStepId = `stp_move_${index + 1}`;
    sessionMappings.push({
      syntheticStepId,
      preparationStepId: session.preparation_step_id,
      title: session.title,
      chunkIndex: session.chunk_index,
      chunkCount: session.chunk_count
    });
    return {
      id: syntheticStepId,
      task_id: session.task_id,
      title: session.title,
      estimated_minutes: session.duration_minutes,
      order: index + 1,
      energy_requirement: session.energy_requirement
    };
  });

  return {
    ok: true,
    tasks,
    preparationSteps,
    preservedSessions,
    sessionMappings
  };
}

export function computeRescheduleProposal(params: {
  db: Database;
  accountId: string;
  timezone: string;
  nowIso: string;
  tasks: readonly PlannerTaskInput[];
  preparationSteps: readonly PlanDraftInputStep[];
  windowStartAt: string;
  windowEndAt: string;
  distribution: PlanDistributionMode;
  policy?: PlannerPolicy;
  pinnedSessions?: readonly SessionOverride[];
  movedSessionIds?: readonly string[];
  reason?: string;
}):
  | {
      ok: true;
      proposal: StagedAssistantProposal;
      sessionCount: number;
      proposedSessions: Array<{ title: string; start: string; end: string }>;
      assumptions: string[];
      warnings: string[];
    }
  | {
      ok: false;
      error: string;
      conflicts?: Array<{ code: string; message: string }>;
      alternatives?: Array<{ action: string; label: string; description: string }>;
    } {
  const { db, accountId, timezone, nowIso } = params;
  if (!isValidIanaZone(timezone)) {
    return { ok: false, error: `Timezone IANA '${timezone}' tidak valid.` };
  }
  if (!isEndAfterStart(params.windowStartAt, params.windowEndAt)) {
    return { ok: false, error: "window_end_at harus setelah window_start_at." };
  }
  if (params.tasks.length === 0) {
    return {
      ok: false,
      error: "Belum ada kegiatan aktif atau draf ter-stage untuk dijadwalkan ulang."
    };
  }

  const activeRevisionRow = getActivePlanRevision(db, accountId);
  const activeRevision = activeRevisionRow ? toPlanRevision(activeRevisionRow) : null;
  const prevSessions = activeRevision?.sessions ?? [];
  const policy = params.policy ?? DEFAULT_PLANNER_POLICY;
  let effectiveTasks = [...params.tasks];
  let effectivePreparationSteps = [...params.preparationSteps];
  let preservedTargetSessions: PlanSession[] = [];
  let movedSessionMappings: Array<{
    syntheticStepId: string;
    preparationStepId: string | null;
    title: string;
    chunkIndex: number;
    chunkCount: number;
  }> = [];
  if (params.movedSessionIds && params.movedSessionIds.length > 0) {
    const partial = buildPartialRescheduleInput({
      previousSessions: prevSessions,
      targetTasks: params.tasks,
      movedSessionIds: params.movedSessionIds
    });
    if (!partial.ok) {
      return { ok: false, error: partial.error };
    }
    if (partial.tasks.length === 0) {
      return {
        ok: false,
        error: "Sesi yang dipilih tidak menyisakan pekerjaan untuk dijadwalkan ulang."
      };
    }
    effectiveTasks = partial.tasks;
    effectivePreparationSteps = partial.preparationSteps;
    preservedTargetSessions = partial.preservedSessions;
    movedSessionMappings = partial.sessionMappings;
  }
  const targetTaskIdSet = new Set(params.tasks.map((t) => t.id));
  const preservedTaskPriorityMap: Record<string, Priority> = {};
  const preservedTaskIds = activeRevision
    ? activeRevision.task_ids.filter((taskId) => {
        if (targetTaskIdSet.has(taskId)) return false;
        const task = getTask(db, accountId, taskId);
        if (task !== null && task.status !== "archived" && task.status !== "completed") {
          preservedTaskPriorityMap[task.id] = task.priority as Priority;
          return true;
        }
        return false;
      })
    : [];
  const preservedTaskIdSet = new Set(preservedTaskIds);
  const preservedSessions = [
    ...prevSessions.filter((session) => preservedTaskIdSet.has(session.task_id)),
    ...preservedTargetSessions
  ];
  for (const session of preservedTargetSessions) {
    const task = getTask(db, accountId, session.task_id);
    if (task !== null) preservedTaskPriorityMap[task.id] = task.priority as Priority;
  }

  const availabilityRow = getAvailability(db, accountId);
  const availability = availabilityRow ? toAvailability(availabilityRow) : null;

  let queryStartMs = Date.parse(params.windowStartAt);
  let queryEndMs = Date.parse(params.windowEndAt);
  for (const pin of params.pinnedSessions ?? []) {
    const ms = Date.parse(pin.start_at);
    if (!Number.isFinite(ms)) continue;
    if (ms < queryStartMs) queryStartMs = ms;
    const padded = ms + DAY_MS;
    if (padded > queryEndMs) queryEndMs = padded;
  }

  const commitments = listActiveCommitmentsInRange(
    db,
    accountId,
    new Date(queryStartMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
    new Date(queryEndMs).toISOString().replace(/\.\d{3}Z$/, "Z")
  );
  const contextVersion = getPlanningContextVersion(db, accountId);

  const windowObj = {
    start_at: params.windowStartAt,
    end_at: params.windowEndAt,
    timezone
  };

  let plan;
  try {
    plan = computeDeterministicPlan({
      tasks: effectiveTasks,
      preparation_steps: effectivePreparationSteps,
      window: windowObj,
      current_energy: "medium",
      distribution: params.distribution,
      pinned_sessions: params.pinnedSessions,
      commitments,
      availability,
      expected_context_version: contextVersion,
      policy,
      now: nowIso,
      draft_ttl_minutes: PLAN_DRAFT_TTL_MINUTES,
      previous_sessions: prevSessions,
      preserved_sessions: preservedSessions,
      preserved_session_priorities: preservedTaskPriorityMap
    });
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Jendela waktu jadwal ulang tidak valid."
    };
  }

  const blocking = plan.conflicts.filter((c) => c.severity === "blocking");
  if (blocking.length > 0 || plan.sessions.length === 0) {
    return {
      ok: false,
      error: blocking[0]?.message ?? "Belum ada slot waktu kosong pada jendela yang dicoba.",
      conflicts: plan.conflicts.map((c) => ({ code: c.code, message: c.message })),
      alternatives: plan.alternatives.map((a) => ({
        action: a.action,
        label: a.label,
        description: a.description
      }))
    };
  }

  const mappingBySyntheticId = new Map(
    movedSessionMappings.map((mapping) => [mapping.syntheticStepId, mapping])
  );
  const plannedSessions = plan.sessions.map((session) => {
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
  const finalSessions = [...plannedSessions, ...preservedSessions].sort(
    (left, right) =>
      Date.parse(left.start_at) - Date.parse(right.start_at) ||
      Date.parse(left.end_at) - Date.parse(right.end_at) ||
      left.task_id.localeCompare(right.task_id) ||
      (left.preparation_step_id ?? "").localeCompare(right.preparation_step_id ?? "") ||
      left.chunk_index - right.chunk_index
  );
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
    { ...plan.window }
  );

  const scheduleDiff = computeScheduleDiff(prevSessions, finalSessions, timezone);
  const diff: AssistantProposalDiffItem[] = [
    {
      field: "window",
      label: "Rentang jadwal",
      before: activeRevision
        ? `${formatIsoBrief(activeRevision.window.start_at, timezone)} – ${formatIsoBrief(activeRevision.window.end_at, timezone)}`
        : "(belum ada rencana aktif)",
      after: `${formatIsoBrief(finalWindow.start_at, timezone)} – ${formatIsoBrief(finalWindow.end_at, timezone)}`
    },
    {
      field: "schedule_count",
      label: "Jumlah jadwal",
      before: `${prevSessions.length} jadwal`,
      after: `${finalSessions.length} jadwal`
    },
    {
      field: "schedule",
      label: "Perbandingan jadwal",
      before: formatScheduleLines(prevSessions, timezone),
      after: formatScheduleLines(finalSessions, timezone)
    }
  ];

  const hasMovedOrRemoved = scheduleDiff.changes.some(
    (c) => c.change === "moved" || c.change === "removed"
  );

  // Keep payload scoped to the target tasks/window; approve() and revise() re-merge against the latest activeRevision.
  const proposal: StagedAssistantProposal = {
    action_type: "reschedule_plan",
    title: activeRevision ? "Usulan perubahan jadwal" : "Usulan jadwal baru",
    summary: summarizeScheduleDiff(scheduleDiff.changes),
    payload: {
      task_ids: params.tasks.map((t) => t.id),
      preparation_steps: params.preparationSteps,
      window: plan.window,
      current_energy: "medium",
      distribution: params.distribution,
      policy,
      reason: params.reason ?? "Penjadwalan ulang melalui Asisten MalamIn",
      ...(params.pinnedSessions && params.pinnedSessions.length > 0
        ? { session_overrides: params.pinnedSessions }
        : {}),
      ...(params.movedSessionIds && params.movedSessionIds.length > 0
        ? { session_ids: params.movedSessionIds }
        : {}),
      schedule_diff: scheduleDiff
    },
    diff,
    expected_context_version: contextVersion,
    autoApplyEligible: !hasMovedOrRemoved && plan.conflicts.length === 0
  };

  return {
    ok: true,
    proposal,
    sessionCount: plannedSessions.length,
    proposedSessions: plannedSessions.map((s) => ({
      title: s.title,
      start: formatIsoBrief(s.start_at, timezone),
      end: formatClockInZone(s.end_at, timezone)
    })),
    assumptions: plan.assumptions,
    warnings: plan.conflicts.filter((c) => c.severity === "warning").map((c) => c.message)
  };
}
