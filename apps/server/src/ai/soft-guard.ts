import { expandAwakeSlots, isValidIanaZone, subtractIntervals, type IntervalMs } from "@malamin/core";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SoftGuardBlock {
  title?: string;
  start_at: string;
  end_at: string;
  kind?: "fixed" | "flexible";
}

export interface SoftGuardSleepWindow {
  /** Local clock time, e.g. "23:00". */
  start: string;
  /** Local clock time, e.g. "06:30"; may be earlier than start (crosses midnight). */
  end: string;
}

export interface SoftGuardInput {
  /** Blocks the AI wants to place. */
  candidates: readonly SoftGuardBlock[];
  timezone: string;
  sleep?: SoftGuardSleepWindow;
  /** Events that cannot move (commitments, fixed events). */
  fixedEvents?: readonly SoftGuardBlock[];
  /** Already scheduled sessions/blocks that are still active. */
  activeBlocks?: readonly SoftGuardBlock[];
  /** How far ahead to search for alternative slots. Defaults to 48 hours. */
  searchHours?: number;
  /** Maximum suggested slots returned. Defaults to 5. */
  maxSuggestions?: number;
}

export interface SoftGuardConflict {
  candidate_index: number;
  candidate_title: string;
  type: "sleep" | "fixed_event" | "active_block";
  title: string;
  overlap_start_at: string;
  overlap_end_at: string;
  message: string;
}

export interface SuggestedFreeSlot {
  start_at: string;
  end_at: string;
  minutes: number;
}

export interface SoftGuardResult {
  ok: boolean;
  conflicts: SoftGuardConflict[];
  suggested_free_slots: SuggestedFreeSlot[];
}

type LocalParts = { year: number; month: number; day: number; hour: number; minute: number };

function localParts(ms: number, timezone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date(ms));
  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const value = parts.find((part) => part.type === type)?.value;
    return value === undefined ? 0 : Number(value);
  };
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute")
  };
}

function offsetMs(ms: number, timezone: string): number {
  const parts = localParts(ms, timezone);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - ms;
}

/** Converts a local wall clock time in `timezone` to an epoch instant. */
function zonedTimeToUtc(
  date: { year: number; month: number; day: number },
  clock: { hour: number; minute: number },
  timezone: string
): number {
  const guess = Date.UTC(date.year, date.month - 1, date.day, clock.hour, clock.minute);
  let result = guess - offsetMs(guess, timezone);
  const corrected = guess - offsetMs(result, timezone);
  if (corrected !== result) result = corrected;
  return result;
}

function parseClock(value: string): { hour: number; minute: number } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) throw new Error(`Jam lokal tidak valid: ${value}`);
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function addLocalDays(
  date: { year: number; month: number; day: number },
  days: number
): { year: number; month: number; day: number } {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate()
  };
}

function sleepIntervalsAround(
  startMs: number,
  endMs: number,
  timezone: string,
  sleep: SoftGuardSleepWindow
): IntervalMs[] {
  const sleepStart = parseClock(sleep.start);
  const sleepEnd = parseClock(sleep.end);
  const startDate = localParts(startMs, timezone);
  const endDate = localParts(endMs, timezone);
  const firstDay = { year: startDate.year, month: startDate.month, day: startDate.day };
  const lastProbe = Date.UTC(endDate.year, endDate.month - 1, endDate.day);
  const firstProbe = Date.UTC(firstDay.year, firstDay.month - 1, firstDay.day);
  const dayCount = Math.ceil((lastProbe - firstProbe) / DAY_MS) + 3;

  const intervals: IntervalMs[] = [];
  for (let offset = -1; offset < dayCount; offset += 1) {
    const date = addLocalDays(firstDay, offset);
    const wake = zonedTimeToUtc(date, sleepStart, timezone);
    let sleepAt = zonedTimeToUtc(date, sleepEnd, timezone);
    if (sleepAt <= wake) {
      sleepAt = zonedTimeToUtc(addLocalDays(date, 1), sleepEnd, timezone);
    }
    if (sleepAt > startMs && wake < endMs) {
      intervals.push({ startMs: Math.max(wake, startMs), endMs: Math.min(sleepAt, endMs) });
    }
  }
  return intervals;
}

function parseBlock(block: SoftGuardBlock): { startMs: number; endMs: number } | null {
  const startMs = Date.parse(block.start_at);
  const endMs = Date.parse(block.end_at);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  return { startMs, endMs };
}

function overlap(
  candidate: IntervalMs,
  other: IntervalMs
): { startMs: number; endMs: number } | null {
  const startMs = Math.max(candidate.startMs, other.startMs);
  const endMs = Math.min(candidate.endMs, other.endMs);
  return endMs > startMs ? { startMs, endMs } : null;
}

/**
 * Soft guard for AI-proposed times. It checks each candidate against the
 * user's sleep window, fixed events, and active scheduled blocks, and for
 * every conflicting candidate returns the nearest free gaps that fit its
 * duration. It never mutates input; the harness decides whether to retry the
 * model or ask for approval.
 */
