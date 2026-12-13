import { DateTime } from "luxon";
import type {
  Energy,
  PlanAlternative,
  PlanConflict,
  PlanDiff,
  PlanDiffEntry,
  PlanDistributionMode,
  PlanDraftInputStep,
  PlanSession,
  PlannerPolicy,
  PlanningWindow,
  Priority,
  SessionOverride
} from "./contracts";
import { DEFAULT_PLANNER_POLICY } from "./domain";
import { invalidTimeWindow, validationFailed } from "./errors";
import { computePlanHash } from "./hash";
import { isValidIanaZone, type ResolverAvailability, type ResolverCommitment } from "./time";

export type PlannerTaskInput = {
  id: string;
  title: string;
  deadline: string | null;
  estimate_minutes: number | null;
  progress: number;
  priority: Priority;
  energy_requirement?: Energy;
};

export type PlannerInput = {
  tasks: readonly PlannerTaskInput[];
  preparation_steps: readonly PlanDraftInputStep[];
  window: PlanningWindow;
  current_energy?: Energy;
  distribution?: PlanDistributionMode;
  pinned_sessions?: readonly SessionOverride[];
  commitments: readonly ResolverCommitment[];
  availability: ResolverAvailability | null;
  expected_context_version: number;
  policy: PlannerPolicy;
  now: string;
  draft_ttl_minutes: number;
  previous_sessions?: readonly PlanSession[];
  preserved_sessions?: readonly PlanSession[];
  preserved_session_priorities?: Readonly<Record<string, Priority>>;
};

type PlannerOutput = {
  window: PlanningWindow;
  sessions: PlanSession[];
  reasons: string[];
  assumptions: string[];
  conflicts: PlanConflict[];
  alternatives: PlanAlternative[];
  diff: PlanDiff;
  plan_hash: string;
  expires_at: string;
};

export type IntervalMs = { startMs: number; endMs: number };

export type TemplatePreparationStep = {
  title: string;
  description: string;
  estimated_minutes: number;
  order: number;
  energy_requirement: Energy;
};

/**
 * Shared deterministic preparation step template builder for explicit
 * POST /v1/preparation-proposals requests and the Planning Plan template action.
 *
 * Returns:
 * - `[]` when there is no deadline or `estimateMinutes <= 60`
 * - 2 steps when `estimateMinutes` is 61..120 (or `null` with a deadline)
 * - 3 steps when `estimateMinutes > 120`
 */
export function buildDefaultPreparationSteps(
  taskTitle: string,
  estimateMinutes: number | null,
  hasDeadline: boolean | string | null = true
): TemplatePreparationStep[] {
  if (!hasDeadline) {
    return [];
  }
  if (estimateMinutes !== null && estimateMinutes <= 60) {
    return [];
  }

  const minSession = DEFAULT_PLANNER_POLICY.min_session_minutes;
  const effectiveEstimate = estimateMinutes ?? 90;
  const total = Math.max(minSession * 2, Math.min(1440, effectiveEstimate));

  if (total <= 120) {
    const part1 = Math.max(minSession, Math.round(total * 0.4));
    const part2 = Math.max(minSession, total - part1);
    return [
      {
        title: "Siapkan bahan & rencana kerja",
        description: "Kumpulkan kebutuhan utama dan tentukan alur pengerjaan.",
        estimated_minutes: part1,
        order: 1,
        energy_requirement: "medium"
      },
      {
        title: "Kerjakan inti & periksa hasil",
        description: "Selesaikan bagian utama lalu pastikan hasilnya siap sebelum tenggat.",
        estimated_minutes: part2,
        order: 2,
        energy_requirement: "medium"
      }
    ];
  }

  const adjustedTotal = Math.max(minSession * 3, total);
  const part1 = Math.max(minSession, Math.round(adjustedTotal * 0.25));
  const part3 = Math.max(minSession, Math.round(adjustedTotal * 0.25));
  const part2 = Math.max(minSession, adjustedTotal - part1 - part3);
  return [
    {
      title: "Siapkan bahan & catatan awal",
      description: "Kumpulkan referensi dan pahami kebutuhan utama.",
      estimated_minutes: part1,
      order: 1,
      energy_requirement: "medium"
    },
    {
      title: "Kerjakan bagian utama",
      description: "Selesaikan bagian inti secara terfokus.",
      estimated_minutes: part2,
      order: 2,
      energy_requirement: "medium"
    },
    {
      title: "Periksa & rapikan hasil akhir",
      description: "Cek kelengkapan dan rapikan hasil sebelum tenggat.",
      estimated_minutes: part3,
      order: 3,
      energy_requirement: "medium"
    }
  ];
}

type WorkItem = {
  task: PlannerTaskInput;
  step: PlanDraftInputStep | null;
  title: string;
  durationMinutes: number;
  order: number;
  energyRequirement: Energy;
  deadlineMs: number | null;
  isOverdue: boolean;
};

const PRIORITY_RANK: Record<Priority, number> = {
  high: 3,
  medium: 2,
  low: 1
};

function toIsoUtc(ms: number): string {
  return DateTime.fromMillis(ms, { zone: "utc" }).toISO({ suppressMilliseconds: true }) as string;
}

function parseIsoUtcMs(value: string, field: string): number {
  const dt = DateTime.fromISO(value, { setZone: true });
  if (!dt.isValid) {
    throw invalidTimeWindow(`${field} bukan timestamp ISO yang valid.`, { field });
  }
  return dt.toUTC().toMillis();
}

function parseClock(value: string): { hour: number; minute: number } {
  const [hour, minute] = value.split(":");
  return { hour: Number(hour), minute: Number(minute) };
}

function getLocalDayKey(ms: number, timezone: string): string {
  return DateTime.fromMillis(ms, { zone: timezone }).toISODate() as string;
}

function splitSlotsAtLocalMidnight(slots: IntervalMs[], timezone: string): IntervalMs[] {
  const out: IntervalMs[] = [];
  for (const slot of slots) {
    let cursor = slot.startMs;
    while (cursor < slot.endMs) {
      const nextMidnight = DateTime.fromMillis(cursor, { zone: timezone })
        .plus({ days: 1 })
        .startOf("day")
        .toUTC()
        .toMillis();
      const pieceEnd = Math.min(slot.endMs, nextMidnight);
      if (pieceEnd > cursor) {
        out.push({ startMs: cursor, endMs: pieceEnd });
      }
      cursor = pieceEnd;
    }
  }
  return out;
}

function mergeIntervals(intervals: IntervalMs[]): IntervalMs[] {
  const valid = intervals
    .filter((interval) => interval.endMs > interval.startMs)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged: IntervalMs[] = [];
  for (const current of valid) {
    const last = merged[merged.length - 1];
    if (!last || current.startMs > last.endMs) {
      merged.push({ ...current });
    } else if (current.endMs > last.endMs) {
      last.endMs = current.endMs;
    }
  }
  return merged;
}

function intersectIntervals(left: IntervalMs[], right: IntervalMs[]): IntervalMs[] {
  const a = mergeIntervals(left);
  const b = mergeIntervals(right);
  const out: IntervalMs[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const startMs = Math.max(a[i]!.startMs, b[j]!.startMs);
    const endMs = Math.min(a[i]!.endMs, b[j]!.endMs);
    if (endMs > startMs) out.push({ startMs, endMs });
    if (a[i]!.endMs <= b[j]!.endMs) i += 1;
    else j += 1;
  }
  return out;
}

export function subtractIntervals(base: IntervalMs[], subtract: IntervalMs[]): IntervalMs[] {
  const blocked = mergeIntervals(subtract);
  let slots = mergeIntervals(base);

  for (const block of blocked) {
    const next: IntervalMs[] = [];
    for (const slot of slots) {
      if (block.endMs <= slot.startMs || block.startMs >= slot.endMs) {
        next.push(slot);
        continue;
      }
      if (block.startMs > slot.startMs) {
        next.push({ startMs: slot.startMs, endMs: block.startMs });
      }
      if (block.endMs < slot.endMs) {
        next.push({ startMs: block.endMs, endMs: slot.endMs });
      }
    }
    slots = next;
  }

  return slots;
}

