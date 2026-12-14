import { DateTime } from "luxon";
export type TimeResolution = {
  resolution_id: string;
  status: "resolved" | "needs_clarification" | "invalid";
  start_at: string | null;
  end_at: string | null;
  timezone: string;
  source_window: "explicit" | "availability" | "routine" | "now" | null;
  assumptions: string[];
  requires_confirmation: boolean;
};
import { invalidRequest, invalidTimeWindow, validationFailed } from "./errors";
import { createId } from "./ids";

export type ResolverAvailability = {
  timezone: string;
  sleep_start: string;
  sleep_end: string;
  weekly_windows: ReadonlyArray<{ day: number; start: string; end: string }>;
};

export type ResolverCommitment = {
  start_at: string;
  end_at: string;
};

export type TimeResolverContext = {
  availability: ResolverAvailability | null;
  commitments: ReadonlyArray<ResolverCommitment>;
};

type TimeResolverInput = {
  expression?: string;
  start_at?: string;
  end_at?: string;
  now?: string;
  timezone: string;
};

const PREP_MINUTES = 15;
const MIN_NIGHT_MINUTES = 25;
const MAX_NIGHT_MINUTES = 8 * 60;
const MAX_DURATION_MINUTES = 24 * 60;

const NUMBER_WORDS: ReadonlyArray<readonly [string, number]> = [
  ["dua belas", 12],
  ["sebelas", 11],
  ["sepuluh", 10],
  ["sembilan", 9],
  ["delapan", 8],
  ["tujuh", 7],
  ["enam", 6],
  ["lima", 5],
  ["empat", 4],
  ["tiga", 3],
  ["dua", 2],
  ["satu", 1]
];

type Clock = { hour: number; minute: number };

type ParsedExpression =
  | { kind: "night"; clock: Clock | null; durationMinutes: number | null }
  | { kind: "morning"; clock: Clock | null; durationMinutes: number | null }
  | { kind: "clock"; clock: Clock; durationMinutes: number | null }
  | { kind: "duration"; durationMinutes: number }
  | { kind: "unknown" };

export function isValidIanaZone(zone: string): boolean {
  if (!zone || zone.length > 64) return false;
  const normalized = zone.trim().toLowerCase();
  if (normalized === "local" || normalized === "system" || normalized === "default") return false;
  return DateTime.now().setZone(zone).isValid;
}

type LocalDayBounds = {
  localDate: string;
  dayStartIso: string;
  dayEndIso: string;
  dayStartMs: number;
  dayEndMs: number;
  weekEndIso: string;
};

export function getLocalDayBounds(now: Date, timezone: string): LocalDayBounds {
  if (!isValidIanaZone(timezone)) {
    throw invalidTimeWindow("Timezone IANA tidak valid.", { timezone });
  }
  const localNow = DateTime.fromMillis(now.getTime(), { zone: "utc" }).setZone(timezone);
  const localDate = localNow.toISODate();
  if (!localDate) {
    throw invalidTimeWindow("Tidak dapat menentukan tanggal lokal untuk timezone tersebut.", {
      timezone
    });
  }
  const dayStartUtc = localNow.startOf("day").toUTC();
  const dayEndUtc = localNow.startOf("day").plus({ days: 1 }).toUTC();
  const weekEndUtc = localNow.startOf("day").plus({ days: 7 }).toUTC();
  return {
    localDate,
    dayStartIso: toIso(dayStartUtc),
    dayEndIso: toIso(dayEndUtc),
    dayStartMs: dayStartUtc.toMillis(),
    dayEndMs: dayEndUtc.toMillis(),
    weekEndIso: toIso(weekEndUtc)
  };
}

export function isEndAfterStart(startAt: string, endAt: string): boolean {
  const start = DateTime.fromISO(startAt, { setZone: true });
  const end = DateTime.fromISO(endAt, { setZone: true });
  if (!start.isValid || !end.isValid) return false;
  return end.toMillis() > start.toMillis();
}

