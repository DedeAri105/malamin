import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  authRequired,
  calendarQuerySchema,
  calendarResponseSchema,
  getLocalDayBounds,
  invalidTimeWindow,
  isValidIanaZone,
  todayQuerySchema,
  todayResponseSchema,
  type Priority,
  type Task
} from "@malamin/core";
import { authOf } from "../http/context";
import { getUserById } from "../repositories/accounts";
import { listAllTasksForAccount, toTask } from "../repositories/drafts";
import { getActiveFocusSession, toFocusSession } from "../repositories/lifecycle";
import {
  getActivePlanRevision,
  getPlanningContextVersion,
  listTodayReminders,
  toPlanRevision,
  toReminder
} from "../repositories/planning";
import {
  getAvailability,
  listActiveCommitmentsInRange,
  toCommitment
} from "../repositories/routine";

const MAX_CALENDAR_DAY_RANGE_MS = 48 * 60 * 60 * 1000;
const MAX_CALENDAR_WEEK_RANGE_MS = 35 * 24 * 60 * 60 * 1000;

const PRIORITY_RANK: Record<Priority, number> = {
  high: 0,
  medium: 1,
  low: 2
};

function compareIsoAsc(a: string, b: string): number {
  const diff = Date.parse(a) - Date.parse(b);
  if (diff !== 0) return diff;
  return a.localeCompare(b);
}

