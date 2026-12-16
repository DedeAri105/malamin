import {
  expandAwakeSlots,
  getLocalDayBounds,
  isValidIanaZone,
  subtractIntervals,
  type IntervalMs
} from "@malamin/core";

/** Default schedule horizon shared by loaders, digest, tool, and conflict guard. */
export const DEFAULT_SCHEDULE_HORIZON_DAYS = 14;
/** Horizon for the standard digest map (today through the 14th local day). */
export const DIGEST_STANDARD_WINDOW_DAYS = DEFAULT_SCHEDULE_HORIZON_DAYS;
/** Compact models still read the full horizon; only rendering gets terser. */
export const DIGEST_COMPACT_WINDOW_DAYS = DEFAULT_SCHEDULE_HORIZON_DAYS;
/** At or below this many days the digest auto-selects compact rendering. */
export const DIGEST_COMPACT_MAX_DAYS = 4;

const DAY_NAMES = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"] as const;
const WEEKDAY_ORDER_MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0] as const;
const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des"
] as const;

const DEFAULT_SLEEP_START = "23:00";
const DEFAULT_SLEEP_END = "06:00";

export interface DigestWeeklyWindow {
  /** 0 = Minggu, 1 = Senin, ..., 6 = Sabtu (konvensi availability). */
  day: number;
  start: string;
  end: string;
}

export interface DigestProfile {
  sleep_start?: string;
  sleep_end?: string;
  focus_start?: string;
  focus_end?: string;
  preferred_session_minutes?: number;
  preferred_break_minutes?: number;
  weekly_windows?: DigestWeeklyWindow[];
}

export interface DigestCommitment {
  id?: string;
  title: string;
  start_at: string;
  end_at: string;
  block_kind?: "fixed" | "flexible";
}

export interface DigestSession {
  id?: string;
  title: string;
  start_at: string;
  end_at: string;
}

export interface ContextDigestInput {
  /** Current instant; a string must be an ISO instant with an offset or Z. */
  now: Date | string;
  timezone: string;
  profile?: DigestProfile;
  commitments?: readonly DigestCommitment[];
  sessions?: readonly DigestSession[];
  /** Planning horizon in days, clamped to 1..14. Defaults to 14. */
  windowDays?: number;
  /** Forces compact per-day rendering (terisi/kosong) without shrinking the horizon. */
  compact?: boolean;
}

export interface DigestInterval {
  start_at: string;
  end_at: string;
  minutes: number;
}

export interface DigestBusyBlock extends DigestInterval {
  kind: "commitment" | "session";
  title: string;
  block_kind?: "fixed" | "flexible";
}

export interface DigestDay {
  date: string;
  day_name: string;
  awake: DigestInterval[];
  busy: DigestBusyBlock[];
  free: DigestInterval[];
}

export interface ContextDigest {
  local_now: string;
  day_of_week: string;
  timezone: string;
  window_days: number;
  compact: boolean;
  profile: {
    sleep_start: string;
    sleep_end: string;
    focus_start: string | null;
    focus_end: string | null;
    preferred_session_minutes: number | null;
    preferred_break_minutes: number | null;
    weekly_windows?: DigestWeeklyWindow[];
  };
  days: DigestDay[];
  assumptions: string[];
  text: string;
}

type LocalParts = { year: number; month: number; day: number; hour: number; minute: number };