function parseInstant(value: string, field: string): DateTime {
  const parsed = DateTime.fromISO(value, { setZone: true });
  if (!parsed.isValid) {
    throw invalidTimeWindow(`${field} bukan waktu ISO yang valid.`);
  }
  return parsed.toUTC();
}

function toIso(value: DateTime): string {
  return value.toUTC().toISO({ suppressMilliseconds: true }) as string;
}

function parseTimeOfDay(value: string): Clock {
  const [hour, minute] = value.split(":");
  return { hour: Number(hour), minute: Number(minute) };
}

function atLocal(base: DateTime, time: string): DateTime {
  const { hour, minute } = parseTimeOfDay(time);
  return base.startOf("day").set({ hour, minute, second: 0, millisecond: 0 });
}

function parseClock(text: string): Clock | null {
  const digits = /\bjam\s+(\d{1,2})(?:[:.](\d{1,2}))?\b/.exec(text);
  if (digits) {
    const hour = Number(digits[1]);
    const minute = digits[2] ? Number(digits[2]) : 0;
    if (hour <= 23 && minute <= 59) return { hour, minute };
    return null;
  }

  for (const [word, hour] of NUMBER_WORDS) {
    if (new RegExp(`\\bjam\\s+${word}\\b`).test(text)) {
      return { hour, minute: 0 };
    }
  }

  return null;
}

function parseDurationMinutes(text: string): number | null {
  const hours = /\b(\d{1,2})\s*jam\b/.exec(text);
  const minutes = /\b(\d{1,3})\s*menit\b/.exec(text);
  if (!hours && !minutes) return null;

  const total = (hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0);
  if (total <= 0 || total > MAX_DURATION_MINUTES) return null;
  return total;
}

function parseExpression(text: string): ParsedExpression {
  const clock = parseClock(text);
  const durationMinutes = parseDurationMinutes(text);

  if (/\bmalam\s+ini\b|\bnanti\s+malam\b/.test(text)) {
    return { kind: "night", clock, durationMinutes };
  }
  if (/\bbesok\s+pagi\b|\bpagi\s+besok\b/.test(text)) {
    return { kind: "morning", clock, durationMinutes };
  }
  if (clock) {
    return { kind: "clock", clock, durationMinutes };
  }
  if (durationMinutes !== null) {
    return { kind: "duration", durationMinutes };
  }
  return { kind: "unknown" };
}

type NightBoundary = { end: DateTime } | { reason: "unknown" | "too_short" | "too_long" };

function nightBoundary(nowLocal: DateTime, availability: ResolverAvailability): NightBoundary {
  const sleepStart = parseTimeOfDay(availability.sleep_start);
  const sleepEnd = parseTimeOfDay(availability.sleep_end);
  const sleepStartMinutes = sleepStart.hour * 60 + sleepStart.minute;
  const sleepEndMinutes = sleepEnd.hour * 60 + sleepEnd.minute;
  const crossesMidnight = sleepEndMinutes <= sleepStartMinutes;

  const startToday = atLocal(nowLocal, availability.sleep_start);
  let end: DateTime;

  if (crossesMidnight) {
    const wakeToday = atLocal(nowLocal, availability.sleep_end);
    if (nowLocal < wakeToday) {
      end = wakeToday;
    } else if (nowLocal >= startToday) {
      end = atLocal(nowLocal.plus({ days: 1 }), availability.sleep_end);
    } else {
      end = startToday;
    }
  } else {
    const endToday = atLocal(nowLocal, availability.sleep_end);
    if (nowLocal < startToday) {
      end = startToday;
    } else if (nowLocal < endToday) {
      end = endToday;
    } else {
      end = atLocal(nowLocal.plus({ days: 1 }), availability.sleep_start);
    }
  }

  const span = end.diff(nowLocal, "minutes").minutes;
  if (span < MIN_NIGHT_MINUTES) return { reason: "too_short" };
  if (span > MAX_NIGHT_MINUTES) return { reason: "too_long" };
  return { end };
}

type MorningWindow = { start: DateTime; end: DateTime; adjusted: boolean };

