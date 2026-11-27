export const COMMON_TIMEZONES = [
  "Asia/Jakarta",
  "Asia/Makassar",
  "Asia/Jayapura",
  "Asia/Singapore",
  "Asia/Kuala_Lumpur",
  "Asia/Tokyo",
  "UTC",
  "Europe/London",
  "America/New_York"
] as const;

export const DAY_LABELS: ReadonlyArray<{ day: number; label: string; short: string }> = [
  { day: 1, label: "Senin", short: "Sen" },
  { day: 2, label: "Selasa", short: "Sel" },
  { day: 3, label: "Rabu", short: "Rab" },
  { day: 4, label: "Kamis", short: "Kam" },
  { day: 5, label: "Jumat", short: "Jum" },
  { day: 6, label: "Sabtu", short: "Sab" },
  { day: 0, label: "Minggu", short: "Min" }
];

export function getDayLabel(day: number): string {
  return DAY_LABELS.find((item) => item.day === day)?.label ?? `Hari ${day}`;
}

export function detectLocalTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz.trim().length > 0 ? tz : "Asia/Jakarta";
  } catch {
    return "Asia/Jakarta";
  }
}

export function isValidTimezone(timezone: string): boolean {
  if (!timezone.trim()) return false;
  try {
    Intl.DateTimeFormat("id-ID", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function formatDateTimeInZone(isoUtc: string, timezone: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  try {
    const formatted = new Intl.DateTimeFormat("id-ID", {
      timeZone: safeTz,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(date);
    return `${formatted} (${safeTz})`;
  } catch {
    return isoUtc;
  }
}

export function formatDateInZone(isoUtc: string, timezone: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: safeTz,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    }).format(date);
  } catch {
    return isoUtc;
  }
}

export function formatTimeInZone(isoUtc: string, timezone: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: safeTz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(date);
  } catch {
    return isoUtc;
  }
}

function getZoneParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);

  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = part.value;
    }
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second)
  };
}

/**
 * Converts a wall-clock `YYYY-MM-DDTHH:mm` value interpreted in the given IANA timezone
 * into a canonical UTC ISO 8601 string with `Z` suffix.
 */
export function localDateTimeToUtcIso(localValue: string, timezone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(localValue.trim());
  if (!match) return null;
  const [, y, m, d, hh, mm] = match;
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  const hour = Number(hh);
  const minute = Number(mm);
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  const targetUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const targetDate = new Date(targetUtcMs);
  if (
    targetDate.getUTCFullYear() !== year ||
    targetDate.getUTCMonth() !== month - 1 ||
    targetDate.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59
  ) {
    return null;
  }

  const matches: number[] = [];
  for (let offset = -900; offset <= 900; offset += 15) {
    const candidateMs = targetUtcMs + offset * 60_000;
    const parts = getZoneParts(new Date(candidateMs), safeTz);
    if (
      parts.year === year &&
      parts.month === month &&
      parts.day === day &&
      parts.hour === hour &&
      parts.minute === minute &&
      parts.second === 0
    ) {
      matches.push(candidateMs);
    }
  }

  return matches.length === 1 ? new Date(matches[0]!).toISOString() : null;
}

/**
 * Converts a UTC ISO 8601 string into `YYYY-MM-DDTHH:mm` formatted in the given IANA timezone
 * for `<input type="datetime-local">`.
 */
export function utcIsoToLocalDateTimeInput(isoUtc: string | null, timezone: string): string {
  if (!isoUtc) return "";
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return "";
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  try {
    const parts = getZoneParts(date, safeTz);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
  } catch {
    return "";
  }
}

export function getTodayHeaderDate(timezone: string): string {
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: safeTz,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function getLocalDateKeyInZone(isoUtc: string, timezone: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return "";
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  const parts = getZoneParts(date, safeTz);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

export function getLocalHourMinuteInZone(
  isoUtc: string,
  timezone: string
): { hour: number; minute: number } {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return { hour: 0, minute: 0 };
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  const parts = getZoneParts(date, safeTz);
  return { hour: parts.hour, minute: parts.minute };
}

export interface CalendarDayColumn {
  isoDate: string;
  weekdayShort: string;
  dayNumber: number;
  monthShort: string;
  isToday: boolean;
}

function addDaysToIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${utc.getUTCFullYear()}-${pad(utc.getUTCMonth() + 1)}-${pad(utc.getUTCDate())}`;
}

function describeIsoDate(isoDate: string, todayIsoDate: string): CalendarDayColumn {
  const [y, m, d] = isoDate.split("-").map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const weekdayShort = new Intl.DateTimeFormat("id-ID", {
    timeZone: "UTC",
    weekday: "short"
  }).format(probe);
  const monthShort = new Intl.DateTimeFormat("id-ID", {
    timeZone: "UTC",
    month: "short"
  }).format(probe);
  return {
    isoDate,
    weekdayShort,
    dayNumber: d,
    monthShort,
    isToday: isoDate === todayIsoDate
  };
}

export function getMondayIsoDateInZone(anchorDate: Date, timezone: string): string {
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  const anchorIso = getLocalDateKeyInZone(anchorDate.toISOString(), safeTz);
  const [y, m, d] = anchorIso.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay(); // 0=Sun, 1=Mon
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  return addDaysToIsoDate(anchorIso, diffToMonday);
}

export function buildCalendarRange(
  anchorIsoDate: string,
  view: "day" | "week",
  timezone: string
): {
  startAtUtc: string;
  endAtUtc: string;
  days: CalendarDayColumn[];
} {
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  const todayIso = getLocalDateKeyInZone(new Date().toISOString(), safeTz);
  const dayCount = view === "week" ? 7 : 1;
  const days: CalendarDayColumn[] = [];
  for (let i = 0; i < dayCount; i += 1) {
    days.push(describeIsoDate(addDaysToIsoDate(anchorIsoDate, i), todayIso));
  }
  const endDateExclusive = addDaysToIsoDate(anchorIsoDate, dayCount);
  const startAtUtc =
    localDateTimeToUtcIso(`${anchorIsoDate}T00:00`, safeTz) ?? new Date().toISOString();
  const endAtUtc =
    localDateTimeToUtcIso(`${endDateExclusive}T00:00`, safeTz) ??
    new Date(Date.now() + dayCount * 86400000).toISOString();

  return {
    startAtUtc: startAtUtc.replace(/\.\d{3}Z$/, "Z"),
    endAtUtc: endAtUtc.replace(/\.\d{3}Z$/, "Z"),
    days
  };
}

export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  return addDaysToIsoDate(isoDate, deltaDays);
}
