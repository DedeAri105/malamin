export interface RoutineWeeklyWindowInput {
  day: number;
  start: string;
  end: string;
}

export type RoutineValidationIssueCode = "invalid_range" | "sleep_overlap" | "slot_overlap";

export interface RoutineValidationIssue {
  day: number;
  slotIndex: number;
  code: RoutineValidationIssueCode;
  message: string;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Last representable minute of a day in the "HH:mm" schema. */
const DAY_END_MINUTES = 23 * 60 + 59;

type MinutesRange = { start: number; end: number };

type ParsedWindow = {
  input: RoutineWeeklyWindowInput;
  /** Position of this window among windows of the same day, in input order. */
  slotIndex: number;
  startMinutes: number | null;
  endMinutes: number | null;
};

function parseMinutes(value: string): number | null {
  if (typeof value !== "string" || !TIME_PATTERN.test(value)) return null;
  const [hour, minute] = value.split(":");
  return Number(hour) * 60 + Number(minute);
}

function formatMinutes(minutes: number): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/**
 * Active (non-sleep) segments of one local day, as half-open [start, end]
 * ranges where touching an endpoint is allowed:
 * - sleep crossing midnight (sleepStart > sleepEnd, e.g. 22:30–06:00):
 *   the single segment [sleepEnd, sleepStart] inside the day.
 * - sleep within the day (sleepStart < sleepEnd, e.g. 01:00–08:00):
 *   [00:00, sleepStart] and [sleepEnd, 23:59] (zero-length sides dropped).
 * - sleepStart === sleepEnd: treated as no sleep restriction for the day,
 *   matching expandAwakeSlots in planner.ts (sleep <= wake rolls to the
 *   next day, yielding a full-day awake slot).
 * Invalid sleep times yield no segment, so validation fails closed.
 */
function activeSegments(sleepStartMinutes: number | null, sleepEndMinutes: number | null): MinutesRange[] {
  if (sleepStartMinutes === null || sleepEndMinutes === null) return [];
  if (sleepStartMinutes > sleepEndMinutes) {
    return [{ start: sleepEndMinutes, end: sleepStartMinutes }];
  }
  if (sleepStartMinutes < sleepEndMinutes) {
    return [
      { start: 0, end: sleepStartMinutes },
      { start: sleepEndMinutes, end: DAY_END_MINUTES }
    ].filter((segment) => segment.end > segment.start);
  }
  return [{ start: 0, end: DAY_END_MINUTES }];
}

function isWithinActiveSegments(
  startMinutes: number,
  endMinutes: number,
  segments: readonly MinutesRange[]
): boolean {
  return segments.some(
    (segment) => startMinutes >= segment.start && endMinutes <= segment.end
  );
}

/**
 * Validates weekly routine windows against the sleep schedule and against
 * each other. Times are "HH:mm" strings (already schema-validated by
 * callers); unparseable values are reported defensively as invalid_range.
 *
 * Checks, in order per slot: invalid_range (unparseable or start >= end)
 * first — such slots take part in no further overlap check — then
 * sleep_overlap, then slot_overlap between slots of the same day.
 * `slotIndex` is the window's position among windows of the same day in
 * input order. Endpoints that merely touch (end === start of the next
 * segment/slot, start === sleepEnd, end === sleepStart) are allowed.
 */
export function validateRoutineWeeklyWindows(input: {
  sleepStart: string;
  sleepEnd: string;
  weeklyWindows: readonly RoutineWeeklyWindowInput[];
}): RoutineValidationIssue[] {
  const sleepStartMinutes = parseMinutes(input.sleepStart);
  const sleepEndMinutes = parseMinutes(input.sleepEnd);
  const segments = activeSegments(sleepStartMinutes, sleepEndMinutes);

  const perDayCount = new Map<number, number>();
  const parsed: ParsedWindow[] = input.weeklyWindows.map((window) => {
    const slotIndex = perDayCount.get(window.day) ?? 0;
    perDayCount.set(window.day, slotIndex + 1);
    return {
      input: window,
      slotIndex,
      startMinutes: parseMinutes(window.start),
      endMinutes: parseMinutes(window.end)
    };
  });

  const issues: RoutineValidationIssue[] = [];
  const rangeValid: ParsedWindow[] = [];

  for (const slot of parsed) {
    const { input: window, slotIndex, startMinutes, endMinutes } = slot;
    if (startMinutes === null || endMinutes === null) {
      issues.push({
        day: window.day,
        slotIndex,
        code: "invalid_range",
        message: `Format jam tidak valid (${window.start}–${window.end}). Gunakan format HH:mm.`
      });
      continue;
    }
    if (startMinutes >= endMinutes) {
      issues.push({
        day: window.day,
        slotIndex,
        code: "invalid_range",
        message: `Rentang jam tidak valid (${window.start}–${window.end}): mulai harus sebelum selesai.`
      });
      continue;
    }
    rangeValid.push(slot);
    if (!isWithinActiveSegments(startMinutes, endMinutes, segments)) {
      issues.push({
        day: window.day,
        slotIndex,
        code: "sleep_overlap",
        message: `Slot ${window.start}–${window.end} menabrak jam tidur (${input.sleepStart}–${input.sleepEnd}).`
      });
    }
  }

  // slot_overlap: per day, sorted by start; a slot starting before the
  // furthest end seen so far overlaps an earlier slot of that day.
  const byDay = new Map<number, ParsedWindow[]>();
  for (const slot of rangeValid) {
    const group = byDay.get(slot.input.day);
    if (group) group.push(slot);
    else byDay.set(slot.input.day, [slot]);
  }
  for (const group of byDay.values()) {
    const sorted = [...group].sort(
      (a, b) =>
        (a.startMinutes as number) - (b.startMinutes as number) ||
        (a.endMinutes as number) - (b.endMinutes as number) ||
        a.slotIndex - b.slotIndex
    );
    let maxEnd = -Infinity;
    for (const slot of sorted) {
      const startMinutes = slot.startMinutes as number;
      const endMinutes = slot.endMinutes as number;
      if (startMinutes < maxEnd) {
        issues.push({
          day: slot.input.day,
          slotIndex: slot.slotIndex,
          code: "slot_overlap",
          message: `Slot ${slot.input.start}–${slot.input.end} bertabrakan dengan slot lain di hari yang sama.`
        });
      }
      if (endMinutes > maxEnd) maxEnd = endMinutes;
    }
  }

  return issues;
}

/**
 * Suggests the next safe slot to append in a routine editor for one day
 * (`dayWindows` are that day's existing windows; their `day` is ignored).
 *
 * - No usable existing slot: the longest active segment of the day.
 *   Sleep within the day leaves two segments ([00:00, sleepStart] and
 *   [sleepEnd, 23:59]); the longest is suggested so the first slot gets
 *   the most usable time (ties go to the earlier segment). Crossing-
 *   midnight sleep has the single segment [sleepEnd, sleepStart].
 * - Otherwise: a slot starting exactly at the end of the chronologically
 *   last existing slot, with the same duration as that slot, clamped to
 *   the end of the active segment containing it. Returns null when that
 *   leaves no room, or when the last slot is not inside any active
 *   segment — the suggestion never overlaps sleep or an existing slot.
 */
export function findNextAvailableWeeklySlot(input: {
  sleepStart: string;
  sleepEnd: string;
  dayWindows: readonly RoutineWeeklyWindowInput[];
}): { start: string; end: string } | null {
  const sleepStartMinutes = parseMinutes(input.sleepStart);
  const sleepEndMinutes = parseMinutes(input.sleepEnd);
  if (sleepStartMinutes === null || sleepEndMinutes === null) return null;
  const segments = activeSegments(sleepStartMinutes, sleepEndMinutes);
  if (segments.length === 0) return null;

  const usable = input.dayWindows
    .map((window) => ({
      start: parseMinutes(window.start),
      end: parseMinutes(window.end)
    }))
    .filter(
      (slot): slot is MinutesRange =>
        slot.start !== null && slot.end !== null && slot.start < slot.end
    );

  if (usable.length === 0) {
    const longest = segments.reduce((best, segment) =>
      segment.end - segment.start > best.end - best.start ? segment : best
    );
    return { start: formatMinutes(longest.start), end: formatMinutes(longest.end) };
  }

  const last = usable.reduce((latest, slot) =>
    slot.end > latest.end || (slot.end === latest.end && slot.start > latest.start)
      ? slot
      : latest
  );
  const segment = segments.find(
    (candidate) => last.start >= candidate.start && last.end <= candidate.end
  );
  if (!segment) return null;

  const start = last.end;
  const end = Math.min(start + (last.end - last.start), segment.end);
  if (end <= start) return null;
  return { start: formatMinutes(start), end: formatMinutes(end) };
}