function morningWindow(
  availability: ResolverAvailability,
  tomorrow: DateTime,
  startBase: DateTime
): MorningWindow | null {
  const day = tomorrow.weekday % 7;
  const candidates = availability.weekly_windows
    .filter((window) => window.day === day)
    .map((window) => {
      const start = atLocal(tomorrow, window.start);
      let end = atLocal(tomorrow, window.end);
      if (end <= start) end = end.plus({ days: 1 });
      return { start, end };
    })
    .filter((window) => window.end > startBase && window.start <= startBase.plus({ hours: 12 }))
    .sort((a, b) => a.start.toMillis() - b.start.toMillis());

  const hit = candidates[0];
  if (!hit) return null;

  const start = hit.start > startBase ? hit.start : startBase;
  return { start, end: hit.end, adjusted: start.toMillis() !== startBase.toMillis() };
}

function clampDuration(
  start: DateTime,
  end: DateTime,
  durationMinutes: number | null
): { end: DateTime; capped: boolean } {
  if (durationMinutes === null) return { end, capped: false };
  const requestedEnd = start.plus({ minutes: durationMinutes });
  if (requestedEnd < end) return { end: requestedEnd, capped: false };
  return { end, capped: requestedEnd > end };
}

type FreeWindow = { start: DateTime; end: DateTime; adjusted: boolean };

function subtractCommitments(
  start: DateTime,
  end: DateTime,
  commitments: ReadonlyArray<ResolverCommitment>
): FreeWindow | null {
  const ranges = commitments
    .map((commitment) => {
      const commitmentStart = DateTime.fromISO(commitment.start_at, { setZone: true });
      const commitmentEnd = DateTime.fromISO(commitment.end_at, { setZone: true });
      if (!commitmentStart.isValid || !commitmentEnd.isValid) return null;
      if (commitmentEnd.toMillis() <= commitmentStart.toMillis()) return null;
      return { startMs: commitmentStart.toMillis(), endMs: commitmentEnd.toMillis() };
    })
    .filter((range): range is { startMs: number; endMs: number } => range !== null)
    .sort((a, b) => a.startMs - b.startMs);

  const startMs = start.toMillis();
  const endMs = end.toMillis();
  let cursor = startMs;

  for (const range of ranges) {
    if (range.endMs <= cursor) continue;
    if (range.startMs >= endMs) break;
    if (range.startMs > cursor) {
      const freeEnd = Math.min(range.startMs, endMs);
      return {
        start: DateTime.fromMillis(cursor, { zone: "utc" }),
        end: DateTime.fromMillis(freeEnd, { zone: "utc" }),
        adjusted: cursor !== startMs || freeEnd !== endMs
      };
    }
    cursor = Math.max(cursor, range.endMs);
    if (cursor >= endMs) return null;
  }

  if (cursor >= endMs) return null;
  return {
    start: DateTime.fromMillis(cursor, { zone: "utc" }),
    end: DateTime.fromMillis(endMs, { zone: "utc" }),
    adjusted: cursor !== startMs
  };
}

type ResolutionDraft = Omit<TimeResolution, "resolution_id">;

function finalize(draft: ResolutionDraft): TimeResolution {
  return { resolution_id: createId("res"), ...draft };
}

function clarification(
  timezone: string,
  assumption: string,
  options: { start?: DateTime; end?: DateTime; source?: TimeResolution["source_window"] } = {}
): TimeResolution {
  return finalize({
    status: "needs_clarification",
    start_at: options.start ? toIso(options.start) : null,
    end_at: options.end ? toIso(options.end) : null,
    timezone,
    source_window: options.source ?? null,
    assumptions: [assumption],
    requires_confirmation: true
  });
}

function resolved(
  timezone: string,
  start: DateTime,
  end: DateTime,
  source: TimeResolution["source_window"],
  assumptions: string[],
  requiresConfirmation: boolean
): TimeResolution {
  return finalize({
    status: "resolved",
    start_at: toIso(start),
    end_at: toIso(end),
    timezone,
    source_window: source,
    assumptions,
    requires_confirmation: requiresConfirmation
  });
}