function toInstantMs(now: Date | string): number {
  const ms = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(ms)) throw new Error("`now` harus berupa Date atau ISO instant yang valid.");
  return ms;
}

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

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function clockInZone(ms: number, timezone: string): string {
  const parts = localParts(ms, timezone);
  return `${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

function dateKeyInZone(ms: number, timezone: string): string {
  const parts = localParts(ms, timezone);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

function dayNameForDateKey(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const weekday = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1)).getUTCDay();
  return DAY_NAMES[weekday] ?? "Hari";
}

function shortDateLabel(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const monthName = MONTH_NAMES[(month ?? 1) - 1] ?? String(month);
  return `${dayNameForDateKey(dateKey)} ${day ?? "-"} ${monthName} ${year ?? ""} (${dateKey})`.trim();
}

function toDigestInterval(interval: IntervalMs): DigestInterval {
  return {
    start_at: new Date(interval.startMs).toISOString(),
    end_at: new Date(interval.endMs).toISOString(),
    minutes: Math.round((interval.endMs - interval.startMs) / 60_000)
  };
}

function clampWindowDays(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DIGEST_STANDARD_WINDOW_DAYS;
  return Math.min(DIGEST_STANDARD_WINDOW_DAYS, Math.max(1, Math.round(value)));
}

/**
 * Returns the exact local-day bounds for a schedule horizon. The end is the
 * local midnight after the last day, so UTC offsets never cut that day early.
 */
export function getScheduleHorizonRange(
  now: Date | string,
  timezone: string,
  windowDays = DEFAULT_SCHEDULE_HORIZON_DAYS
): { startIso: string; endIso: string; dates: string[] } {
  if (!isValidIanaZone(timezone)) {
    throw new Error(`Timezone IANA tidak valid: ${timezone}`);
  }
  const days = clampWindowDays(windowDays);
  let probeMs = toInstantMs(now);
  let startIso = "";
  let endIso = "";
  const dates: string[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const bounds = getLocalDayBounds(new Date(probeMs), timezone);
    if (offset === 0) startIso = bounds.dayStartIso;
    endIso = bounds.dayEndIso;
    dates.push(bounds.localDate);
    probeMs = Date.parse(bounds.dayEndIso) + 12 * 60 * 60 * 1000;
  }
  return { startIso, endIso, dates };
}

/**
 * Keeps only well-formed weekly windows (day 0..6, HH:MM start/end, no
 * zero-length window) and sorts them by day then start time so rendering is
 * deterministic regardless of stored order.
 */
function normalizeWeeklyWindows(
  windows: readonly DigestWeeklyWindow[] | undefined
): DigestWeeklyWindow[] {
  if (!windows) return [];
  return windows
    .filter(
      (window) =>
        Number.isInteger(window.day) &&
        window.day >= 0 &&
        window.day <= 6 &&
        LOCAL_TIME_PATTERN.test(window.start) &&
        LOCAL_TIME_PATTERN.test(window.end) &&
        window.start !== window.end
    )
    .map((window) => ({ day: window.day, start: window.start, end: window.end }))
    .sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
}

/**
 * Builds the lightweight per-turn context block: local time, weekday, the
 * user's focus/sleep profile, and a busy/free slot map over the planning
 * horizon. Pure: the caller supplies now, timezone, profile, commitments,
 * sessions, and window length.
 *
 * A horizon of up to {@link DIGEST_COMPACT_MAX_DAYS} days is auto-rendered in
 * compact form; callers can also force compact rendering while keeping the
 * full horizon (for small-context models). Both forms include busy/terisi and
 * free/kosong slots per day.
 */
export function buildContextDigest(input: ContextDigestInput): ContextDigest {
  if (!isValidIanaZone(input.timezone)) {
    throw new Error(`Timezone IANA tidak valid: ${input.timezone}`);
  }
  const timezone = input.timezone;
  const nowMs = toInstantMs(input.now);
  const windowDays = clampWindowDays(input.windowDays);
  const compact = input.compact ?? windowDays <= DIGEST_COMPACT_MAX_DAYS;

  const assumptions: string[] = [];
  const profile = input.profile ?? {};
  const sleepStart = profile.sleep_start ?? DEFAULT_SLEEP_START;
  const sleepEnd = profile.sleep_end ?? DEFAULT_SLEEP_END;
  if (!profile.sleep_start || !profile.sleep_end) {
    assumptions.push(
      `Jam tidur belum diisi; digest memakai asumsi tidur ${sleepStart}–${sleepEnd}.`
    );
  }

  const weeklyWindows = normalizeWeeklyWindows(profile.weekly_windows);

  const availability = {
    timezone,
    sleep_start: sleepStart,
    sleep_end: sleepEnd,
    weekly_windows: weeklyWindows
  };

  const commitments = (input.commitments ?? [])
    .map((item) => ({ ...item, startMs: Date.parse(item.start_at), endMs: Date.parse(item.end_at) }))
    .filter((item) => Number.isFinite(item.startMs) && Number.isFinite(item.endMs) && item.endMs > item.startMs);
  const sessions = (input.sessions ?? [])
    .map((item) => ({ ...item, startMs: Date.parse(item.start_at), endMs: Date.parse(item.end_at) }))
    .filter((item) => Number.isFinite(item.startMs) && Number.isFinite(item.endMs) && item.endMs > item.startMs);
  for (const [label, items] of [
    ["komitmen", input.commitments ?? []],
    ["blok jadwal", input.sessions ?? []]
  ] as const) {
    if (items.length > 0 && items.length !== (label === "komitmen" ? commitments.length : sessions.length)) {
      assumptions.push(`Sebagian ${label} diabaikan karena rentang waktunya tidak valid.`);
    }
  }

  const days: DigestDay[] = [];
  let probeMs = nowMs;
  for (let offset = 0; offset < windowDays; offset += 1) {
    const bounds = getLocalDayBounds(new Date(probeMs), timezone);
    const dayStartMs = Date.parse(bounds.dayStartIso);
    const dayEndMs = Date.parse(bounds.dayEndIso);

    const awake = expandAwakeSlots(dayStartMs, dayEndMs, timezone, availability);

    const busy: DigestBusyBlock[] = [];
    for (const item of commitments) {
      const startMs = Math.max(item.startMs, dayStartMs);
      const endMs = Math.min(item.endMs, dayEndMs);
      if (endMs <= startMs) continue;
      busy.push({
        kind: "commitment",
        title: item.title,
        block_kind: item.block_kind,
        ...toDigestInterval({ startMs, endMs })
      });
    }
    for (const item of sessions) {
      const startMs = Math.max(item.startMs, dayStartMs);
      const endMs = Math.min(item.endMs, dayEndMs);
      if (endMs <= startMs) continue;
      busy.push({ kind: "session", title: item.title, ...toDigestInterval({ startMs, endMs }) });
    }
    busy.sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at) || a.title.localeCompare(b.title));

    const free = subtractIntervals(
      awake,
      busy.map((item) => ({ startMs: Date.parse(item.start_at), endMs: Date.parse(item.end_at) }))
    ).map(toDigestInterval);

    days.push({
      date: bounds.localDate,
      day_name: dayNameForDateKey(bounds.localDate),
      awake: awake.map(toDigestInterval),
      busy,
      free
    });
    // Noon of the next local day keeps the iteration on one date per day across DST.
    probeMs = dayEndMs + 12 * 60 * 60 * 1000;
  }

  const nowParts = localParts(nowMs, timezone);
  const localNow = `${nowParts.year}-${pad2(nowParts.month)}-${pad2(nowParts.day)} ${pad2(
    nowParts.hour
  )}:${pad2(nowParts.minute)}`;
  const todayKey = dateKeyInZone(nowMs, timezone);

  const digest: ContextDigest = {
    local_now: localNow,
    day_of_week: dayNameForDateKey(todayKey),
    timezone,
    window_days: windowDays,
    compact,
    profile: {
      sleep_start: sleepStart,
      sleep_end: sleepEnd,
      focus_start: profile.focus_start ?? null,
      focus_end: profile.focus_end ?? null,
      preferred_session_minutes: profile.preferred_session_minutes ?? null,
      preferred_break_minutes: profile.preferred_break_minutes ?? null,
      weekly_windows: weeklyWindows
    },
    days,
    assumptions,
    text: ""
  };
  digest.text = renderContextDigest(digest);
  return digest;
}

function formatInterval(interval: DigestInterval, timezone: string): string {
  return `${clockInZone(Date.parse(interval.start_at), timezone)}–${clockInZone(
    Date.parse(interval.end_at),
    timezone
  )} (${interval.minutes}m)`;
}

/**
 * Renders a digest as compact Indonesian text. Standard and compact digests
 * both cover the full horizon; compact uses terser per-day wording. Both list
 * busy/terisi blocks per day and keep free/kosong slots so commitments are never hidden.
 */
export function renderContextDigest(digest: ContextDigest): string {
  const lines: string[] = [];
  lines.push(
    `Waktu lokal: ${digest.local_now} (${digest.day_of_week}), zona ${digest.timezone}.`
  );
  const focus =
    digest.profile.focus_start && digest.profile.focus_end
      ? `, fokus ${digest.profile.focus_start}–${digest.profile.focus_end}`
      : "";
  const sessionPreference =
    digest.profile.preferred_session_minutes !== null
      ? `, sesi ${digest.profile.preferred_session_minutes}m`
      : "";
  const breakPreference =
    digest.profile.preferred_break_minutes !== null
      ? `, istirahat ${digest.profile.preferred_break_minutes}m`
      : "";
  lines.push(
    `Profil: tidur ${digest.profile.sleep_start}–${digest.profile.sleep_end}${focus}${sessionPreference}${breakPreference}.`
  );
  const weeklyWindows = normalizeWeeklyWindows(digest.profile.weekly_windows);
  if (weeklyWindows.length > 0) {
    lines.push("Rutinitas mingguan:");
    const offDays: string[] = [];
    for (const day of WEEKDAY_ORDER_MONDAY_FIRST) {
      const name = DAY_NAMES[day];
      const slots = weeklyWindows.filter((window) => window.day === day);
      if (slots.length === 0) {
        offDays.push(name);
        lines.push(`- ${name}: Off`);
      } else {
        lines.push(`- ${name}: ${slots.map((slot) => `${slot.start}–${slot.end}`).join(", ")}`);
      }
    }
    if (offDays.length > 0) {
      lines.push(
        `Hari Off: ${offDays.join(", ")}. Hindari menjadwalkan blok belajar/persiapan otomatis di hari Off kecuali pengguna secara eksplisit memintanya di prompt.`
      );
    }
  }
  if (digest.assumptions.length > 0) {
    lines.push(`Asumsi: ${digest.assumptions.join(" ")}`);
  }
  lines.push(
    `Pemetaan tanggal → hari: ${digest.days
      .map((day) => `${day.date} = ${day.day_name}`)
      .join(", ")}.`
  );
  lines.push(`Peta ${digest.window_days} hari:`);
  const formatBusy = (day: DigestDay): string =>
    day.busy.length > 0
      ? day.busy
          .map(
            (item) =>
              `${clockInZone(Date.parse(item.start_at), digest.timezone)}–${clockInZone(
                Date.parse(item.end_at),
                digest.timezone
              )} ${item.title}${item.block_kind ? ` (${item.block_kind})` : ""}`
          )
          .join(", ")
      : "tidak ada";
  for (const day of digest.days) {
    const free =
      day.free.length > 0
        ? day.free.map((interval) => formatInterval(interval, digest.timezone)).join(", ")
        : "tidak ada";
    const busy = formatBusy(day);
    if (digest.compact) {
      lines.push(`- ${shortDateLabel(day.date)}: terisi ${busy}; kosong ${free}`);
      continue;
    }
    lines.push(`- ${shortDateLabel(day.date)}: sibuk ${busy}; kosong ${free}`);
  }
  return lines.join("\n");
}