export function runSoftGuard(input: SoftGuardInput): SoftGuardResult {
  if (!isValidIanaZone(input.timezone)) {
    throw new Error(`Timezone IANA tidak valid: ${input.timezone}`);
  }
  const conflicts: SoftGuardConflict[] = [];
  const conflictingCandidates: Array<{ index: number; startMs: number; endMs: number }> = [];
  const fixedEvents = (input.fixedEvents ?? [])
    .map((block) => ({ block, parsed: parseBlock(block) }))
    .filter((entry): entry is { block: SoftGuardBlock; parsed: IntervalMs } => entry.parsed !== null);
  const activeBlocks = (input.activeBlocks ?? [])
    .map((block) => ({ block, parsed: parseBlock(block) }))
    .filter((entry): entry is { block: SoftGuardBlock; parsed: IntervalMs } => entry.parsed !== null);

  input.candidates.forEach((candidate, index) => {
    const parsed = parseBlock(candidate);
    if (!parsed) return;
    const candidateTitle = candidate.title?.trim() || `Blok ${index + 1}`;
    let conflicting = false;

    const report = (
      type: SoftGuardConflict["type"],
      title: string,
      hit: { startMs: number; endMs: number }
    ) => {
      conflicting = true;
      conflicts.push({
        candidate_index: index,
        candidate_title: candidateTitle,
        type,
        title,
        overlap_start_at: new Date(hit.startMs).toISOString(),
        overlap_end_at: new Date(hit.endMs).toISOString(),
        message:
          type === "sleep"
            ? `"${candidateTitle}" bertabrakan dengan jam tidur (${title}).`
            : type === "fixed_event"
              ? `"${candidateTitle}" bertabrakan dengan acara tetap "${title}".`
              : `"${candidateTitle}" bertabrakan dengan blok terjadwal aktif "${title}".`
      });
    };

    if (input.sleep) {
      for (const sleep of sleepIntervalsAround(parsed.startMs, parsed.endMs, input.timezone, input.sleep)) {
        const hit = overlap(parsed, sleep);
        if (hit) report("sleep", `${input.sleep.start}–${input.sleep.end}`, hit);
      }
    }
    for (const entry of fixedEvents) {
      const hit = overlap(parsed, entry.parsed);
      if (hit) report("fixed_event", entry.block.title?.trim() || "Acara tetap", hit);
    }
    for (const entry of activeBlocks) {
      const hit = overlap(parsed, entry.parsed);
      if (hit) report("active_block", entry.block.title?.trim() || "Blok terjadwal", hit);
    }

    if (conflicting) conflictingCandidates.push({ index, ...parsed });
  });

  return {
    ok: conflicts.length === 0,
    conflicts,
    suggested_free_slots: findSuggestedFreeSlots({
      input,
      fixedEvents: fixedEvents.map((entry) => entry.parsed),
      activeBlocks: activeBlocks.map((entry) => entry.parsed),
      conflictingCandidates
    })
  };
}

function findSuggestedFreeSlots(context: {
  input: SoftGuardInput;
  fixedEvents: IntervalMs[];
  activeBlocks: IntervalMs[];
  conflictingCandidates: Array<{ index: number; startMs: number; endMs: number }>;
}): SuggestedFreeSlot[] {
  const { input, fixedEvents, activeBlocks, conflictingCandidates } = context;
  if (conflictingCandidates.length === 0) return [];

  const searchHours = input.searchHours ?? 48;
  const maxSuggestions = input.maxSuggestions ?? 5;
  const busy = [...fixedEvents, ...activeBlocks];
  const availability = input.sleep
    ? {
        timezone: input.timezone,
        sleep_start: input.sleep.start,
        sleep_end: input.sleep.end,
        weekly_windows: [] as Array<{ day: number; start: string; end: string }>
      }
    : null;

  const scored: Array<{ slot: SuggestedFreeSlot; distanceMs: number; durationMs: number }> = [];
  for (const candidate of conflictingCandidates) {
    const durationMs = candidate.endMs - candidate.startMs;
    const searchEndMs = candidate.startMs + searchHours * 60 * 60 * 1000;
    const awake = availability
      ? expandAwakeSlots(candidate.startMs, searchEndMs, input.timezone, availability)
      : [{ startMs: candidate.startMs, endMs: searchEndMs }];
    const free = subtractIntervals(awake, busy);
    for (const gap of free) {
      if (gap.endMs - gap.startMs < durationMs) continue;
      const slotEndMs = gap.startMs + durationMs;
      scored.push({
        slot: {
          start_at: new Date(gap.startMs).toISOString(),
          end_at: new Date(slotEndMs).toISOString(),
          minutes: Math.round(durationMs / 60_000)
        },
        distanceMs: Math.abs(gap.startMs - candidate.startMs),
        durationMs
      });
    }
  }

  scored.sort(
    (a, b) =>
      a.distanceMs - b.distanceMs ||
      Date.parse(a.slot.start_at) - Date.parse(b.slot.start_at) ||
      b.durationMs - a.durationMs
  );

  const seen = new Set<string>();
  const suggestions: SuggestedFreeSlot[] = [];
  for (const entry of scored) {
    const key = `${entry.slot.start_at}/${entry.slot.end_at}`;
    if (seen.has(key)) continue;
    seen.add(key);
    suggestions.push(entry.slot);
    if (suggestions.length >= maxSuggestions) break;
  }
  return suggestions;
}