export function resolveTimeWindow(
  input: TimeResolverInput,
  context: TimeResolverContext
): TimeResolution {
  if (!isValidIanaZone(input.timezone)) {
    throw validationFailed("Timezone IANA tidak valid.", { field: "timezone" });
  }

  const zone = input.timezone;
  const now = input.now ? parseInstant(input.now, "now") : DateTime.utc();
  const hasStart = input.start_at !== undefined;
  const hasEnd = input.end_at !== undefined;
  const hasExpression = input.expression !== undefined;

  if (hasExpression && (hasStart || hasEnd)) {
    throw invalidRequest("Gunakan expression atau start_at/end_at, bukan keduanya.");
  }

  if (hasStart || hasEnd) {
    if (!hasStart || !hasEnd) {
      return clarification(
        zone,
        "Rentang waktu harus memuat jam mulai dan selesai sekaligus.",
        { source: "explicit" }
      );
    }
    const start = parseInstant(input.start_at as string, "start_at");
    const end = parseInstant(input.end_at as string, "end_at");
    if (end.toMillis() <= start.toMillis()) {
      throw invalidTimeWindow("end_at harus setelah start_at.", {
        start_at: toIso(start),
        end_at: toIso(end)
      });
    }
    const free = subtractCommitments(start, end, context.commitments);
    if (!free) {
      return clarification(zone, "Tidak ada waktu bebas pada rentang itu karena commitment yang sudah ada.", {
        source: "explicit"
      });
    }
    const assumptions: string[] = [];
    if (free.adjusted) {
      assumptions.push("Rentang disesuaikan dengan commitment yang sudah ada.");
    }
    return resolved(zone, free.start, free.end, "explicit", assumptions, free.adjusted);
  }

  if (!hasExpression) {
    return clarification(zone, "Sebutkan waktu yang diinginkan atau tentukan jam mulai dan selesai.");
  }

  const parsed = parseExpression(input.expression as string);
  if (parsed.kind === "unknown") {
    return clarification(
      zone,
      "Ekspresi waktu belum dikenali. Sebutkan misalnya \"malam ini\", \"besok pagi\", \"jam delapan\", atau \"45 menit\"."
    );
  }

  const availability = context.availability;
  if (parsed.kind === "night" || parsed.kind === "morning") {
    if (!availability) {
      return clarification(
        zone,
        "Rutinitas tidur belum diisi. Lengkapi di Pengaturan › Rutinitas atau tentukan jam mulai dan selesai; waktu kosong tidak dianggap bebas."
      );
    }
  }

  const routineZone = availability && isValidIanaZone(availability.timezone) ? availability.timezone : zone;
  const nowLocal = now.setZone(routineZone);
  const assumptions: string[] = [];
  let requiresConfirmation = false;

  if (routineZone !== zone) {
    assumptions.push(
      `Zona rutinitas ${routineZone} berbeda dari zona permintaan ${zone}; resolusi memakai ${routineZone} karena jam rutinitas dihitung pada zona itu.`
    );
    requiresConfirmation = true;
  }

  let start: DateTime;
  let end: DateTime;
  let source: TimeResolution["source_window"];

  if (parsed.kind === "night") {
    const availabilityValue = availability as ResolverAvailability;
    const boundary = nightBoundary(nowLocal, availabilityValue);

    if ("reason" in boundary) {
      const message =
        boundary.reason === "too_short"
          ? "Sisa waktu malam ini terlalu pendek. Tentukan jam mulai dan selesai."
          : boundary.reason === "too_long"
            ? "Batas tidur terlalu jauh untuk dianggap satu sesi malam. Tentukan jam mulai dan selesai."
            : "Batas tidur belum diisi. Lengkapi di Pengaturan › Rutinitas atau tentukan jam mulai dan selesai.";
      return clarification(zone, message, { source: "routine" });
    }

    if (parsed.clock) {
      start = atLocal(nowLocal, `${String(parsed.clock.hour).padStart(2, "0")}:${String(parsed.clock.minute).padStart(2, "0")}`);
      if (start <= nowLocal) {
        return clarification(zone, "Jam yang disebutkan sudah lewat untuk malam ini. Tentukan jam mulai dan selesai.", {
          source: "routine"
        });
      }
    } else {
      start = nowLocal.plus({ minutes: PREP_MINUTES }).set({ millisecond: 0 });
      assumptions.push(`Malam ini dimulai ${PREP_MINUTES} menit dari sekarang.`);
    }

    end = boundary.end;
    if (start >= end) {
      return clarification(zone, "Tidak ada sisa waktu sebelum batas tidur. Tentukan jam mulai dan selesai.", {
        source: "routine"
      });
    }

    const clamped = clampDuration(start, end, parsed.durationMinutes);
    end = clamped.end;
    if (clamped.capped) {
      assumptions.push("Akhir waktu dipangkas ke batas tidur.");
      requiresConfirmation = true;
    }
    source = "routine";
  } else if (parsed.kind === "morning") {
    const availabilityValue = availability as ResolverAvailability;
    const tomorrow = nowLocal.plus({ days: 1 }).startOf("day");
    const wake = atLocal(tomorrow, availabilityValue.sleep_end);
    const startBase = parsed.clock
      ? atLocal(tomorrow, `${String(parsed.clock.hour).padStart(2, "0")}:${String(parsed.clock.minute).padStart(2, "0")}`)
      : wake;

    const window = morningWindow(availabilityValue, tomorrow, startBase);
    if (!window) {
      return clarification(
        zone,
        "Tidak ada jadwal waktu luang untuk besok pagi. Perbarui di Pengaturan › Rutinitas atau tentukan jam mulai dan selesai.",
        { source: "routine" }
      );
    }

    start = window.start;
    end = window.end;
    if (!parsed.clock) {
      assumptions.push(`Besok pagi dimulai pada akhir waktu tidur (${availabilityValue.sleep_end}).`);
    }
    if (window.adjusted) {
      assumptions.push("Waktu mulai disesuaikan dengan jadwal waktu luang di rutinitas.");
      requiresConfirmation = true;
    }

    const clamped = clampDuration(start, end, parsed.durationMinutes);
    end = clamped.end;
    if (clamped.capped) {
      assumptions.push("Akhir waktu dipangkas mengikuti batas waktu luang di rutinitas.");
      requiresConfirmation = true;
    }
    source = "routine";
  } else if (parsed.kind === "clock") {
    start = atLocal(
      nowLocal,
      `${String(parsed.clock.hour).padStart(2, "0")}:${String(parsed.clock.minute).padStart(2, "0")}`
    );
    if (start <= nowLocal) start = start.plus({ days: 1 });

    assumptions.push("Tanggal tidak disebutkan; jam dipilih pada kemunculan berikutnya.");
    requiresConfirmation = true;
    source = "explicit";

    if (parsed.durationMinutes === null) {
      return clarification(zone, "Akhir waktu belum diketahui. Sebutkan durasi, misalnya \"45 menit\".", {
        start,
        source
      });
    }
    end = start.plus({ minutes: parsed.durationMinutes });
  } else {
    start = nowLocal.plus({ minutes: PREP_MINUTES }).set({ millisecond: 0 });
    end = start.plus({ minutes: parsed.durationMinutes });
    assumptions.push(`Waktu mulai dihitung ${PREP_MINUTES} menit dari sekarang.`);
    source = "now";
  }

  const free = subtractCommitments(start, end, context.commitments);
  if (!free) {
    return clarification(zone, "Tidak ada waktu bebas pada rentang itu karena commitment yang sudah ada.", {
      source
    });
  }
  if (free.adjusted) {
    assumptions.push("Rentang disesuaikan dengan commitment yang sudah ada.");
    requiresConfirmation = true;
  }

  return resolved(zone, free.start, free.end, source, assumptions, requiresConfirmation);
}
