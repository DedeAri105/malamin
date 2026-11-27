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
  Priority
} from "./contracts";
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
  energy_requirement: Energy;
};

export type PlannerInput = {
  tasks: readonly PlannerTaskInput[];
  preparation_steps: readonly PlanDraftInputStep[];
  window: PlanningWindow;
  current_energy: Energy;
  distribution?: PlanDistributionMode;
  commitments: readonly ResolverCommitment[];
  availability: ResolverAvailability | null;
  expected_context_version: number;
  policy: PlannerPolicy;
  now: string;
  draft_ttl_minutes: number;
  previous_sessions?: readonly PlanSession[];
  preserved_sessions?: readonly PlanSession[];
};

export type PlannerOutput = {
  sessions: PlanSession[];
  reasons: string[];
  assumptions: string[];
  conflicts: PlanConflict[];
  alternatives: PlanAlternative[];
  diff: PlanDiff;
  plan_hash: string;
  expires_at: string;
};

type IntervalMs = { startMs: number; endMs: number };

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

const ENERGY_RANK: Record<Energy, number> = {
  low: 1,
  medium: 2,
  high: 3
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

function subtractIntervals(base: IntervalMs[], subtract: IntervalMs[]): IntervalMs[] {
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

function expandAvailabilitySlots(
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

function splitIntoChunks(
  totalMinutes: number,
  minSession: number,
  maxSession: number
): number[] {
  if (totalMinutes <= maxSession) {
    return [Math.max(totalMinutes, minSession)];
  }
  const chunkCount = Math.ceil(totalMinutes / maxSession);
  const baseSize = Math.floor(totalMinutes / chunkCount);
  const remainder = totalMinutes - baseSize * chunkCount;
  const chunks: number[] = [];

  for (let i = 0; i < chunkCount; i++) {
    const size = baseSize + (i < remainder ? 1 : 0);
    chunks.push(Math.max(size, minSession));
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

  // Effective start respects min_lead_time_minutes when now is inside/near the window
  const earliestAllowedMs = nowMs + policy.min_lead_time_minutes * 60_000;
  const effectiveStartMs = Math.max(windowStartMs, earliestAllowedMs);
  const effectiveWindowMinutes = Math.floor((windowEndMs - effectiveStartMs) / 60_000);
  const rawWindowMinutes = Math.floor((windowEndMs - windowStartMs) / 60_000);

  if (effectiveWindowMinutes < policy.min_session_minutes) {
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

    const planHash = computePlanHash({
      task_ids: input.tasks.map((t) => t.id),
      preparation_steps: input.preparation_steps,
      sessions: [],
      window: input.window,
      current_energy: input.current_energy,
      policy,
      expected_context_version: input.expected_context_version
    });

    return {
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

  // Build candidate free slots from availability (if configured) and subtract commitments
  let baseSlots: IntervalMs[];
  if (input.availability && input.availability.weekly_windows.length > 0) {
    baseSlots = expandAvailabilitySlots(
      effectiveStartMs,
      windowEndMs,
      input.window.timezone,
      input.availability
    );
    if (baseSlots.length === 0) {
      assumptions.push("Tidak ada slot availability mingguan pada rentang waktu yang dipilih.");
    }
  } else {
    baseSlots = [{ startMs: effectiveStartMs, endMs: windowEndMs }];
    assumptions.push(
      "Jadwal availability mingguan belum diatur; menggunakan rentang waktu eksplisit yang dipilih."
    );
  }

  const commitmentIntervals: IntervalMs[] = [];
  for (const commitment of input.commitments) {
    const cStart = DateTime.fromISO(commitment.start_at, { setZone: true });
    const cEnd = DateTime.fromISO(commitment.end_at, { setZone: true });
    if (cStart.isValid && cEnd.isValid && cEnd.toMillis() > cStart.toMillis()) {
      commitmentIntervals.push({ startMs: cStart.toUTC().toMillis(), endMs: cEnd.toUTC().toMillis() });
    }
  }
  for (const session of input.preserved_sessions ?? []) {
    const startMs = parseIsoUtcMs(session.start_at, "preserved_session.start_at");
    const endMs = parseIsoUtcMs(session.end_at, "preserved_session.end_at");
    if (endMs > startMs) {
      commitmentIntervals.push({ startMs, endMs });
    }
  }

  const freeSlots = subtractIntervals(baseSlots, commitmentIntervals).filter(
    (slot) => Math.floor((slot.endMs - slot.startMs) / 60_000) >= policy.min_session_minutes
  );

  if (freeSlots.length === 0) {
    const hadBaseSlots = baseSlots.some(
      (slot) => Math.floor((slot.endMs - slot.startMs) / 60_000) >= policy.min_session_minutes
    );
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

    const planHash = computePlanHash({
      task_ids: input.tasks.map((t) => t.id),
      preparation_steps: input.preparation_steps,
      sessions: [],
      window: input.window,
      current_energy: input.current_energy,
      policy,
      expected_context_version: input.expected_context_version
    });

    return {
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

  // Group preparation steps by task_id
  const stepsByTask = new Map<string, PlanDraftInputStep[]>();
  for (const step of input.preparation_steps) {
    const list = stepsByTask.get(step.task_id) ?? [];
    list.push(step);
    stepsByTask.set(step.task_id, list);
  }
  for (const list of stepsByTask.values()) {
    list.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  // Low energy adjustment
  const isLowEnergy = input.current_energy === "low";
  const effectiveMaxSession = isLowEnergy
    ? Math.max(
        policy.min_session_minutes,
        Math.min(policy.max_session_minutes, Math.max(30, Math.floor(policy.max_session_minutes * 0.6)))
      )
    : policy.max_session_minutes;

  if (isLowEnergy) {
    reasons.push(
      `Energi rendah terdeteksi: beban kognitif diturunkan dengan batas sesi maksimum ${effectiveMaxSession} menit dan memprioritaskan langkah berbeban lebih ringan terlebih dahulu.`
    );
  }

  // Build work items per task
  const taskMap = new Map<string, PlannerTaskInput>();
  for (const task of input.tasks) {
    taskMap.set(task.id, task);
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
        workItems.push({
          task,
          step,
          title: `${task.title}: ${step.title}`,
          durationMinutes: duration,
          order: step.order,
          energyRequirement: step.energy_requirement,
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
        energyRequirement: task.energy_requirement,
        deadlineMs,
        isOverdue
      });
    }
  }

  // Order work items deterministically
  // Note: For items belonging to the SAME task with preparation steps, step `order` must be respected.
  // First sort tasks by priority/deadline/energy, then flatten preserving step order within a task.
  const taskOrderMap = new Map<string, number>();
  const sortedTasks = [...input.tasks].sort((a, b) => {
    const aDeadline = a.deadline ? parseIsoUtcMs(a.deadline, "task.deadline") : null;
    const bDeadline = b.deadline ? parseIsoUtcMs(b.deadline, "task.deadline") : null;
    const aOverdue = aDeadline !== null && aDeadline <= nowMs;
    const bOverdue = bDeadline !== null && bDeadline <= nowMs;

    if (aOverdue !== bOverdue) return aOverdue ? -1 : 1;

    if (isLowEnergy) {
      // When energy is low, prefer lower cognitive load (lower energy requirement & smaller duration)
      // unless one task is overdue
      const aSteps = stepsByTask.get(a.id);
      const bSteps = stepsByTask.get(b.id);
      const aEnergy = aSteps && aSteps.length > 0 ? ENERGY_RANK[aSteps[0]!.energy_requirement] : ENERGY_RANK[a.energy_requirement];
      const bEnergy = bSteps && bSteps.length > 0 ? ENERGY_RANK[bSteps[0]!.energy_requirement] : ENERGY_RANK[b.energy_requirement];
      if (aEnergy !== bEnergy) return aEnergy - bEnergy;

      const aDur = aSteps && aSteps.length > 0 ? aSteps[0]!.estimated_minutes : (a.estimate_minutes ?? 45);
      const bDur = bSteps && bSteps.length > 0 ? bSteps[0]!.estimated_minutes : (b.estimate_minutes ?? 45);
      if (aDur !== bDur) return aDur - bDur;
    }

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

  // Allocate sessions deterministically into feasible free slots with break_minutes between sessions
  const breakMs = policy.break_minutes * 60_000;
  const distribution: PlanDistributionMode = input.distribution ?? "same_day";
  const hasConfiguredAvailability = Boolean(
    input.availability && input.availability.weekly_windows.length > 0
  );
  const splitFreeSlots =
    distribution === "same_day"
      ? freeSlots
      : splitSlotsAtLocalMidnight(freeSlots, input.window.timezone);
  const remainingSlots = splitFreeSlots.map((slot) => ({ ...slot }));
  const availableDayKeys = Array.from(
    new Set(remainingSlots.map((slot) => getLocalDayKey(slot.startMs, input.window.timezone)))
  ).sort();

  const tightDeadlineTaskIds = new Set<string>();
  const taskTotalMinutesMap = new Map<string, number>();
  const taskWorkItemsMap = new Map<string, WorkItem[]>();
  for (const item of workItems) {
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

  if (tightDeadlineTaskIds.size > 0) {
    reasons.push(
      "Tenggat waktu dekat (kurang dari 24 jam): langkah diprioritaskan langsung pada hari yang sama agar selesai sebelum tenggat."
    );
  }

  // Decide per-item target day key when multi-day distribution applies
  const targetDayByItem = new Map<WorkItem, string>();
  const spreadCandidateDaysByItem = new Map<WorkItem, string[]>();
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
    const validDays = availableDayKeys.filter((dayKey) => {
      if (deadlineDayKey && dayKey > deadlineDayKey) return false;
      return remainingSlots.some((slot) => {
        if (getLocalDayKey(slot.startMs, input.window.timezone) !== dayKey) return false;
        const effectiveEnd =
          firstItem.deadlineMs !== null ? Math.min(slot.endMs, firstItem.deadlineMs) : slot.endMs;
        return Math.floor((effectiveEnd - slot.startMs) / 60_000) >= policy.min_session_minutes;
      });
    });

    if (validDays.length >= 2) {
      anyTaskSpread = true;
      for (let idx = 0; idx < items.length; idx += 1) {
        const targetDay =
          validDays[Math.min(validDays.length - 1, Math.floor((idx * validDays.length) / items.length))]!;
        targetDayByItem.set(items[idx]!, targetDay);
        spreadCandidateDaysByItem.set(items[idx]!, validDays);
      }
    }
  }

  if (anyTaskSpread) {
    reasons.push(
      "Langkah persiapan dibagi ke beberapa hari berbeda agar dapat dicicil bertahap sebelum tenggat."
    );
  } else if (anyAutoKeptSameDay && distribution === "auto") {
    reasons.push(
      "Langkah dijadwalkan berurutan pada hari yang sama karena durasi ringkas atau rentang hari terbatas."
    );
  }

  const sessions: PlanSession[] = [];
  let lastSessionEndMs: number | null = null;
  let sessionCounter = 0;

  const unscheduledItems: WorkItem[] = [];

  const getCandidateStartInSlot = (
    slot: IntervalMs,
    durationMs: number,
    effectiveSlotEnd: number,
    isSpreadJump: boolean
  ): number | null => {
    let minStart =
      lastSessionEndMs !== null ? Math.max(slot.startMs, lastSessionEndMs + breakMs) : slot.startMs;

    // When availability is unset and spreading jumped to a synthetic midnight-split day starting at 00:00,
    // prefer 09:00 local time if it fits comfortably within that day's slot.
    if (isSpreadJump && !hasConfiguredAvailability) {
      const slotLocal = DateTime.fromMillis(slot.startMs, { zone: input.window.timezone });
      if (slotLocal.hour === 0 && slotLocal.minute === 0) {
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

  const findSlotForChunk = (
    item: WorkItem,
    durationMs: number,
    targetDayKey: string | undefined,
    chunkIndex: number
  ): { slotIdx: number; sessionStartMs: number; matchedSpreadDay: boolean } | null => {
    const enforceDeadline = item.deadlineMs !== null && !item.isOverdue;
    const deadlineLimit = enforceDeadline ? item.deadlineMs! : Number.POSITIVE_INFINITY;

    const searchPass = (
      dayPredicate: (dayKey: string) => boolean,
      respectDeadline: boolean,
      spreadHint: boolean
    ): { slotIdx: number; sessionStartMs: number; matchedSpreadDay: boolean } | null => {
      for (let slotIdx = 0; slotIdx < remainingSlots.length; slotIdx += 1) {
        const slot = remainingSlots[slotIdx]!;
        const slotDay = getLocalDayKey(slot.startMs, input.window.timezone);
        if (!dayPredicate(slotDay)) continue;
        const limitEnd = respectDeadline ? Math.min(slot.endMs, deadlineLimit) : slot.endMs;
        const candidateStart = getCandidateStartInSlot(
          slot,
          durationMs,
          limitEnd,
          spreadHint
        );
        if (candidateStart !== null) {
          return {
            slotIdx,
            sessionStartMs: candidateStart,
            matchedSpreadDay: Boolean(targetDayKey && slotDay === targetDayKey)
          };
        }
      }
      return null;
    };

    if (targetDayKey && chunkIndex === 0) {
      const exactDayBeforeDeadline = searchPass(
        (dayKey) => dayKey === targetDayKey,
        enforceDeadline,
        true
      );
      if (exactDayBeforeDeadline) return exactDayBeforeDeadline;

      const laterValidDays = searchPass(
        (dayKey) => dayKey > targetDayKey,
        enforceDeadline,
        true
      );
      if (laterValidDays) return laterValidDays;
    } else if (targetDayKey && chunkIndex > 0) {
      const sameOrLaterBeforeDeadline = searchPass(
        (dayKey) => dayKey >= targetDayKey,
        enforceDeadline,
        false
      );
      if (sameOrLaterBeforeDeadline) return sameOrLaterBeforeDeadline;
    }

    if (enforceDeadline) {
      const anyBeforeDeadline = searchPass(() => true, true, false);
      if (anyBeforeDeadline) return anyBeforeDeadline;
    }

    return searchPass(() => true, false, false);
  };

  for (const item of workItems) {
    const chunks = splitIntoChunks(
      item.durationMinutes,
      policy.min_session_minutes,
      effectiveMaxSession
    );
    const chunkCount = chunks.length;
    const targetDayKey = targetDayByItem.get(item);

    let itemFailed = false;
    for (let chunkIdx = 0; chunkIdx < chunkCount; chunkIdx++) {
      const durationMin = chunks[chunkIdx]!;
      const durationMs = durationMin * 60_000;

      const match = findSlotForChunk(item, durationMs, targetDayKey, chunkIdx);
      if (!match) {
        itemFailed = true;
        break;
      }

      const slot = remainingSlots[match.slotIdx]!;
      const sessionStartMs = match.sessionStartMs;
      const sessionEndMs = sessionStartMs + durationMs;
      sessionCounter += 1;

      const reasonParts: string[] = [];
      if (item.isOverdue) {
        reasonParts.push("diprioritaskan karena melewati deadline");
      } else if (tightDeadlineTaskIds.has(item.task.id)) {
        reasonParts.push("tenggat dekat (<24 jam), diprioritaskan selesai lebih awal");
      } else if (item.deadlineMs !== null) {
        reasonParts.push("dijadwalkan mendekati urutan deadline terdekat");
      } else {
        reasonParts.push(`diprioritaskan berdasarkan prioritas ${item.task.priority}`);
      }
      if (match.matchedSpreadDay) {
        reasonParts.push("dicicil terpisah pada hari yang berbeda sebelum tenggat");
      }
      if (chunkCount > 1) {
        reasonParts.push(`dipecah menjadi bagian ${chunkIdx + 1} dari ${chunkCount} sesuai batas sesi`);
      }
      if (isLowEnergy) {
        reasonParts.push("disesuaikan untuk energi rendah");
      }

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
        reason: reasonParts.join("; ")
      });

      lastSessionEndMs = sessionEndMs;
      // Preserve any remaining time after sessionEndMs; earlier skipped slots stay unusable chronologically
      slot.startMs = sessionEndMs;
    }

    if (itemFailed) {
      unscheduledItems.push(item);
    }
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

  // Check deadline violations across all scheduled sessions and unscheduled tasks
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
        severity: "blocking",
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
      deadlineMs <= windowEndMs
    ) {
      conflicts.push({
        code: "DEADLINE_VIOLATION",
        message: `Tugas "${task.title}" belum dapat diselesaikan sebelum deadline (${task.deadline}).`,
        task_id: task.id,
        preparation_step_id: null,
        severity: "blocking",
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
    window: input.window,
    current_energy: input.current_energy,
    policy,
    expected_context_version: input.expected_context_version
  });

  return {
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