export function expandAvailabilitySlots(
  windowStartMs: number,
  windowEndMs: number,
  timezone: string,
  availability: ResolverAvailability
): IntervalMs[] {
  const availZone = isValidIanaZone(availability.timezone) ? availability.timezone : timezone;
  const startLocal = DateTime.fromMillis(windowStartMs, { zone: availZone }).minus({ days: 1 }).startOf("day");
  const endLocal = DateTime.fromMillis(windowEndMs, { zone: availZone }).plus({ days: 1 }).startOf("day");

  const slots: IntervalMs[] = [];
  let cursor = startLocal;

  while (cursor <= endLocal) {
    const dayIndex = cursor.weekday % 7; // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    for (const win of availability.weekly_windows) {
      if (win.day !== dayIndex) continue;
      const startClock = parseClock(win.start);
      const endClock = parseClock(win.end);
      const s = cursor.set({ hour: startClock.hour, minute: startClock.minute, second: 0, millisecond: 0 });
      let e = cursor.set({ hour: endClock.hour, minute: endClock.minute, second: 0, millisecond: 0 });
      if (e <= s) {
        e = e.plus({ days: 1 });
      }
      const clampedStart = Math.max(s.toUTC().toMillis(), windowStartMs);
      const clampedEnd = Math.min(e.toUTC().toMillis(), windowEndMs);
      if (clampedEnd > clampedStart) {
        slots.push({ startMs: clampedStart, endMs: clampedEnd });
      }
    }
    cursor = cursor.plus({ days: 1 });
  }

  return mergeIntervals(slots);
}

export function expandAwakeSlots(
  windowStartMs: number,
  windowEndMs: number,
  timezone: string,
  availability: ResolverAvailability
): IntervalMs[] {
  const availZone = isValidIanaZone(availability.timezone) ? availability.timezone : timezone;
  const startLocal = DateTime.fromMillis(windowStartMs, { zone: availZone }).minus({ days: 1 }).startOf("day");
  const endLocal = DateTime.fromMillis(windowEndMs, { zone: availZone }).plus({ days: 1 }).startOf("day");
  const wakeClock = parseClock(availability.sleep_end);
  const sleepClock = parseClock(availability.sleep_start);

  const slots: IntervalMs[] = [];
  let cursor = startLocal;

  while (cursor <= endLocal) {
    const wake = cursor.set({
      hour: wakeClock.hour,
      minute: wakeClock.minute,
      second: 0,
      millisecond: 0
    });
    let sleep = cursor.set({
      hour: sleepClock.hour,
      minute: sleepClock.minute,
      second: 0,
      millisecond: 0
    });
    if (sleep <= wake) {
      sleep = sleep.plus({ days: 1 });
    }
    const clampedStart = Math.max(wake.toUTC().toMillis(), windowStartMs);
    const clampedEnd = Math.min(sleep.toUTC().toMillis(), windowEndMs);
    if (clampedEnd > clampedStart) {
      slots.push({ startMs: clampedStart, endMs: clampedEnd });
    }
    cursor = cursor.plus({ days: 1 });
  }

  return mergeIntervals(slots);
}

function splitIntoChunks(
  totalMinutes: number,
  minSession: number,
  maxSession: number
): number[] {
  if (totalMinutes <= maxSession) {
    return totalMinutes < minSession ? [] : [totalMinutes];
  }
  const chunkCount = Math.ceil(totalMinutes / maxSession);
  if (totalMinutes < chunkCount * minSession) return [];
  const baseSize = Math.floor(totalMinutes / chunkCount);
  const remainder = totalMinutes - baseSize * chunkCount;
  const chunks: number[] = [];

  for (let i = 0; i < chunkCount; i++) {
    chunks.push(baseSize + (i < remainder ? 1 : 0));
  }

  return chunks;
}

function toDiffEntries(sessions: readonly PlanSession[]): PlanDiffEntry[] {
  return sessions.map((session) => ({
    task_id: session.task_id,
    preparation_step_id: session.preparation_step_id,
    title: session.title,
    start_at: session.start_at,
    end_at: session.end_at
  }));
}