function toUtcIso(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

function assertValidTimezone(timezone: string): void {
  if (!isValidIanaZone(timezone)) {
    throw invalidTimeWindow("Timezone IANA tidak valid.", { timezone });
  }
}

export function registerViewRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler; clock: () => Date }
): void {
  const { db, requireAuth, clock } = deps;

  app.get("/v1/today", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const query = todayQuerySchema.parse(request.query ?? {});
    const user = getUserById(db, auth.accountId);
    if (!user) throw authRequired();

    const availabilityRow = getAvailability(db, auth.accountId);
    const timezone = query.timezone ?? availabilityRow?.timezone ?? user.timezone;
    const nowDate = clock();
    const nowIso = toUtcIso(nowDate);
    const nowMs = nowDate.getTime();
    const { localDate, dayStartIso, dayEndIso, dayStartMs, dayEndMs, weekEndIso } =
      getLocalDayBounds(nowDate, timezone);

    const taskRows = listAllTasksForAccount(db, auth.accountId);
    const tasks = taskRows.map(toTask);
    const taskById = new Map<string, Task>(tasks.map((task) => [task.id, task]));

    const activeRevisionRow = getActivePlanRevision(db, auth.accountId);
    const activeRevision = activeRevisionRow ? toPlanRevision(activeRevisionRow) : null;

    const todaySessions = (activeRevision?.sessions ?? [])
      .filter((session) => {
        const startMs = Date.parse(session.start_at);
        const endMs = Date.parse(session.end_at);
        return startMs < dayEndMs && endMs > dayStartMs && endMs > nowMs;
      })
      .sort((a, b) => compareIsoAsc(a.start_at, b.start_at) || a.id.localeCompare(b.id))
      .map((session) => {
        const task = taskById.get(session.task_id);
        const startMs = Date.parse(session.start_at);
        const endMs = Date.parse(session.end_at);
        return {
          ...session,
          revision_id: activeRevision!.id,
          task_title: task?.title ?? session.title,
          tags: task?.tags ?? [],
          is_ongoing: startMs <= nowMs && endMs > nowMs
        };
      });

    const nextSession =
      todaySessions.find((session) => Date.parse(session.end_at) > nowMs) ?? null;

    const nextSessionByTaskId = new Map<string, string>();
    for (const session of todaySessions) {
      if (Date.parse(session.end_at) > nowMs && !nextSessionByTaskId.has(session.task_id)) {
        nextSessionByTaskId.set(session.task_id, session.start_at);
      }
    }

    const todayCommitments = listActiveCommitmentsInRange(
      db,
      auth.accountId,
      dayStartIso,
      dayEndIso
    )
      .map(toCommitment)
      .sort((a, b) => compareIsoAsc(a.start_at, b.start_at) || a.id.localeCompare(b.id));

    const upcomingTodayCommitments = todayCommitments.filter(
      (commitment) => Date.parse(commitment.end_at) > nowMs
    );

    const nearestCommitments =
      upcomingTodayCommitments.length > 0
        ? upcomingTodayCommitments.slice(0, 5)
        : listActiveCommitmentsInRange(db, auth.accountId, nowIso, weekEndIso)
            .map(toCommitment)
            .sort((a, b) => compareIsoAsc(a.start_at, b.start_at) || a.id.localeCompare(b.id))
            .slice(0, 3);

    const activeFocusRow = getActiveFocusSession(db, auth.accountId);
    const activeFocusTask = activeFocusRow ? taskById.get(activeFocusRow.task_id) : null;
    const activeFocus =
      activeFocusRow && activeFocusTask
        ? {
            ...toFocusSession(activeFocusRow),
            task_title: activeFocusTask.title,
            tags: activeFocusTask.tags
          }
        : null;

    const reminderRows = listTodayReminders(
      db,
      auth.accountId,
      toUtcIso(new Date(nowMs + 7 * 24 * 60 * 60 * 1000)),
      8
    );
    const reminders = reminderRows.map((row) => {
      const task = taskById.get(row.task_id);
      return {
        ...toReminder(row),
        task_title: task?.title ?? row.title,
        tags: task?.tags ?? []
      };
    });

    const activeTasks = tasks.filter((task) => task.status !== "archived");
    const incompleteTasks = activeTasks.filter((task) => task.status !== "completed");

    const priorities = [...incompleteTasks]
      .sort((a, b) => {
        const aHasSession = nextSessionByTaskId.has(a.id) ? 0 : 1;
        const bHasSession = nextSessionByTaskId.has(b.id) ? 0 : 1;
        if (aHasSession !== bHasSession) return aHasSession - bHasSession;

        if (aHasSession === 0 && bHasSession === 0) {
          const cmp = compareIsoAsc(
            nextSessionByTaskId.get(a.id)!,
            nextSessionByTaskId.get(b.id)!
          );
          if (cmp !== 0) return cmp;
        }

        const aDeadline = a.deadline ? Date.parse(a.deadline) : Number.POSITIVE_INFINITY;
        const bDeadline = b.deadline ? Date.parse(b.deadline) : Number.POSITIVE_INFINITY;
        if (aDeadline !== bDeadline) return aDeadline - bDeadline;

        const prioDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        if (prioDiff !== 0) return prioDiff;

        return a.id.localeCompare(b.id);
      })
      .slice(0, 5)
      .map((task) => ({
        task_id: task.id,
        tags: task.tags,
        title: task.title,
        status: task.status,
        priority: task.priority,
        deadline: task.deadline,
        progress: task.progress,
        next_session_at: nextSessionByTaskId.get(task.id) ?? null
      }));

    const completedTasksCount = activeTasks.filter((task) => task.status === "completed").length;
    const totalPlannedMinutes = todaySessions.reduce(
      (sum, session) => sum + session.duration_minutes,
      0
    );
    const averageTaskProgress =
      activeTasks.length > 0
        ? Math.round(
            activeTasks.reduce((sum, task) => sum + task.progress, 0) / activeTasks.length
          )
        : 0;
    const unscheduledTasksCount = activeTasks.filter((task) => task.status === "draft").length;

    return todayResponseSchema.parse({
      date: localDate,
      now: nowIso,
      timezone,
      context_version: getPlanningContextVersion(db, auth.accountId),
      active_revision: activeRevision
        ? {
            id: activeRevision.id,
            revision_number: activeRevision.revision_number,
            plan_hash: activeRevision.plan_hash,
            context_version: activeRevision.context_version,
            window: activeRevision.window,
            created_at: activeRevision.created_at
          }
        : null,
      next_session: nextSession,
      sessions: todaySessions,
      priorities,
      progress: {
        completed_tasks_count: completedTasksCount,
        total_active_tasks_count: activeTasks.length,
        scheduled_sessions_count: todaySessions.length,
        total_planned_minutes: totalPlannedMinutes,
        average_task_progress: averageTaskProgress
      },
      commitments: todayCommitments,
      nearest_commitments: nearestCommitments,
      active_focus: activeFocus,
      reminders,
      quiet_hours: availabilityRow
        ? {
            start: availabilityRow.quiet_hours_start,
            end: availabilityRow.quiet_hours_end
          }
        : null,
      unscheduled_tasks_count: unscheduledTasksCount
    });
  });

  app.get("/v1/calendar", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const query = calendarQuerySchema.parse(request.query ?? {});
    assertValidTimezone(query.timezone);

    const startMs = Date.parse(query.start_at);
    const endMs = Date.parse(query.end_at);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      throw invalidTimeWindow("end_at harus lebih besar dari start_at.", {
        start_at: query.start_at,
        end_at: query.end_at
      });
    }

    const maxRangeMs =
      query.view === "day" ? MAX_CALENDAR_DAY_RANGE_MS : MAX_CALENDAR_WEEK_RANGE_MS;
    if (endMs - startMs > maxRangeMs) {
      throw invalidTimeWindow(
        query.view === "day"
          ? "Rentang tampilan harian maksimal 48 jam."
          : "Rentang tampilan mingguan maksimal 35 hari.",
        {
          view: query.view,
          start_at: query.start_at,
          end_at: query.end_at
        }
      );
    }

    const taskRows = listAllTasksForAccount(db, auth.accountId);
    const tasks = taskRows.map(toTask);
    const taskById = new Map<string, Task>(tasks.map((task) => [task.id, task]));

    const commitments = listActiveCommitmentsInRange(
      db,
      auth.accountId,
      query.start_at,
      query.end_at
    )
      .map(toCommitment)
      .sort((a, b) => compareIsoAsc(a.start_at, b.start_at) || a.id.localeCompare(b.id));
    const commitmentById = new Map(commitments.map((commitment) => [commitment.id, commitment]));

    const activeRevisionRow = getActivePlanRevision(db, auth.accountId);
    const activeRevision = activeRevisionRow ? toPlanRevision(activeRevisionRow) : null;
    const allRevisionSessions = activeRevision?.sessions ?? [];
    const scheduledTaskIds = new Set(allRevisionSessions.map((session) => session.task_id));

    const sessions = allRevisionSessions
      .filter((session) => {
        const sessionStartMs = Date.parse(session.start_at);
        const sessionEndMs = Date.parse(session.end_at);
        return sessionStartMs < endMs && sessionEndMs > startMs;
      })
      .sort((a, b) => compareIsoAsc(a.start_at, b.start_at) || a.id.localeCompare(b.id))
      .map((session) => {
        const task = taskById.get(session.task_id);
        return {
          ...session,
          revision_id: activeRevision!.id,
          task_title: task?.title ?? session.title,
          tags: task?.tags ?? []
        };
      });

    const deadlines = tasks
      .filter((task) => {
        if (task.status === "archived" || !task.deadline) return false;
        const linkedCommitment = task.commitment_id
          ? commitmentById.get(task.commitment_id)
          : null;
        if (linkedCommitment?.start_at === task.deadline) return false;
        const deadlineMs = Date.parse(task.deadline);
        return deadlineMs >= startMs && deadlineMs <= endMs;
      })
      .sort((a, b) => compareIsoAsc(a.deadline!, b.deadline!) || a.id.localeCompare(b.id))
      .map((task) => ({
        task_id: task.id,
        tags: task.tags,
        title: task.title,
        deadline: task.deadline!,
        status: task.status,
        priority: task.priority,
        progress: task.progress
      }));

    // Unscheduled tasks: tasks in `draft` status with no approved session. Never placed in `commitments`.
    const unscheduled = tasks
      .filter((task) => task.status === "draft" && !scheduledTaskIds.has(task.id))
      .sort((a, b) => {
        const aDeadline = a.deadline ? Date.parse(a.deadline) : Number.POSITIVE_INFINITY;
        const bDeadline = b.deadline ? Date.parse(b.deadline) : Number.POSITIVE_INFINITY;
        if (aDeadline !== bDeadline) return aDeadline - bDeadline;
        const createdDiff = Date.parse(b.created_at) - Date.parse(a.created_at);
        if (createdDiff !== 0) return createdDiff;
        return a.id.localeCompare(b.id);
      });

    return calendarResponseSchema.parse({
      view: query.view,
      start_at: query.start_at,
      end_at: query.end_at,
      timezone: query.timezone,
      active_revision_id: activeRevision?.id ?? null,
      commitments,
      sessions,
      deadlines,
      unscheduled
    });
  });
}
