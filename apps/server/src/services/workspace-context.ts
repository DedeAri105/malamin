import type { Database } from "bun:sqlite";
import { getLocalDayBounds, isValidIanaZone } from "@malamin/core";
import {
  DEFAULT_SCHEDULE_HORIZON_DAYS,
  getScheduleHorizonRange
} from "../ai/context-digest";
import { getUserById } from "../repositories/accounts";
import {
  listAllTasksForAccount,
  listTags,
  listTaskDrafts,
  toTask,
  toTaskDraft
} from "../repositories/drafts";
import {
  getActivePlanRevision,
  getPlanningContextVersion,
  listPreparationStepsForTasks,
  toPlanRevision
} from "../repositories/planning";
import {
  getAvailability,
  listActiveCommitmentsInRange,
  toAvailability,
  toCommitment
} from "../repositories/routine";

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

function getLocalDayOfWeekName(ms: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: isValidIanaZone(timezone) ? timezone : "UTC",
      weekday: "long"
    }).format(new Date(ms));
  } catch {
    return "Hari ini";
  }
}

export function buildWorkspaceSnapshot(db: Database, accountId: string, nowIso: string) {
  const availabilityRow = getAvailability(db, accountId);
  const availability = availabilityRow ? toAvailability(availabilityRow) : null;
  const userRow = getUserById(db, accountId);
  const effectiveTimezone =
    availability && isValidIanaZone(availability.timezone)
      ? availability.timezone
      : userRow && isValidIanaZone(userRow.timezone)
        ? userRow.timezone
        : "UTC";

  const nowMs = Date.parse(nowIso);
  const todayBounds = getLocalDayBounds(new Date(nowMs), effectiveTimezone);
  const horizon = getScheduleHorizonRange(
    new Date(nowMs),
    effectiveTimezone,
    DEFAULT_SCHEDULE_HORIZON_DAYS
  );
  const commitmentsAll = listActiveCommitmentsInRange(
    db,
    accountId,
    horizon.startIso,
    horizon.endIso
  );
  const commitments = commitmentsAll.slice(0, 25).map((row) => {
    const c = toCommitment(row);
    return { id: c.id, title: c.title, start_at: c.start_at, end_at: c.end_at };
  });

  const activeTaskRows = listAllTasksForAccount(db, accountId)
    .filter(
      (row) => row.status === "draft" || row.status === "scheduled" || row.status === "active"
    )
    .slice(0, 30);
  const prepSteps = listPreparationStepsForTasks(
    db,
    accountId,
    activeTaskRows.map((r) => r.id)
  );
  const prepStepsByTask = new Map<
    string,
    Array<{ id: string; title: string; estimated_minutes: number; order: number }>
  >();
  for (const step of prepSteps) {
    const list = prepStepsByTask.get(step.task_id) ?? [];
    list.push({
      id: step.id,
      title: step.title,
      estimated_minutes: step.estimated_minutes,
      order: step.step_order
    });
    prepStepsByTask.set(step.task_id, list);
  }
  for (const list of prepStepsByTask.values()) {
    list.sort((a, b) => a.order - b.order);
  }

  const tasks = activeTaskRows.map((row) => {
    const t = toTask(row);
    return {
      id: t.id,
      title: t.title,
      status: t.status,
      priority: t.priority,
      deadline: t.deadline,
      estimate_minutes: t.estimate_minutes,
      tags: t.tags,
      preparation_steps: prepStepsByTask.get(t.id) ?? []
    };
  });

  const taskDrafts = listTaskDrafts(db, accountId, { limit: 20 })
    .filter((row) => row.status === "draft" || row.status === "incomplete" || row.status === "ready")
    .map((row) => {
      const d = toTaskDraft(row);
      return {
        id: d.id,
        title: d.title,
        status: d.status,
        deadline: d.deadline,
        estimate_minutes: d.estimate_minutes,
        tags: d.tags
      };
    });

  const existingTags = listTags(db, accountId, 20);
  const activeRevisionRow = getActivePlanRevision(db, accountId);
  const activeRev = activeRevisionRow ? toPlanRevision(activeRevisionRow) : null;
  const activePlanRevision = activeRev
    ? {
        revision_id: activeRev.id,
        revision_number: activeRev.revision_number,
        session_count: activeRev.sessions.filter((s) => Date.parse(s.end_at) > nowMs).length,
        window: activeRev.window,
        sessions: activeRev.sessions
          .filter((s) => Date.parse(s.end_at) > nowMs)
          .slice(0, 25)
          .map((s) => ({
            id: s.id,
            task_id: s.task_id,
            title: s.title,
            start_at: s.start_at,
            end_at: s.end_at,
            duration_minutes: s.duration_minutes
          })),
        reasons: activeRev.reasons.slice(0, 5),
        assumptions: activeRev.assumptions.slice(0, 5)
      }
    : null;

  const todaySessions = (activeRev?.sessions ?? [])
    .filter((s) => {
      const sStart = Date.parse(s.start_at);
      const sEnd = Date.parse(s.end_at);
      return sStart < todayBounds.dayEndMs && sEnd > todayBounds.dayStartMs && sEnd > nowMs;
    })
    .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at))
    .map((s) => ({
      id: s.id,
      task_id: s.task_id,
      title: s.title,
      start_local: formatClockInZone(s.start_at, effectiveTimezone),
      end_local: formatClockInZone(s.end_at, effectiveTimezone),
      start_at: s.start_at,
      end_at: s.end_at,
      duration_minutes: s.duration_minutes
    }));

  const todayCommitments = commitmentsAll
    .map(toCommitment)
    .filter((c) => {
      const cStart = Date.parse(c.start_at);
      const cEnd = Date.parse(c.end_at);
      return cStart < todayBounds.dayEndMs && cEnd > todayBounds.dayStartMs;
    })
    .map((c) => ({
      id: c.id,
      title: c.title,
      start_local: formatClockInZone(c.start_at, effectiveTimezone),
      end_local: formatClockInZone(c.end_at, effectiveTimezone),
      start_at: c.start_at,
      end_at: c.end_at
    }));

  const dueWithin48h = tasks
    .filter((t) => {
      if (!t.deadline) return false;
      const dlMs = Date.parse(t.deadline);
      return Number.isFinite(dlMs) && dlMs <= nowMs + 48 * 60 * 60 * 1000;
    })
    .sort((a, b) => Date.parse(a.deadline!) - Date.parse(b.deadline!))
    .map((t) => ({
      id: t.id,
      title: t.title,
      deadline: t.deadline,
      deadline_local: formatIsoBrief(t.deadline, effectiveTimezone),
      status: t.status
    }));

  const contextVersion = getPlanningContextVersion(db, accountId);

  return {
    context_version: contextVersion,
    today: {
      local_date: todayBounds.localDate,
      day_name: getLocalDayOfWeekName(nowMs, effectiveTimezone),
      current_local_time: formatClockInZone(nowIso, effectiveTimezone),
      timezone: effectiveTimezone,
      sessions: todaySessions,
      commitments: todayCommitments,
      due_within_48h: dueWithin48h
    },
    availability: availability
      ? {
          timezone: availability.timezone,
          sleep_start: availability.sleep_start,
          sleep_end: availability.sleep_end,
          quiet_hours_start: availability.quiet_hours_start,
          quiet_hours_end: availability.quiet_hours_end,
          weekly_windows: availability.weekly_windows
        }
      : null,
    commitments,
    tasks,
    task_drafts: taskDrafts,
    existing_tags: existingTags,
    active_plan_revision: activePlanRevision
  };
}