function buildPlannerWorkItems(
  input: PlannerInput,
  nowMs: number,
  assumptions: string[]
): WorkItem[] {
  const { policy } = input;
  const stepsByTask = new Map<string, PlanDraftInputStep[]>();
  for (const step of input.preparation_steps) {
    const list = stepsByTask.get(step.task_id) ?? [];
    list.push(step);
    stepsByTask.set(step.task_id, list);
  }
  for (const list of stepsByTask.values()) {
    list.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  const workItems: WorkItem[] = [];
  for (const task of input.tasks) {
    const deadlineMs = task.deadline ? parseIsoUtcMs(task.deadline, "task.deadline") : null;
    const isOverdue = deadlineMs !== null && deadlineMs <= nowMs;
    const taskSteps = stepsByTask.get(task.id);

    if (taskSteps && taskSteps.length > 0) {
      for (const step of taskSteps) {
        let duration = step.estimated_minutes;
        if (duration < policy.min_session_minutes) {
          assumptions.push(
            `Langkah "${step.title}" (${duration} menit) disesuaikan ke durasi sesi minimum ${policy.min_session_minutes} menit.`
          );
          duration = policy.min_session_minutes;
        }
        const trimmedStepTitle = step.title.trim();
        const lowerStepTitle = trimmedStepTitle.toLowerCase();
        const lowerTaskTitle = task.title.trim().toLowerCase();
        const combinedTitle =
          lowerTaskTitle && lowerStepTitle.startsWith(lowerTaskTitle)
            ? trimmedStepTitle
            : `${task.title} — ${trimmedStepTitle}`;
        workItems.push({
          task,
          step,
          title: combinedTitle,
          durationMinutes: duration,
          order: step.order,
          energyRequirement: step.energy_requirement ?? "medium",
          deadlineMs,
          isOverdue
        });
      }
    } else {
      let estimate = task.estimate_minutes;
      if (estimate === null) {
        estimate = Math.min(45, policy.max_session_minutes);
        estimate = Math.max(estimate, policy.min_session_minutes);
        assumptions.push(
          `Estimasi durasi untuk "${task.title}" belum diisi; menggunakan asumsi ${estimate} menit.`
        );
      }
      const remainingRatio = Math.max(0, 100 - task.progress) / 100;
      const remaining = Math.max(policy.min_session_minutes, Math.ceil(estimate * remainingRatio));
      workItems.push({
        task,
        step: null,
        title: task.title,
        durationMinutes: remaining,
        order: 1,
        energyRequirement: task.energy_requirement ?? "medium",
        deadlineMs,
        isOverdue
      });
    }
  }

  return workItems;
}

export function validatePlanSessions(
  input: PlannerInput & { sessions: readonly PlanSession[] }
): PlanConflict[] {
  if (!isValidIanaZone(input.window.timezone)) {
    throw invalidTimeWindow("Timezone IANA tidak valid.", { field: "window.timezone" });
  }
  const windowStartMs = parseIsoUtcMs(input.window.start_at, "window.start_at");
  const windowEndMs = parseIsoUtcMs(input.window.end_at, "window.end_at");
  const nowMs = parseIsoUtcMs(input.now, "now");
  if (windowEndMs <= windowStartMs) {
    throw invalidTimeWindow("window.end_at harus setelah window.start_at.");
  }
  const { policy } = input;
  if (
    policy.min_session_minutes < 5 ||
    policy.max_session_minutes < policy.min_session_minutes ||
    policy.break_minutes < 0 ||
    policy.min_lead_time_minutes < 0
  ) {
    throw validationFailed("Kebijakan durasi sesi tidak valid.", { policy });
  }
  if (input.tasks.length === 0) {
    throw validationFailed("Minimal satu task diperlukan untuk memvalidasi rencana.");
  }

  const conflicts: PlanConflict[] = [];
  const pushConflict = (
    code: PlanConflict["code"],
    message: string,
    session: PlanSession | null,
    details: Record<string, unknown> = {},
    severity: PlanConflict["severity"] = "blocking"
  ) => {
    conflicts.push({
      code,
      message,
      task_id: session?.task_id ?? null,
      preparation_step_id: session?.preparation_step_id ?? null,
      severity,
      details
    });
  };

  const assumptions: string[] = [];
  const workItems = buildPlannerWorkItems(input, nowMs, assumptions);
  const workByKey = new Map<string, WorkItem>();
  for (const item of workItems) {
    const key = `${item.task.id}::${item.step?.id ?? ""}`;
    if (workByKey.has(key)) {
      throw validationFailed("Task atau preparation step memiliki ID duplikat.", { key });
    }
    workByKey.set(key, item);
  }

  const sessionsByKey = new Map<string, PlanSession[]>();
  const sessionIds = new Set<string>();
  for (const session of input.sessions) {
    if (!session.id || sessionIds.has(session.id)) {
      throw validationFailed("Session ID kosong atau duplikat.", { session_id: session.id });
    }
    sessionIds.add(session.id);
    const key = `${session.task_id}::${session.preparation_step_id ?? ""}`;
    if (!workByKey.has(key)) {
      throw validationFailed("Sesi merujuk task atau preparation step yang tidak dikenal.", {
        task_id: session.task_id,
        preparation_step_id: session.preparation_step_id
      });
    }
    const list = sessionsByKey.get(key) ?? [];
    list.push(session);
    sessionsByKey.set(key, list);
  }

  const pinnedStarts = new Map<string, number>();
  for (const pinned of input.pinned_sessions ?? []) {
    const key = `${pinned.task_id}::${pinned.preparation_step_id ?? ""}`;
    if (!workByKey.has(key)) {
      throw validationFailed("Pinned session merujuk task atau preparation step yang tidak dikenal.", {
        task_id: pinned.task_id,
        preparation_step_id: pinned.preparation_step_id
      });
    }
    pinnedStarts.set(key, parseIsoUtcMs(pinned.start_at, "session_override.start_at"));
  }

  let effectiveWindowStartMs = windowStartMs;
  let effectiveWindowEndMs = windowEndMs;
  for (const [key, startMs] of pinnedStarts) {
    const item = workByKey.get(key)!;
    effectiveWindowStartMs = Math.min(effectiveWindowStartMs, startMs);
    effectiveWindowEndMs = Math.max(
      effectiveWindowEndMs,
      startMs + item.durationMinutes * 60_000
    );
  }

  const hardCommitmentIntervals: IntervalMs[] = [];
  for (const commitment of input.commitments) {
    const start = DateTime.fromISO(commitment.start_at, { setZone: true });
    const end = DateTime.fromISO(commitment.end_at, { setZone: true });
    if (start.isValid && end.isValid && end.toMillis() > start.toMillis()) {
      hardCommitmentIntervals.push({ startMs: start.toUTC().toMillis(), endMs: end.toUTC().toMillis() });
    }
  }
  for (const session of input.preserved_sessions ?? []) {
    const startMs = parseIsoUtcMs(session.start_at, "preserved_session.start_at");
    const endMs = parseIsoUtcMs(session.end_at, "preserved_session.end_at");
    if (endMs > startMs) hardCommitmentIntervals.push({ startMs, endMs });
  }

  const parsedSessions = input.sessions.map((session) => {
    const startMs = parseIsoUtcMs(session.start_at, "session.start_at");
    const endMs = parseIsoUtcMs(session.end_at, "session.end_at");
    if (endMs <= startMs) {
      throw validationFailed("Waktu akhir sesi harus setelah waktu mulai.", { session_id: session.id });
    }
    const actualMinutes = (endMs - startMs) / 60_000;
    if (!Number.isInteger(actualMinutes) || actualMinutes !== session.duration_minutes) {
      throw validationFailed("Durasi sesi tidak cocok dengan rentang waktunya.", {
        session_id: session.id,
        duration_minutes: session.duration_minutes,
        actual_minutes: actualMinutes
      });
    }
    if (session.chunk_count < 1 || session.chunk_index < 1 || session.chunk_index > session.chunk_count) {
      throw validationFailed("Indeks potongan sesi tidak valid.", { session_id: session.id });
    }
    return { session, startMs, endMs };
  });

  const awakeSlots = input.availability
    ? expandAwakeSlots(
        effectiveWindowStartMs,
        effectiveWindowEndMs,
        input.window.timezone,
        input.availability
      )
    : null;

  for (const { session, startMs, endMs } of parsedSessions) {
    const key = `${session.task_id}::${session.preparation_step_id ?? ""}`;
    const item = workByKey.get(key)!;
    const isPinned = pinnedStarts.has(key);
    if (startMs < effectiveWindowStartMs || endMs > effectiveWindowEndMs) {
      pushConflict("WINDOW_TOO_SHORT", "Sesi berada di luar rentang perencanaan.", session, {
        session_id: session.id,
        start_at: session.start_at,
        end_at: session.end_at
      });
    }
    if (!isPinned && startMs < nowMs + policy.min_lead_time_minutes * 60_000) {
      pushConflict("WINDOW_TOO_SHORT", "Sesi dimulai sebelum lead time minimum.", session, {
        session_id: session.id,
        min_lead_time_minutes: policy.min_lead_time_minutes
      });
    }
    if (!isPinned && session.duration_minutes < policy.min_session_minutes) {
      pushConflict("INSUFFICIENT_CAPACITY", "Sesi lebih pendek dari durasi minimum.", session);
    }
    if (!isPinned && session.duration_minutes > policy.max_session_minutes) {
      pushConflict("INSUFFICIENT_CAPACITY", "Sesi lebih panjang dari durasi maksimum.", session);
    }
    if (
      awakeSlots &&
      !awakeSlots.some((slot) => startMs >= slot.startMs && endMs <= slot.endMs)
    ) {
      pushConflict("NO_AVAILABLE_SLOTS", "Sesi berada di luar jam aktif/availability.", session);
    }
    if (hardCommitmentIntervals.some((slot) => startMs < slot.endMs && endMs > slot.startMs)) {
      pushConflict(
        isPinned ? "PINNED_CONFLICT" : "COMMITMENT_CONFLICT",
        isPinned
          ? "Sesi yang dipinn bertabrakan dengan commitment atau sesi terjaga."
          : "Sesi bertabrakan dengan commitment atau sesi terjaga.",
        session
      );
    }
    if (item.deadlineMs !== null && endMs > item.deadlineMs) {
      pushConflict("DEADLINE_VIOLATION", "Sesi berakhir setelah deadline task.", session, {
        deadline: item.task.deadline,
        end_at: session.end_at
      }, item.isOverdue ? "warning" : "blocking");
    }
    if (isPinned && startMs !== pinnedStarts.get(key)) {
      pushConflict("PINNED_CONFLICT", "Sesi tidak sesuai waktu yang dipinn.", session, {
        expected_start_at: toIsoUtc(pinnedStarts.get(key)!)
      });
    }
  }

  for (let i = 0; i < parsedSessions.length; i += 1) {
    const left = parsedSessions[i]!;
    for (let j = i + 1; j < parsedSessions.length; j += 1) {
      const right = parsedSessions[j]!;
      if (left.endMs <= right.startMs || right.endMs <= left.startMs) {
        const gapMs = Math.max(right.startMs - left.endMs, left.startMs - right.endMs);
        if (gapMs < policy.break_minutes * 60_000) {
          pushConflict(
            "INSUFFICIENT_CAPACITY",
            "Jeda minimum antar sesi tidak terpenuhi.",
            right.session,
            {
              other_session_id: left.session.id,
              break_minutes: policy.break_minutes,
              actual_gap_minutes: gapMs / 60_000
            }
          );
        }
        continue;
      }
      pushConflict(
        "COMMITMENT_CONFLICT",
        "Dua sesi dalam rencana saling bertabrakan.",
        right.session,
        { other_session_id: left.session.id }
      );
    }
  }

  for (const item of workItems) {
    const key = `${item.task.id}::${item.step?.id ?? ""}`;
    const sessions = sessionsByKey.get(key) ?? [];
    if (sessions.length === 0) {
      pushConflict("INSUFFICIENT_CAPACITY", "Task atau preparation step belum dijadwalkan.", null, {
        task_id: item.task.id,
        preparation_step_id: item.step?.id ?? null,
        title: item.title
      });
      continue;
    }
    const totalMinutes = sessions.reduce((sum, session) => sum + session.duration_minutes, 0);
    if (totalMinutes !== item.durationMinutes) {
      pushConflict(
        "INSUFFICIENT_CAPACITY",
        `Total durasi sesi (${totalMinutes} menit) tidak sesuai kebutuhan (${item.durationMinutes} menit).`,
        sessions[0]!,
        { required_minutes: item.durationMinutes, scheduled_minutes: totalMinutes }
      );
    }
    const chunkCount = sessions[0]!.chunk_count;
    const chunkIndexes = sessions
      .map((session) => session.chunk_index)
      .sort((a, b) => a - b);
    if (
      sessions.some((session) => session.chunk_count !== chunkCount) ||
      chunkCount !== sessions.length ||
      chunkIndexes.some((value, index) => value !== index + 1)
    ) {
      pushConflict(
        "INSUFFICIENT_CAPACITY",
        "Jumlah dan indeks potongan sesi tidak konsisten.",
        sessions[0]!
      );
    }
    if (pinnedStarts.has(key) && sessions.length !== 1) {
      pushConflict(
        "PINNED_CONFLICT",
        "Task yang dipinn harus dijadwalkan sebagai satu sesi utuh.",
        sessions[0]!
      );
    }
    if (input.distribution === "same_day") {
      const firstDay = getLocalDayKey(
        parseIsoUtcMs(sessions[0]!.start_at, "session.start_at"),
        input.window.timezone
      );
      const differentDay = sessions.some((session) => {
        const startMs = parseIsoUtcMs(session.start_at, "session.start_at");
        const endMs = parseIsoUtcMs(session.end_at, "session.end_at");
        return (
          getLocalDayKey(startMs, input.window.timezone) !== firstDay ||
          getLocalDayKey(endMs - 1, input.window.timezone) !== firstDay
        );
      });
      if (differentDay) {
        pushConflict(
          "INSUFFICIENT_CAPACITY",
          "Mode same_day mengharuskan satu task selesai di hari yang sama.",
          sessions[0]!
        );
      }
    }
  }

  return conflicts;
}

export function computeDeterministicPlan(input: PlannerInput): PlannerOutput {
  if (!isValidIanaZone(input.window.timezone)) {
    throw invalidTimeWindow("Timezone IANA tidak valid.", { field: "window.timezone" });
  }

  const windowStartMs = parseIsoUtcMs(input.window.start_at, "window.start_at");
  const windowEndMs = parseIsoUtcMs(input.window.end_at, "window.end_at");
  const nowMs = parseIsoUtcMs(input.now, "now");

  if (windowEndMs <= windowStartMs) {
    throw invalidTimeWindow("window.end_at harus setelah window.start_at.", {
      start_at: input.window.start_at,
      end_at: input.window.end_at
    });
  }

  const { policy } = input;
  if (
    policy.min_session_minutes < 5 ||
    policy.max_session_minutes < policy.min_session_minutes ||
    policy.break_minutes < 0 ||
    policy.min_lead_time_minutes < 0
  ) {
    throw validationFailed("Kebijakan durasi sesi tidak valid.", { policy });
  }

  if (input.tasks.length === 0) {
    throw validationFailed("Minimal satu task diperlukan untuk membuat rencana.");
  }

  const expiresAt = DateTime.fromMillis(nowMs, { zone: "utc" })
    .plus({ minutes: input.draft_ttl_minutes })
    .toISO({ suppressMilliseconds: true }) as string;

  const reasons: string[] = [];
  const assumptions: string[] = [];
  const conflicts: PlanConflict[] = [];
  const alternatives: PlanAlternative[] = [];
  const addedAlternatives = new Set<string>();

  const pushAlternative = (alt: PlanAlternative) => {
    const key = `${alt.action}:${alt.label}`;
    if (!addedAlternatives.has(key)) {
      addedAlternatives.add(key);
      alternatives.push(alt);
    }
  };

  const effectiveEnergy: Energy = input.current_energy ?? "medium";
  const effectiveMaxSession = policy.max_session_minutes;
  const breakMs = policy.break_minutes * 60_000;

  const workItems = buildPlannerWorkItems(input, nowMs, assumptions);

  // Order work items deterministically by overdue status, deadline, priority, progress, and step order
  const taskOrderMap = new Map<string, number>();
  const sortedTasks = [...input.tasks].sort((a, b) => {
    const aDeadline = a.deadline ? parseIsoUtcMs(a.deadline, "task.deadline") : null;
    const bDeadline = b.deadline ? parseIsoUtcMs(b.deadline, "task.deadline") : null;
    const aOverdue = aDeadline !== null && aDeadline <= nowMs;
    const bOverdue = bDeadline !== null && bDeadline <= nowMs;

    if (aOverdue !== bOverdue) return aOverdue ? -1 : 1;

    if (aDeadline !== null && bDeadline !== null && aDeadline !== bDeadline) {
      return aDeadline - bDeadline;
    }
    if (aDeadline !== null && bDeadline === null) return -1;
    if (aDeadline === null && bDeadline !== null) return 1;

    if (PRIORITY_RANK[a.priority] !== PRIORITY_RANK[b.priority]) {
      return PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
    }

    if (a.progress !== b.progress) {
      return a.progress - b.progress;
    }

    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  sortedTasks.forEach((t, idx) => taskOrderMap.set(t.id, idx));

  workItems.sort((a, b) => {
    const tOrderA = taskOrderMap.get(a.task.id) ?? 0;
    const tOrderB = taskOrderMap.get(b.task.id) ?? 0;
    if (tOrderA !== tOrderB) return tOrderA - tOrderB;
    if (a.order !== b.order) return a.order - b.order;
    const idA = a.step?.id ?? a.task.id;
    const idB = b.step?.id ?? b.task.id;
    return idA < idB ? -1 : idA > idB ? 1 : 0;
  });

  // Match pinned sessions by (task_id, preparation_step_id)
  const pinStartByKey = new Map<string, number>();
  for (const pin of input.pinned_sessions ?? []) {
    const key = `${pin.task_id}::${pin.preparation_step_id ?? ""}`;
    pinStartByKey.set(key, parseIsoUtcMs(pin.start_at, "pinned_sessions.start_at"));
  }

  const pinnedEntries: Array<{ item: WorkItem; startMs: number; endMs: number }> = [];
  const unpinnedWorkItems: WorkItem[] = [];
  for (const item of workItems) {
    const key = `${item.task.id}::${item.step?.id ?? ""}`;
    const pinnedStartMs = pinStartByKey.get(key);
    if (pinnedStartMs !== undefined) {
      pinnedEntries.push({
        item,
        startMs: pinnedStartMs,
        endMs: pinnedStartMs + item.durationMinutes * 60_000
      });
    } else {
      unpinnedWorkItems.push(item);
    }
  }

  // Expand planning window automatically when any pinned session lies outside the requested window
  let effectiveWindowStartMs = windowStartMs;
  let effectiveWindowEndMs = windowEndMs;
  for (const entry of pinnedEntries) {
    if (entry.startMs < effectiveWindowStartMs) effectiveWindowStartMs = entry.startMs;
    if (entry.endMs > effectiveWindowEndMs) effectiveWindowEndMs = entry.endMs;
  }
  const windowExpanded =
    effectiveWindowStartMs < windowStartMs || effectiveWindowEndMs > windowEndMs;
  if (windowExpanded) {
    assumptions.push("Rentang diperluas mengikuti jadwal yang kamu pilih");
  }
  const effectiveWindow: PlanningWindow = {
    start_at: toIsoUtc(effectiveWindowStartMs),
    end_at: toIsoUtc(effectiveWindowEndMs),
    timezone: input.window.timezone
  };

  // Collect hard commitments separately from preserved sessions so Tier 3 priority overrides can inspect lower-priority preserved blocks.
  const hardCommitmentIntervals: IntervalMs[] = [];
  for (const commitment of input.commitments) {
    const cStart = DateTime.fromISO(commitment.start_at, { setZone: true });
    const cEnd = DateTime.fromISO(commitment.end_at, { setZone: true });
    if (cStart.isValid && cEnd.isValid && cEnd.toMillis() > cStart.toMillis()) {
      hardCommitmentIntervals.push({ startMs: cStart.toUTC().toMillis(), endMs: cEnd.toUTC().toMillis() });
    }
  }
  const preservedWithPriority: Array<{
    session: PlanSession;
    startMs: number;
    endMs: number;
    priority: Priority;
  }> = [];
  for (const session of input.preserved_sessions ?? []) {
    const startMs = parseIsoUtcMs(session.start_at, "preserved_session.start_at");
    const endMs = parseIsoUtcMs(session.end_at, "preserved_session.end_at");
    if (endMs > startMs) {
      preservedWithPriority.push({
        session,
        startMs,
        endMs,
        priority: input.preserved_session_priorities?.[session.task_id] ?? "medium"
      });
    }
  }
  const commitmentIntervals: IntervalMs[] = [
    ...hardCommitmentIntervals,
    ...preservedWithPriority.map((p) => ({ startMs: p.startMs, endMs: p.endMs }))
  ];

  // Place pinned sessions first at their exact start_at and report the same conflicts the validator enforces.
  const sessions: PlanSession[] = [];
  const placedPinnedIntervals: IntervalMs[] = [];
  const pinnedBlockedIntervals: IntervalMs[] = [];
  const pinnedAwakeSlots = input.availability
    ? expandAwakeSlots(
        effectiveWindowStartMs,
        effectiveWindowEndMs,
        input.window.timezone,
        input.availability
      )
    : null;

  for (const entry of pinnedEntries) {
    const overlapsCommitment = commitmentIntervals.some(
      (interval) => entry.startMs < interval.endMs && entry.endMs > interval.startMs
    );
    const overlapsPinned = placedPinnedIntervals.some(
      (interval) => entry.startMs < interval.endMs && entry.endMs > interval.startMs
    );
    const breaksPinnedGap = placedPinnedIntervals.some((interval) => {
      if (entry.startMs < interval.endMs && entry.endMs > interval.startMs) return false;
      const gapMs = Math.max(interval.startMs - entry.endMs, entry.startMs - interval.endMs);
      return gapMs < breakMs;
    });
    const outsideAwakeSlots =
      pinnedAwakeSlots !== null &&
      !pinnedAwakeSlots.some(
        (slot) => entry.startMs >= slot.startMs && entry.endMs <= slot.endMs
      );
    if (overlapsCommitment || overlapsPinned || breaksPinnedGap || outsideAwakeSlots) {
      conflicts.push({
        code: "PINNED_CONFLICT",
        message: outsideAwakeSlots
          ? `Sesi "${entry.item.title}" pada jadwal pilihanmu berada di luar jam aktif/availability.`
          : breaksPinnedGap
            ? `Sesi "${entry.item.title}" pada jadwal pilihanmu terlalu berdekatan dengan sesi lain yang sudah terjadwal.`
            : `Sesi "${entry.item.title}" pada jadwal pilihanmu bertabrakan dengan commitment atau sesi lain yang sudah terjadwal.`,
        task_id: entry.item.task.id,
        preparation_step_id: entry.item.step?.id ?? null,
        severity: "warning",
        details: {
          start_at: toIsoUtc(entry.startMs),
          end_at: toIsoUtc(entry.endMs),
          overlaps_commitment: overlapsCommitment,
          overlaps_pinned: overlapsPinned,
          breaks_pinned_gap: breaksPinnedGap,
          outside_awake_slots: outsideAwakeSlots
        }
      });
    }

    placedPinnedIntervals.push({ startMs: entry.startMs, endMs: entry.endMs });
    pinnedBlockedIntervals.push({
      startMs: entry.startMs - breakMs,
      endMs: entry.endMs + breakMs
    });

    sessions.push({
      id: `ses_pin_${entry.item.task.id}${entry.item.step ? `_${entry.item.step.id}` : ""}_1`,
      task_id: entry.item.task.id,
      preparation_step_id: entry.item.step?.id ?? null,
      title: entry.item.title,
      start_at: toIsoUtc(entry.startMs),
      end_at: toIsoUtc(entry.endMs),
      duration_minutes: entry.item.durationMinutes,
      chunk_index: 1,
      chunk_count: 1,
      energy_requirement: entry.item.energyRequirement,
      reason: "Dijadwalkan sesuai pilihan waktu manual kamu"
    });
  }

  const unscheduledItems: WorkItem[] = [];
  const earliestAllowedMs = nowMs + policy.min_lead_time_minutes * 60_000;
  const effectiveStartMs = Math.max(effectiveWindowStartMs, earliestAllowedMs);
  const effectiveWindowMinutes = Math.floor((effectiveWindowEndMs - effectiveStartMs) / 60_000);
  const rawWindowMinutes = Math.floor((effectiveWindowEndMs - effectiveWindowStartMs) / 60_000);

  if (unpinnedWorkItems.length > 0 && effectiveWindowMinutes < policy.min_session_minutes) {
    conflicts.push({
      code: "WINDOW_TOO_SHORT",
      message: `Rentang waktu tersedia (${Math.max(0, effectiveWindowMinutes)} menit) lebih pendek dari durasi sesi minimum (${policy.min_session_minutes} menit).`,
      task_id: null,
      preparation_step_id: null,
      severity: "blocking",
      details: {
        available_minutes: Math.max(0, effectiveWindowMinutes),
        raw_window_minutes: rawWindowMinutes,
        min_session_minutes: policy.min_session_minutes
      }
    });
    pushAlternative({
      action: "extend_window",
      label: "Perpanjang rentang waktu",
      description: `Perpanjang akhir rentang minimal ${policy.min_session_minutes} menit agar sesi valid dapat dijadwalkan.`,
      details: { required_min_minutes: policy.min_session_minutes }
    });
    pushAlternative({
      action: "reduce_min_session",
      label: "Kurangi durasi sesi minimum",
      description: "Sesuaikan kebijakan durasi sesi minimum bila ingin sesi lebih singkat.",
      details: { current_min_session_minutes: policy.min_session_minutes }
    });

    if (sessions.length === 0) {
      const planHash = computePlanHash({
        task_ids: input.tasks.map((t) => t.id),
        preparation_steps: input.preparation_steps,
        sessions: [],
        window: effectiveWindow,
        current_energy: effectiveEnergy,
        policy,
        expected_context_version: input.expected_context_version
      });

      return {
        window: effectiveWindow,
        sessions: [],
        reasons,
        assumptions,
        conflicts,
        alternatives,
        diff: {
          before: toDiffEntries(input.previous_sessions ?? []),
          after: []
        },
        plan_hash: planHash,
        expires_at: expiresAt
      };
    }

    unscheduledItems.push(...unpinnedWorkItems);
  } else if (unpinnedWorkItems.length > 0) {
    // Tier 1: user weekly_windows (if configured)
    // Tier 2: empty awake calendar slots outside weekly_windows
    // Tier 3: awake calendar slots currently occupied only by lower-priority preserved_sessions
    const blockedIntervals = [...commitmentIntervals, ...pinnedBlockedIntervals];
    const hasConfiguredAvailability = Boolean(
      input.availability && input.availability.weekly_windows.length > 0
    );

    let awakeOrWindowBase: IntervalMs[];
    let preferredFreeSlots: IntervalMs[];
    let fallbackFreeSlots: IntervalMs[];
    let hadBaseSlots = false;

    if (hasConfiguredAvailability && input.availability) {
      const awakeBase = expandAwakeSlots(
        effectiveStartMs,
        effectiveWindowEndMs,
        input.window.timezone,
        input.availability
      );
      awakeOrWindowBase = awakeBase;
      const preferredBase = intersectIntervals(
        expandAvailabilitySlots(
          effectiveStartMs,
          effectiveWindowEndMs,
          input.window.timezone,
          input.availability
        ),
        awakeBase
      );
      const fallbackBase = subtractIntervals(awakeBase, preferredBase);
      hadBaseSlots = awakeBase.some(
        (slot) => Math.floor((slot.endMs - slot.startMs) / 60_000) >= policy.min_session_minutes
      );
      preferredFreeSlots = subtractIntervals(preferredBase, blockedIntervals).filter(
        (slot) => Math.floor((slot.endMs - slot.startMs) / 60_000) >= policy.min_session_minutes
      );
      fallbackFreeSlots = subtractIntervals(fallbackBase, blockedIntervals).filter(
        (slot) => Math.floor((slot.endMs - slot.startMs) / 60_000) >= policy.min_session_minutes
      );
    } else {
      const baseSlots = input.availability
        ? expandAwakeSlots(
            effectiveStartMs,
            effectiveWindowEndMs,
            input.window.timezone,
            input.availability
          )
        : [{ startMs: effectiveStartMs, endMs: effectiveWindowEndMs }];
      awakeOrWindowBase = baseSlots;
      hadBaseSlots = baseSlots.some(
        (slot) => Math.floor((slot.endMs - slot.startMs) / 60_000) >= policy.min_session_minutes
      );
      if (!hasConfiguredAvailability) {
        assumptions.push(
          "Jadwal availability mingguan belum diatur; menggunakan rentang waktu eksplisit yang dipilih."
        );
      }
      preferredFreeSlots = subtractIntervals(baseSlots, blockedIntervals).filter(
        (slot) => Math.floor((slot.endMs - slot.startMs) / 60_000) >= policy.min_session_minutes
      );
      fallbackFreeSlots = [];
    }

    const hasOverridablePreserved = unpinnedWorkItems.some((item) =>
      preservedWithPriority.some(
        (preserved) => PRIORITY_RANK[item.task.priority] > PRIORITY_RANK[preserved.priority]
      )
    );

    if (preferredFreeSlots.length === 0 && fallbackFreeSlots.length === 0 && !hasOverridablePreserved) {
      conflicts.push({
        code: hadBaseSlots ? "COMMITMENT_CONFLICT" : "NO_AVAILABLE_SLOTS",
        message: hadBaseSlots
          ? "Seluruh slot pada rentang ini terpotong commitment sehingga tidak cukup untuk sesi minimum."
          : "Tidak ada slot kosong yang memenuhi durasi sesi minimum pada rentang ini.",
        task_id: null,
        preparation_step_id: null,
        severity: "blocking",
        details: { min_session_minutes: policy.min_session_minutes }
      });
      pushAlternative({
        action: "extend_window",
        label: "Pilih rentang waktu lain",
        description: "Pindahkan atau perpanjang rentang waktu di luar commitment yang ada.",
        details: {}
      });
      pushAlternative({
        action: "add_availability",
        label: "Perbarui availability mingguan",
        description: "Tambahkan slot availability agar planner memiliki ruang penjadwalan.",
        details: {}
      });

      if (sessions.length === 0) {
        const planHash = computePlanHash({
          task_ids: input.tasks.map((t) => t.id),
          preparation_steps: input.preparation_steps,
          sessions: [],
          window: effectiveWindow,
          current_energy: effectiveEnergy,
          policy,
          expected_context_version: input.expected_context_version
        });

        return {
          window: effectiveWindow,
          sessions: [],
          reasons,
          assumptions,
          conflicts,
          alternatives,
          diff: {
            before: toDiffEntries(input.previous_sessions ?? []),
            after: []
          },
          plan_hash: planHash,
          expires_at: expiresAt
        };
      }

      unscheduledItems.push(...unpinnedWorkItems);
    } else {
      // Allocate unpinned sessions deterministically: preferred routine slots first, then empty awake calendar slots.
      const distribution: PlanDistributionMode = input.distribution ?? "auto";
      const remainingPreferred = splitSlotsAtLocalMidnight(
        preferredFreeSlots,
        input.window.timezone
      ).map((slot) => ({ ...slot }));
      const remainingFallback = splitSlotsAtLocalMidnight(
        fallbackFreeSlots,
        input.window.timezone
      ).map((slot) => ({ ...slot }));

      const allCandidateSlots = [...remainingPreferred, ...remainingFallback];
      const availableDayKeys = Array.from(
        new Set(allCandidateSlots.map((slot) => getLocalDayKey(slot.startMs, input.window.timezone)))
      ).sort();

      const tightDeadlineTaskIds = new Set<string>();
      const taskTotalMinutesMap = new Map<string, number>();
      const taskWorkItemsMap = new Map<string, WorkItem[]>();
      for (const item of unpinnedWorkItems) {
        taskTotalMinutesMap.set(
          item.task.id,
          (taskTotalMinutesMap.get(item.task.id) ?? 0) + item.durationMinutes
        );
        const list = taskWorkItemsMap.get(item.task.id) ?? [];
        list.push(item);
        taskWorkItemsMap.set(item.task.id, list);
        if (
          item.deadlineMs !== null &&
          !item.isOverdue &&
          item.deadlineMs - effectiveStartMs <= 24 * 60 * 60 * 1000
        ) {
          tightDeadlineTaskIds.add(item.task.id);
        }
      }

      const dayHasUsableSlot = (slots: readonly IntervalMs[], dayKey: string, deadlineMs: number | null) =>
        slots.some((slot) => {
          if (getLocalDayKey(slot.startMs, input.window.timezone) !== dayKey) return false;
          const effectiveEnd = deadlineMs !== null ? Math.min(slot.endMs, deadlineMs) : slot.endMs;
          return Math.floor((effectiveEnd - slot.startMs) / 60_000) >= policy.min_session_minutes;
        });

      const countPreferredMinutesBefore = (deadlineMs: number | null) =>
        remainingPreferred.reduce((sum, slot) => {
          const effectiveEnd = deadlineMs !== null ? Math.min(slot.endMs, deadlineMs) : slot.endMs;
          const mins = Math.floor((effectiveEnd - slot.startMs) / 60_000);
          return mins >= policy.min_session_minutes ? sum + mins : sum;
        }, 0);

      // Decide per-item target day key when multi-day distribution applies
      const targetDayByItem = new Map<WorkItem, string>();
      const spreadTaskIds = new Set<string>();
      const taskNeedsFallbackSpread = new Set<string>();
      let anyTaskSpread = false;
      let anyAutoKeptSameDay = false;

      for (const [taskId, items] of taskWorkItemsMap.entries()) {
        if (items.length < 2 || availableDayKeys.length < 2) continue;
        const isTight = tightDeadlineTaskIds.has(taskId);
        const firstItem = items[0]!;
        if (firstItem.isOverdue) continue;

        const totalMinutes = taskTotalMinutesMap.get(taskId) ?? 0;
        const shouldSpread =
          distribution === "spread_days"
            ? true
            : distribution === "auto"
              ? !isTight && totalMinutes > 60
              : false;

        if (!shouldSpread) {
          if (distribution === "auto" && !isTight) {
            anyAutoKeptSameDay = true;
          }
          continue;
        }

        const deadlineDayKey =
          firstItem.deadlineMs !== null
            ? getLocalDayKey(firstItem.deadlineMs, input.window.timezone)
            : null;
        const validPreferredDays = availableDayKeys.filter(
          (dayKey) =>
            (!deadlineDayKey || dayKey <= deadlineDayKey) &&
            dayHasUsableSlot(remainingPreferred, dayKey, firstItem.deadlineMs)
        );
        const validAllDays = availableDayKeys.filter(
          (dayKey) =>
            (!deadlineDayKey || dayKey <= deadlineDayKey) &&
            dayHasUsableSlot(allCandidateSlots, dayKey, firstItem.deadlineMs)
        );

        const preferredBudgetEnough =
          validPreferredDays.length >= 2 &&
          countPreferredMinutesBefore(firstItem.deadlineMs) >=
            totalMinutes + Math.max(0, items.length - 1) * policy.break_minutes;

        const chosenDays = preferredBudgetEnough ? validPreferredDays : validAllDays;
        if (!preferredBudgetEnough && validAllDays.length >= 2) {
          taskNeedsFallbackSpread.add(taskId);
        }

        if (chosenDays.length >= 2) {
          anyTaskSpread = true;
          spreadTaskIds.add(taskId);
          for (let idx = 0; idx < items.length; idx += 1) {
            const targetDay =
              chosenDays[Math.min(chosenDays.length - 1, Math.floor((idx * chosenDays.length) / items.length))]!;
            targetDayByItem.set(items[idx]!, targetDay);
          }
        }
      }

      let lastSessionEndMs: number | null = null;
      let sessionCounter = 0;
      let usedFallbackSlot = false;
      let usedPriorityOverride = false;
      const placedBlockedIntervals: IntervalMs[] = [];
      const unpinnedPlacedSessions: Array<{ item: WorkItem; startMs: number }> = [];

      const getCandidateStartInSlot = (
        slot: IntervalMs,
        durationMs: number,
        effectiveSlotEnd: number,
        isSpreadJump: boolean,
        isFallbackSlot: boolean
      ): number | null => {
        let minStart =
          lastSessionEndMs !== null ? Math.max(slot.startMs, lastSessionEndMs + breakMs) : slot.startMs;

        // When using awake calendar slots early in the morning or synthetic midnight-split slots,
        // prefer starting at 09:00 local time if it fits comfortably before effectiveSlotEnd.
        if (isFallbackSlot || (isSpreadJump && !hasConfiguredAvailability)) {
          const slotLocal = DateTime.fromMillis(slot.startMs, { zone: input.window.timezone });
          if (
            (isFallbackSlot && slotLocal.hour < 9) ||
            (isSpreadJump && !hasConfiguredAvailability && slotLocal.hour === 0 && slotLocal.minute === 0)
          ) {
            const preferredStart = slotLocal
              .set({ hour: 9, minute: 0, second: 0, millisecond: 0 })
              .toUTC()
              .toMillis();
            if (preferredStart > minStart && preferredStart + durationMs <= effectiveSlotEnd) {
              minStart = preferredStart;
            }
          }
        }

        return minStart + durationMs <= effectiveSlotEnd ? minStart : null;
      };

      const searchPriorityOverrideTier = (
        item: WorkItem,
        durationMs: number,
        targetDayKey: string | undefined,
        chunkIndex: number,
        respectDeadline: boolean
      ): {
        tier: "priority_override";
        slotIdx: number;
        sessionStartMs: number;
        matchedSpreadDay: boolean;
      } | null => {
        const itemRank = PRIORITY_RANK[item.task.priority];
        const lowerPreserved = preservedWithPriority.filter(
          (p) => itemRank > PRIORITY_RANK[p.priority]
        );
        if (lowerPreserved.length === 0) return null;

        const deadlineLimit =
          respectDeadline && item.deadlineMs !== null && !item.isOverdue
            ? item.deadlineMs
            : Number.POSITIVE_INFINITY;

        // Prefer stacking "low" priority sessions first before touching "medium"
        const minRanksToBlock = itemRank > 2 ? [2, itemRank] : [itemRank];
        for (const minBlockedRank of minRanksToBlock) {
          const higherOrEqualPreserved: IntervalMs[] = preservedWithPriority
            .filter((p) => PRIORITY_RANK[p.priority] >= minBlockedRank)
            .map((p) => ({ startMs: p.startMs, endMs: p.endMs }));

          const overrideSlotsRaw = subtractIntervals(awakeOrWindowBase, [
            ...hardCommitmentIntervals,
            ...pinnedBlockedIntervals,
            ...placedBlockedIntervals,
            ...higherOrEqualPreserved
          ]).filter((slot) => Math.floor((slot.endMs - slot.startMs) / 60_000) >= policy.min_session_minutes);

          const overrideSlots = splitSlotsAtLocalMidnight(
            overrideSlotsRaw,
            input.window.timezone
          );

          const tryOverridePass = (dayPredicate: (dayKey: string) => boolean) => {
            for (const slot of overrideSlots) {
              const slotDay = getLocalDayKey(slot.startMs, input.window.timezone);
              if (!dayPredicate(slotDay)) continue;
              const limitEnd = Math.min(slot.endMs, deadlineLimit);
              const candidateStart = getCandidateStartInSlot(slot, durationMs, limitEnd, false, true);
              if (candidateStart !== null) {
                return {
                  tier: "priority_override" as const,
                  slotIdx: -1,
                  sessionStartMs: candidateStart,
                  matchedSpreadDay: Boolean(targetDayKey && slotDay === targetDayKey)
                };
              }
            }
            return null;
          };

          if (targetDayKey && chunkIndex === 0) {
            const exact = tryOverridePass((d) => d === targetDayKey);
            if (exact) return exact;
            const later = tryOverridePass((d) => d > targetDayKey);
            if (later) return later;
          } else if (targetDayKey && chunkIndex > 0) {
            const sameOrLater = tryOverridePass((d) => d >= targetDayKey);
            if (sameOrLater) return sameOrLater;
          }
          const anySlot = tryOverridePass(() => true);
          if (anySlot) return anySlot;
        }

        return null;
      };

      const findSlotForChunk = (
        item: WorkItem,
        durationMs: number,
        targetDayKey: string | undefined,
        chunkIndex: number
      ): {
        tier: "preferred" | "fallback" | "priority_override";
        slotIdx: number;
        sessionStartMs: number;
        matchedSpreadDay: boolean;
      } | null => {
        const enforceDeadline = item.deadlineMs !== null && !item.isOverdue;
        const deadlineLimit = enforceDeadline ? item.deadlineMs! : Number.POSITIVE_INFINITY;
        const allowDayFallback = taskNeedsFallbackSpread.has(item.task.id);

        const searchPass = (
          tier: "preferred" | "fallback",
          dayPredicate: (dayKey: string) => boolean,
          respectDeadline: boolean,
          spreadHint: boolean
        ) => {
          const slots = tier === "fallback" ? remainingFallback : remainingPreferred;
          for (let slotIdx = 0; slotIdx < slots.length; slotIdx += 1) {
            const slot = slots[slotIdx]!;
            const slotDay = getLocalDayKey(slot.startMs, input.window.timezone);
            if (!dayPredicate(slotDay)) continue;
            const limitEnd = respectDeadline ? Math.min(slot.endMs, deadlineLimit) : slot.endMs;
            const candidateStart = getCandidateStartInSlot(
              slot,
              durationMs,
              limitEnd,
              spreadHint,
              tier === "fallback"
            );
            if (candidateStart !== null) {
              return {
                tier,
                slotIdx,
                sessionStartMs: candidateStart,
                matchedSpreadDay: Boolean(targetDayKey && slotDay === targetDayKey)
              };
            }
          }
          return null;
        };

        const searchTier = (tier: "preferred" | "fallback", respectDeadline: boolean) => {
          if (targetDayKey && chunkIndex === 0) {
            const exact = searchPass(tier, (dayKey) => dayKey === targetDayKey, respectDeadline, true);
            if (exact) return exact;

            const later = searchPass(tier, (dayKey) => dayKey > targetDayKey, respectDeadline, true);
            if (later) return later;
          } else if (targetDayKey && chunkIndex > 0) {
            const sameOrLater = searchPass(
              tier,
              (dayKey) => dayKey >= targetDayKey,
              respectDeadline,
              false
            );
            if (sameOrLater) return sameOrLater;
          }
          return searchPass(tier, () => true, respectDeadline, false);
        };

        if (allowDayFallback && targetDayKey && enforceDeadline) {
          // Task needs empty calendar hours across spread days: honor target day (preferred -> fallback on that day)
          // before jumping to later days so steps do not miss deadlines waiting for a later preferred window.
          const exactPref = searchPass("preferred", (d) => d === targetDayKey, true, true);
          if (exactPref) return exactPref;
          const exactFallback = searchPass("fallback", (d) => d === targetDayKey, true, true);
          if (exactFallback) return exactFallback;
        }

        if (enforceDeadline) {
          const prefBefore = searchTier("preferred", true);
          if (prefBefore) return prefBefore;
          const fallbackBefore = searchTier("fallback", true);
          if (fallbackBefore) return fallbackBefore;
          const overrideBefore = searchPriorityOverrideTier(
            item,
            durationMs,
            targetDayKey,
            chunkIndex,
            true
          );
          if (overrideBefore) return overrideBefore;
        }

        const prefAny = searchTier("preferred", false);
        if (prefAny) return prefAny;
        const fallbackAny = searchTier("fallback", false);
        if (fallbackAny) return fallbackAny;
        return searchPriorityOverrideTier(item, durationMs, targetDayKey, chunkIndex, false);
      };

      for (const item of unpinnedWorkItems) {
        const chunks = splitIntoChunks(
          item.durationMinutes,
          policy.min_session_minutes,
          effectiveMaxSession
        );
        const chunkCount = chunks.length;
        const targetDayKey = targetDayByItem.get(item);

        // Snapshot item-scoped state so a failed chunk leaves no partial sessions behind.
        const sessionsStart = sessions.length;
        const blockedStart = placedBlockedIntervals.length;
        const placedStart = unpinnedPlacedSessions.length;
        const conflictsStart = conflicts.length;
        const counterStart = sessionCounter;
        const lastEndStart: number | null = lastSessionEndMs;
        const usedFallbackStart: boolean = usedFallbackSlot;
        const usedPriorityStart: boolean = usedPriorityOverride;
        const slotRestores: Array<{ slot: IntervalMs; startMs: number }> = [];
        let itemFailed = chunks.length === 0;
        for (let chunkIdx = 0; chunkIdx < chunkCount; chunkIdx++) {
          const durationMin = chunks[chunkIdx]!;
          const durationMs = durationMin * 60_000;

          const match = findSlotForChunk(item, durationMs, targetDayKey, chunkIdx);
          if (!match) {
            itemFailed = true;
            break;
          }

          const slot =
            match.tier === "fallback"
              ? remainingFallback[match.slotIdx]
              : match.tier === "preferred"
                ? remainingPreferred[match.slotIdx]
                : undefined;
          const sessionStartMs = match.sessionStartMs;
          const sessionEndMs = sessionStartMs + durationMs;
          sessionCounter += 1;
          if (match.tier === "fallback") {
            usedFallbackSlot = true;
          }

          let overriddenInChunk: typeof preservedWithPriority = [];
          if (match.tier === "priority_override") {
            usedPriorityOverride = true;
            overriddenInChunk = preservedWithPriority.filter(
              (p) =>
                sessionStartMs < p.endMs &&
                sessionEndMs > p.startMs &&
                PRIORITY_RANK[item.task.priority] > PRIORITY_RANK[p.priority]
            );
            conflicts.push({
              code: "PRIORITY_OVERRIDE",
              message:
                overriddenInChunk.length > 0
                  ? `"${item.title}" menumpuk slot "${overriddenInChunk.map((o) => o.session.title).join(", ")}" yang berprioritas lebih rendah agar selesai sebelum tenggat.`
                  : `"${item.title}" ditempatkan dengan menumpuk jadwal prioritas lebih rendah agar selesai sebelum tenggat.`,
              task_id: item.task.id,
              preparation_step_id: item.step?.id ?? null,
              severity: "warning",
              details: {
                overridden_sessions: overriddenInChunk.map((o) => ({
                  session_id: o.session.id,
                  task_id: o.session.task_id,
                  title: o.session.title,
                  priority: o.priority
                }))
              }
            });
          }

          let primaryReason: string;
          if (match.tier === "priority_override") {
            primaryReason =
              "Menumpuk slot prioritas lebih rendah agar selesai sebelum tenggat.";
          } else if (match.tier === "fallback") {
            primaryReason =
              "Ditempatkan di slot kalender kosong karena jam rutin sudah penuh.";
          } else if (item.isOverdue) {
            primaryReason = "Diprioritaskan segera karena sudah melewati tenggat.";
          } else if (tightDeadlineTaskIds.has(item.task.id)) {
            primaryReason =
              "Diprioritaskan selesai lebih awal karena tenggat kurang dari 24 jam.";
          } else if (match.matchedSpreadDay) {
            primaryReason = "Dicicil bertahap pada hari berbeda sebelum tenggat.";
          } else if (item.deadlineMs !== null) {
            primaryReason = "Dijadwalkan sebelum tenggat waktu.";
          } else {
            primaryReason = "Dijadwalkan sesuai urutan prioritas kegiatan.";
          }

          const finalReason =
            chunkCount > 1
              ? `${primaryReason.replace(/\.$/, "")} (bagian ${chunkIdx + 1}/${chunkCount}).`
              : primaryReason;

          sessions.push({
            id: `ses_${sessionCounter}_${item.task.id}${item.step ? `_${item.step.id}` : ""}_${chunkIdx + 1}`,
            task_id: item.task.id,
            preparation_step_id: item.step?.id ?? null,
            title: chunkCount > 1 ? `${item.title} (${chunkIdx + 1}/${chunkCount})` : item.title,
            start_at: toIsoUtc(sessionStartMs),
            end_at: toIsoUtc(sessionEndMs),
            duration_minutes: durationMin,
            chunk_index: chunkIdx + 1,
            chunk_count: chunkCount,
            energy_requirement: item.energyRequirement,
            reason: finalReason
          });

          placedBlockedIntervals.push({
            startMs: sessionStartMs - breakMs,
            endMs: sessionEndMs + breakMs
          });
          unpinnedPlacedSessions.push({ item, startMs: sessionStartMs });
          lastSessionEndMs = sessionEndMs;
          if (slot) {
            slotRestores.push({ slot, startMs: slot.startMs });
            // Preserve any remaining time after sessionEndMs; earlier skipped slots stay unusable chronologically
            slot.startMs = sessionEndMs;
          }
        }

        if (itemFailed) {
          sessions.length = sessionsStart;
          placedBlockedIntervals.length = blockedStart;
          unpinnedPlacedSessions.length = placedStart;
          conflicts.length = conflictsStart;
          sessionCounter = counterStart;
          lastSessionEndMs = lastEndStart;
          usedFallbackSlot = usedFallbackStart;
          usedPriorityOverride = usedPriorityStart;
          for (let restoreIdx = slotRestores.length - 1; restoreIdx >= 0; restoreIdx -= 1) {
            const restore = slotRestores[restoreIdx]!;
            restore.slot.startMs = restore.startMs;
          }
          unscheduledItems.push(item);
        }
      }

      if (usedFallbackSlot) {
        assumptions.push(
          "Sebagian jadwal ditempatkan di slot kalender kosong pada jam bangun (di luar jam rutin pilihan) karena jam rutin sudah penuh; tetap menghindari jam tidur dan komitmen."
        );
      }
      if (usedPriorityOverride) {
        assumptions.push(
          "Sebagian jadwal prioritas lebih tinggi menumpuk slot kegiatan prioritas lebih rendah agar selesai sebelum tenggat; tinjau dan setujui bila sesuai."
        );
      }

      if (tightDeadlineTaskIds.size > 0) {
        const nowDayKey = getLocalDayKey(nowMs, input.window.timezone);
        const tightOnToday =
          unpinnedPlacedSessions.some(
            (placed) =>
              tightDeadlineTaskIds.has(placed.item.task.id) &&
              getLocalDayKey(placed.startMs, input.window.timezone) === nowDayKey
          ) || getLocalDayKey(effectiveStartMs, input.window.timezone) === nowDayKey;
        reasons.push(
          tightOnToday
            ? "Dikerjakan sekaligus hari ini karena tenggat kurang dari 24 jam."
            : "Dikerjakan sekaligus pada hari yang sama karena tenggat kurang dari 24 jam."
        );
      }

      if (anyTaskSpread) {
        if (distribution === "auto") {
          const spreadSessionDays = new Set(
            unpinnedPlacedSessions
              .filter((placed) => spreadTaskIds.has(placed.item.task.id))
              .map((placed) => getLocalDayKey(placed.startMs, input.window.timezone))
          );
          const spreadDeadlines = unpinnedWorkItems
            .filter((item) => spreadTaskIds.has(item.task.id) && item.deadlineMs !== null)
            .map((item) => item.deadlineMs!);

          if (spreadSessionDays.size >= 2) {
            if (spreadDeadlines.length > 0) {
              const minDeadlineMs = Math.min(...spreadDeadlines);
              const daysLeft = Math.max(
                1,
                Math.ceil((minDeadlineMs - effectiveStartMs) / (24 * 60 * 60 * 1000))
              );
              reasons.push(
                `Dicicil di ${spreadSessionDays.size} hari karena tenggat masih ${daysLeft} hari lagi.`
              );
            } else {
              reasons.push(
                `Dicicil di ${spreadSessionDays.size} hari agar beban kerja terbagi bertahap.`
              );
            }
          } else {
            reasons.push("Langkah dijadwalkan pada hari yang tersedia sesuai kapasitas slot.");
          }
        } else {
          reasons.push(
            "Langkah persiapan dibagi ke beberapa hari berbeda agar dapat dicicil bertahap sebelum tenggat."
          );
        }
      } else if (anyAutoKeptSameDay && distribution === "auto") {
        reasons.push(
          "Langkah dijadwalkan berurutan pada hari yang sama karena durasi ringkas atau rentang hari terbatas."
        );
      }
    }
  }

  // Sort all sessions chronologically and assign sequential deterministic IDs
  sessions.sort(
    (a, b) =>
      Date.parse(a.start_at) - Date.parse(b.start_at) ||
      Date.parse(a.end_at) - Date.parse(b.end_at) ||
      (a.task_id < b.task_id ? -1 : a.task_id > b.task_id ? 1 : 0) ||
      ((a.preparation_step_id ?? "") < (b.preparation_step_id ?? "")
        ? -1
        : (a.preparation_step_id ?? "") > (b.preparation_step_id ?? "")
          ? 1
          : 0) ||
      a.chunk_index - b.chunk_index
  );
  for (let idx = 0; idx < sessions.length; idx += 1) {
    const s = sessions[idx]!;
    s.id = `ses_${idx + 1}_${s.task_id}${s.preparation_step_id ? `_${s.preparation_step_id}` : ""}_${s.chunk_index}`;
  }

  if (sessions.length > 0) {
    reasons.push(
      `Menjadwalkan ${sessions.length} sesi dalam rentang waktu dengan jeda ${policy.break_minutes} menit antar sesi.`
    );
  }

  // Report insufficient capacity conflicts for unscheduled work
  for (const item of unscheduledItems) {
    conflicts.push({
      code: "INSUFFICIENT_CAPACITY",
      message: `Kapasitas slot tidak cukup untuk menyelesaikan "${item.title}" (${item.durationMinutes} menit).`,
      task_id: item.task.id,
      preparation_step_id: item.step?.id ?? null,
      severity: "blocking",
      details: {
        required_minutes: item.durationMinutes
      }
    });
    pushAlternative({
      action: "extend_window",
      label: "Perpanjang rentang waktu",
      description: "Tambahkan waktu tersedia agar semua langkah persiapan dapat terjadwal.",
      details: { task_id: item.task.id }
    });
    pushAlternative({
      action: "adjust_estimate",
      label: "Sesuaikan estimasi atau langkah",
      description: "Kurangi estimasi atau tunda langkah berprioritas lebih rendah.",
      details: { task_id: item.task.id }
    });
    pushAlternative({
      action: "defer_lower_priority",
      label: "Tunda tugas prioritas lebih rendah",
      description: "Fokuskan rentang waktu ini pada tugas dengan deadline paling dekat.",
      details: {}
    });
  }

  // Check deadline violations across all scheduled sessions (including pinned) and unscheduled tasks
  const sessionsByTask = new Map<string, PlanSession[]>();
  for (const session of sessions) {
    const list = sessionsByTask.get(session.task_id) ?? [];
    list.push(session);
    sessionsByTask.set(session.task_id, list);
  }

  for (const task of input.tasks) {
    if (!task.deadline) continue;
    const deadlineMs = parseIsoUtcMs(task.deadline, "task.deadline");
    const taskSessions = sessionsByTask.get(task.id) ?? [];

    const violatingSession = taskSessions.find(
      (s) => parseIsoUtcMs(s.end_at, "session.end_at") > deadlineMs
    );

    if (violatingSession) {
      conflicts.push({
        code: "DEADLINE_VIOLATION",
        message: `Sesi "${violatingSession.title}" berakhir melewati deadline (${task.deadline}).`,
        task_id: task.id,
        preparation_step_id: violatingSession.preparation_step_id,
        severity: deadlineMs <= nowMs ? "warning" : "blocking",
        details: {
          deadline: task.deadline,
          session_end_at: violatingSession.end_at
        }
      });
      pushAlternative({
        action: "extend_window",
        label: "Mulai lebih awal sebelum deadline",
        description: `Pilih rentang waktu yang selesai sebelum ${task.deadline}.`,
        details: { task_id: task.id, deadline: task.deadline }
      });
      pushAlternative({
        action: "edit_steps",
        label: "Ringkas langkah persiapan",
        description: "Kurangi atau pecah ulang langkah agar selesai sebelum deadline.",
        details: { task_id: task.id }
      });
    } else if (
      unscheduledItems.some((item) => item.task.id === task.id) &&
      deadlineMs <= effectiveWindowEndMs
    ) {
      conflicts.push({
        code: "DEADLINE_VIOLATION",
        message: `Tugas "${task.title}" belum dapat diselesaikan sebelum deadline (${task.deadline}).`,
        task_id: task.id,
        preparation_step_id: null,
        severity: deadlineMs <= nowMs ? "warning" : "blocking",
        details: {
          deadline: task.deadline
        }
      });
    }
  }

  const planHash = computePlanHash({
    task_ids: input.tasks.map((t) => t.id),
    preparation_steps: input.preparation_steps,
    sessions,
    window: effectiveWindow,
    current_energy: effectiveEnergy,
    policy,
    expected_context_version: input.expected_context_version
  });

  return {
    window: effectiveWindow,
    sessions,
    reasons,
    assumptions,
    conflicts,
    alternatives,
    diff: {
      before: toDiffEntries(input.previous_sessions ?? []),
      after: toDiffEntries(sessions)
    },
    plan_hash: planHash,
    expires_at: expiresAt
  };
}
