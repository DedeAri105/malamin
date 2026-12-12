import {
  expandAwakeSlots,
  getLocalDayBounds,
  isValidIanaZone,
  subtractIntervals,
  type IntervalMs
} from "@malamin/core";

/** Default planning horizon for the standard digest map. */
export const DIGEST_STANDARD_WINDOW_DAYS = 7;
/** Shorter horizon used when the model context is compact. */
export const DIGEST_COMPACT_WINDOW_DAYS = 4;
/** At or below this many days the digest is rendered in compact form. */
export const DIGEST_COMPACT_MAX_DAYS = 4;

const DAY_NAMES = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"] as const;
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

export interface DigestProfile {
  sleep_start?: string;
  sleep_end?: string;
  focus_start?: string;
  focus_end?: string;
  preferred_session_minutes?: number;
  preferred_break_minutes?: number;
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
  /** Planning horizon in days, clamped to 1..7. Defaults to 7. */
  windowDays?: number;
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
  return `${dayNameForDateKey(dateKey).slice(0, 3)} ${day ?? "-"} ${monthName} ${year ?? ""}`.trim();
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
 * Builds the lightweight per-turn context block: local time, weekday, the
 * user's focus/sleep profile, and a busy/free slot map over the planning
 * horizon. Pure: the caller supplies now, timezone, profile, commitments,
 * sessions, and window length.
 *
 * A horizon of up to {@link DIGEST_COMPACT_MAX_DAYS} days is rendered in the
 * compact form (free slots only); longer horizons include busy blocks too.
 */
export function buildContextDigest(input: ContextDigestInput): ContextDigest {
  if (!isValidIanaZone(input.timezone)) {
    throw new Error(`Timezone IANA tidak valid: ${input.timezone}`);
  }
  const timezone = input.timezone;
  const nowMs = toInstantMs(input.now);
  const windowDays = clampWindowDays(input.windowDays);
  const compact = windowDays <= DIGEST_COMPACT_MAX_DAYS;

  const assumptions: string[] = [];
  const profile = input.profile ?? {};
  const sleepStart = profile.sleep_start ?? DEFAULT_SLEEP_START;
  const sleepEnd = profile.sleep_end ?? DEFAULT_SLEEP_END;
  if (!profile.sleep_start || !profile.sleep_end) {
    assumptions.push(
      `Jam tidur belum diisi; digest memakai asumsi tidur ${sleepStart}–${sleepEnd}.`
    );
  }

  const availability = {
    timezone,
    sleep_start: sleepStart,
    sleep_end: sleepEnd,
    weekly_windows: [] as Array<{ day: number; start: string; end: string }>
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
      preferred_break_minutes: profile.preferred_break_minutes ?? null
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
 * Renders a digest as compact Indonesian text. Standard digests list busy
 * blocks per day; compact digests keep only free slots to stay small.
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
  lines.push(
    `Profil: tidur ${digest.profile.sleep_start}–${digest.profile.sleep_end}${focus}${sessionPreference}.`
  );
  if (digest.assumptions.length > 0) {
    lines.push(`Asumsi: ${digest.assumptions.join(" ")}`);
  }
  lines.push(`Peta ${digest.window_days} hari:`);
  for (const day of digest.days) {
    const free =
      day.free.length > 0
        ? day.free.map((interval) => formatInterval(interval, digest.timezone)).join(", ")
        : "tidak ada";
    if (digest.compact) {
      lines.push(`- ${shortDateLabel(day.date)}: kosong ${free}`);
      continue;
    }
    const busy =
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
    lines.push(`- ${shortDateLabel(day.date)}: sibuk ${busy}; kosong ${free}`);
  }
  return lines.join("\n");
}
