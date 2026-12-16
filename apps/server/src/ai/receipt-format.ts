import { isValidIanaZone } from "@malamin/core";

const DAY_SHORT = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"] as const;
const MONTH_SHORT = [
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

const INDONESIA_ZONE_LABELS: Readonly<Record<string, string>> = {
  "Asia/Jakarta": "WIB",
  "Asia/Pontianak": "WIB",
  "Asia/Makassar": "WITA",
  "Asia/Jayapura": "WIT"
};

type LocalDateParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

function localParts(ms: number, timezone: string): LocalDateParts {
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

function dateLabel(parts: LocalDateParts): string {
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  const dayName = DAY_SHORT[weekday] ?? "Hari";
  const monthName = MONTH_SHORT[(parts.month ?? 1) - 1] ?? String(parts.month);
  return `${dayName}, ${parts.day} ${monthName} ${parts.year}`;
}

function clockLabel(parts: LocalDateParts): string {
  return `${pad2(parts.hour)}.${pad2(parts.minute)}`;
}

function dateKey(parts: LocalDateParts): string {
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

function zoneLabel(timezone: string): string {
  return INDONESIA_ZONE_LABELS[timezone] ?? timezone;
}

/**
 * Formats a UTC instant range as a concise local schedule label, e.g.
 * `Kam, 17 Des 2026, 16.30–18.30 WIB` or a cross-midnight range with both dates.
 */
export function formatLocalScheduleRange(
  startAt: string,
  endAt: string,
  timezone: string
): string {
  const startMs = Date.parse(startAt);
  const endMs = Date.parse(endAt);
  const safeTimezone = isValidIanaZone(timezone) ? timezone : "UTC";
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return `${startAt} – ${endAt}`;
  }
  try {
    const start = localParts(startMs, safeTimezone);
    const end = localParts(endMs, safeTimezone);
    const zone = zoneLabel(safeTimezone);
    if (dateKey(start) === dateKey(end)) {
      return `${dateLabel(start)}, ${clockLabel(start)}–${clockLabel(end)} ${zone}`;
    }
    return `${dateLabel(start)}, ${clockLabel(start)} – ${dateLabel(end)}, ${clockLabel(end)} ${zone}`;
  } catch {
    return `${startAt} – ${endAt}`;
  }
}

export function formatBlockKindLabel(kind: "fixed" | "flexible"): "Tetap" | "Fleksibel" {
  return kind === "fixed" ? "Tetap" : "Fleksibel";
}
