import { DateTime } from "luxon";
import type {
  CaptureClarificationQuestion,
  ClarificationQuestionField,
  Energy,
  Priority
} from "./contracts";
import { DEFAULT_PLANNER_POLICY } from "./domain";
import { createId } from "./ids";
import { isValidIanaZone } from "./time";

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

export type DeterministicCaptureExtraction = {
  title: string;
  estimate_minutes: number | null;
  deadline: string | null;
  start_at: string | null;
  end_at: string | null;
  time_expression: string | null;
  priority: Priority;
  energy_requirement: Energy;
  notes: string;
  assumptions: string[];
  clarification_questions: string[];
  requires_confirmation: boolean;
};

const WEEKDAY_TOKENS: ReadonlyArray<readonly [string, number, string]> = [
  ["senin|monday", 1, "Senin"],
  ["selasa|tuesday", 2, "Selasa"],
  ["rabu|wednesday", 3, "Rabu"],
  ["kamis|thursday", 4, "Kamis"],
  ["jumat|jum'at|friday", 5, "Jumat"],
  ["sabtu|saturday", 6, "Sabtu"],
  ["minggu|ahad|sunday", 7, "Minggu"]
];

const WEEKDAY_MAP: ReadonlyArray<readonly [RegExp, number, string]> = WEEKDAY_TOKENS.map(
  ([tokens, weekday, label]) => [new RegExp(`\\b(${tokens})\\b`, "i"), weekday, label] as const
);

const ALL_WEEKDAY_SOURCE = WEEKDAY_TOKENS.map(([tokens]) => tokens).join("|");
const MONTH_NAME_SOURCE =
  "jan(?:uari)?|january|feb(?:ruari)?|february|mar(?:et)?|march|apr(?:il)?|mei|may|jun(?:i)?|june|jul(?:i)?|july|agu(?:stus)?|agt|aug(?:ust)?|sep(?:t(?:ember)?)?|okt(?:ober)?|oct(?:ober)?|nov(?:ember)?|des(?:ember)?|dec(?:ember)?";
const MONTH_NAME_TO_NUMBER: Readonly<Record<string, number>> = {
  jan: 1,
  januari: 1,
  january: 1,
  feb: 2,
  februari: 2,
  february: 2,
  mar: 3,
  maret: 3,
  march: 3,
  apr: 4,
  april: 4,
  mei: 5,
  may: 5,
  jun: 6,
  juni: 6,
  june: 6,
  jul: 7,
  juli: 7,
  july: 7,
  agu: 8,
  agt: 8,
  agustus: 8,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oct: 10,
  oktober: 10,
  october: 10,
  nov: 11,
  november: 11,
  des: 12,
  dec: 12,
  desember: 12,
  december: 12
};
const NAMED_DATE_RE = new RegExp(
  `\\b(\\d{1,2})\\s+(${MONTH_NAME_SOURCE})(?:\\s+(\\d{4}))?\\b`,
  "i"
);
const BESOK_WEEKDAY_RE = new RegExp(
  `\\b(besok\\s+(?:hari\\s+)?(?:${ALL_WEEKDAY_SOURCE})|(?:hari\\s+)?(?:${ALL_WEEKDAY_SOURCE})\\s+besok)\\b`,
  "i"
);

function parseExplicitClock(text: string): { hour: number; minute: number } | null {
  const isoLocalTime = /\b\d{4}-\d{2}-\d{2}[T\s](\d{1,2})[:.](\d{2})(?::\d{2})?(?!Z)\b/.exec(text);
  if (isoLocalTime) {
    const hour = Number(isoLocalTime[1]);
    const minute = Number(isoLocalTime[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return { hour, minute };
    }
  }

  const match =
    /\b(?:jam|pukul|at)\s+(\d{1,2})(?:[:.](\d{1,2}))?(?:\s*(pagi|siang|sore|malam|am|pm))?\b/i.exec(
      text
    );
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.toLowerCase();

  if (minute < 0 || minute > 59) return null;

  if (meridiem === "am") {
    if (hour < 1 || hour > 12) return null;
    if (hour === 12) hour = 0;
  } else if (meridiem === "pm") {
    if (hour < 1 || hour > 12) return null;
    if (hour < 12) hour += 12;
  } else if (meridiem === "pagi") {
    if (hour === 12) hour = 0;
  } else if (meridiem === "siang") {
    if (hour >= 1 && hour <= 5) hour += 12;
  } else if (meridiem === "sore") {
    if (hour >= 1 && hour <= 7) hour += 12;
  } else if (meridiem === "malam") {
    if (hour === 12) hour = 0;
    else if (hour >= 1 && hour <= 11) hour += 12;
  }

  if (hour >= 0 && hour <= 23) {
    return { hour, minute };
  }
  return null;
}

export function extractDurationMinutes(text: string): number | null {
  // Match combined hour+minute and decimal hour durations BEFORE stripping clock phrases
  // so "1 jam 30 menit" is never misread as clock "jam 30".
  const hourMin =
    /\b(\d{1,2})\s*(?:jam|hours?|hrs?|h)\s*(?:dan\s+)?(\d{1,2})\s*(?:menit|mnt|minutes?|mins?|m)\b/i.exec(
      text
    );
  if (hourMin) {
    const total = Number(hourMin[1]) * 60 + Number(hourMin[2]);
    if (total >= 5 && total <= 1440) return total;
  }

  const decimalHours = /\b(\d{1,2})[.,](\d{1,2})\s*(?:jam|hours?|hrs?)\b/i.exec(text);
  if (decimalHours) {
    const total = Math.round(Number(`${decimalHours[1]}.${decimalHours[2]}`) * 60);
    if (total >= 5 && total <= 1440) return total;
  }

  const halfHour = /\b(?:(\d{1,2})\s+)?setengah\s+jam\b/i.exec(text);
  if (halfHour) {
    const total = (halfHour[1] ? Number(halfHour[1]) * 60 : 0) + 30;
    if (total >= 5 && total <= 1440) return total;
  }

  // Strip ISO datetimes and explicit clock expressions like "jam 10 pagi" or "pukul 14:30"
  const withoutClocks = text
    .replace(/\b\d{4}-\d{2}-\d{2}(?:[T\s]\d{1,2}[:.]\d{2}(?::\d{2})?Z?)?\b/gi, " ")
    .replace(
      /\b(?:jam|pukul|at)\s+\d{1,2}(?:[:.]\d{1,2})?(?:\s*(?:pagi|siang|sore|malam|wib|wita|wit|am|pm))?\b(?!\s*(?:menit|mnt|minutes?|mins?|m)\b)/gi,
      " "
    );

  const hours = /\b(\d{1,2})\s*(?:jam|hours?|hrs?)\b/i.exec(withoutClocks);
  const minutes = /\b(\d{1,3})\s*(?:menit|mnt|minutes?|mins?)\b/i.exec(withoutClocks);
  if (hours || minutes) {
    const total = (hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0);
    if (total >= 5 && total <= 1440) return total;
  }

  return null;
}

function extractTimeExpression(text: string, hasDeadline: boolean): string | null {
  if (/\b(malam\s+ini|nanti\s+malam|tonight)\b/i.test(text)) return "malam ini";
  if (/\b(besok\s+pagi|pagi\s+besok|tomorrow\s+morning)\b/i.test(text)) return "besok pagi";
  if (!hasDeadline) {
    const clockMatch = /\b(?:jam|pukul)\s+\d{1,2}(?:[:.]\d{1,2})?\b/i.exec(text);
    if (clockMatch) return clockMatch[0];
  }
  return null;
}

function toUtcIso(dt: DateTime): string {
  return dt.toUTC().toISO({ suppressMilliseconds: true }) as string;
}

export function extractDeadlineFromText(
  text: string,
  timezone: string,
  nowIso?: string
): { deadline: string | null; assumption: string | null; inferredHour: boolean } {
  const zone = isValidIanaZone(timezone) ? timezone : "UTC";
  const nowUtc = nowIso ? DateTime.fromISO(nowIso, { zone: "utc" }) : DateTime.utc();
  const nowLocal = (nowUtc.isValid ? nowUtc : DateTime.utc()).setZone(zone);
  const explicitClock = parseExplicitClock(text);
  const defaultHour = explicitClock?.hour ?? 17;
  const defaultMinute = explicitClock?.minute ?? 0;

  const isoFull = /\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z)\b/.exec(text);
  if (isoFull) {
    const parsed = DateTime.fromISO(isoFull[1]!, { zone: "utc" });
    if (parsed.isValid) {
      return { deadline: toUtcIso(parsed), assumption: null, inferredHour: false };
    }
  }

  const isoDate = /\b(\d{4}-\d{2}-\d{2})\b/.exec(text);
  if (isoDate) {
    const parsed = DateTime.fromISO(isoDate[1]!, { zone });
    if (parsed.isValid) {
      const target = parsed.set({
        hour: defaultHour,
        minute: defaultMinute,
        second: 0,
        millisecond: 0
      });
      return {
        deadline: toUtcIso(target),
        assumption: explicitClock
          ? null
          : `Jam tenggat tidak disebutkan untuk tanggal ${isoDate[1]}; sementara diasumsikan pukul 17:00 waktu lokal (${zone}) dan perlu dikonfirmasi.`,
        inferredHour: explicitClock === null
      };
    }
  }

  const namedDate = NAMED_DATE_RE.exec(text);
  if (namedDate) {
    const day = Number(namedDate[1]);
    const monthName = namedDate[2]!.toLowerCase();
    const month = MONTH_NAME_TO_NUMBER[monthName];
    const explicitYear = namedDate[3] ? Number(namedDate[3]) : null;
    if (month !== undefined && day >= 1 && day <= 31) {
      let target = DateTime.fromObject(
        {
          year: explicitYear ?? nowLocal.year,
          month,
          day,
          hour: defaultHour,
          minute: defaultMinute,
          second: 0,
          millisecond: 0
        },
        { zone }
      );
      if (target.isValid && explicitYear === null && target < nowLocal) {
        target = target.plus({ years: 1 });
      }
      if (target.isValid) {
        return {
          deadline: toUtcIso(target),
          assumption: explicitClock
            ? null
            : `Jam tenggat tidak disebutkan untuk "${namedDate[0]}"; sementara diasumsikan ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}) dan perlu dikonfirmasi.`,
          inferredHour: explicitClock === null
        };
      }
    }
  }

  const inDays = /\b(\d{1,2})\s*(?:hari\s+lagi|days?\s+from\s+now|days?)\b/i.exec(text);
  if (inDays) {
    const days = Number(inDays[1]);
    if (days >= 1 && days <= 365) {
      const target = nowLocal
        .plus({ days })
        .set({ hour: defaultHour, minute: defaultMinute, second: 0, millisecond: 0 });
      return {
        deadline: toUtcIso(target),
        assumption: explicitClock
          ? `Tenggat "${inDays[0]}" diselesaikan ke ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}).`
          : `Jam tenggat tidak disebutkan untuk "${inDays[0]}"; sementara diasumsikan ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}) dan perlu dikonfirmasi.`,
        inferredHour: explicitClock === null
      };
    }
  }

  if (/\b(minggu\s+depan|pekan\s+depan|next\s+week)\b/i.test(text)) {
    const target = nowLocal
      .plus({ days: 7 })
      .set({ hour: defaultHour, minute: defaultMinute, second: 0, millisecond: 0 });
    return {
      deadline: toUtcIso(target),
      assumption: explicitClock
        ? `Tenggat "minggu depan" diselesaikan ke ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}).`
        : `Jam tenggat tidak disebutkan untuk "minggu depan"; sementara diasumsikan ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}) dan perlu dikonfirmasi.`,
      inferredHour: explicitClock === null
    };
  }

  if (/\b(lusa|day\s+after\s+tomorrow)\b/i.test(text)) {
    const target = nowLocal
      .plus({ days: 2 })
      .set({ hour: defaultHour, minute: defaultMinute, second: 0, millisecond: 0 });
    return {
      deadline: toUtcIso(target),
      assumption: explicitClock
        ? `Tenggat "lusa" diselesaikan ke ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}).`
        : `Jam tenggat tidak disebutkan untuk "lusa"; sementara diasumsikan ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}) dan perlu dikonfirmasi.`,
      inferredHour: explicitClock === null
    };
  }

  const besokWeekdayMatch = BESOK_WEEKDAY_RE.exec(text);
  if (besokWeekdayMatch) {
    const matchedPhrase = besokWeekdayMatch[1] ?? besokWeekdayMatch[0];
    for (const [pattern, weekday, label] of WEEKDAY_MAP) {
      if (pattern.test(matchedPhrase)) {
        let delta = (weekday - nowLocal.weekday + 7) % 7;
        if (delta === 0) delta = 7;
        const target = nowLocal
          .plus({ days: delta })
          .set({ hour: defaultHour, minute: defaultMinute, second: 0, millisecond: 0 });
        const displayPhrase = /^\s*besok\b/i.test(matchedPhrase)
          ? `besok ${label}`
          : `${label} besok`;
        return {
          deadline: toUtcIso(target),
          assumption: explicitClock
            ? `Tenggat "${displayPhrase}" diselesaikan ke ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}).`
            : `Jam tenggat tidak disebutkan untuk "${displayPhrase}"; sementara diasumsikan ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}) dan perlu dikonfirmasi.`,
          inferredHour: explicitClock === null
        };
      }
    }
  }

  if (/\b(besok|tomorrow)\b/i.test(text)) {
    const target = nowLocal
      .plus({ days: 1 })
      .set({ hour: defaultHour, minute: defaultMinute, second: 0, millisecond: 0 });
    return {
      deadline: toUtcIso(target),
      assumption: explicitClock
        ? `Tenggat "besok" diselesaikan ke ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}).`
        : `Jam tenggat tidak disebutkan untuk "besok"; sementara diasumsikan ${target.toISODate()} pukul 17:00 (${zone}) dan perlu dikonfirmasi.`,
      inferredHour: explicitClock === null
    };
  }

  if (/\b(hari\s+ini|today)\b/i.test(text)) {
    const target = nowLocal.set({
      hour: explicitClock?.hour ?? 21,
      minute: explicitClock?.minute ?? 0,
      second: 0,
      millisecond: 0
    });
    const adjusted = target <= nowLocal ? nowLocal.plus({ hours: 2 }) : target;
    return {
      deadline: toUtcIso(adjusted),
      assumption: explicitClock
        ? `Tenggat hari ini diselesaikan ke ${adjusted.toFormat("yyyy-MM-dd HH:mm")} (${zone}).`
        : `Jam tenggat tidak disebutkan untuk hari ini; sementara diasumsikan ${adjusted.toFormat("yyyy-MM-dd HH:mm")} (${zone}) dan perlu dikonfirmasi.`,
      inferredHour: explicitClock === null
    };
  }

  for (const [pattern, weekday, label] of WEEKDAY_MAP) {
    if (pattern.test(text)) {
      let delta = (weekday - nowLocal.weekday + 7) % 7;
      if (delta === 0) delta = 7;
      const target = nowLocal
        .plus({ days: delta })
        .set({ hour: defaultHour, minute: defaultMinute, second: 0, millisecond: 0 });
      return {
        deadline: toUtcIso(target),
        assumption: explicitClock
          ? `Tenggat hari ${label} diselesaikan ke ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}).`
          : `Jam tenggat tidak disebutkan untuk hari ${label}; sementara diasumsikan ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}) dan perlu dikonfirmasi.`,
        inferredHour: explicitClock === null
      };
    }
  }

  return { deadline: null, assumption: null, inferredHour: false };
}

const COMMENTARY_CLAUSE = /^(aku|saya|gue|gw|kami|baru|masih|sudah|lagi|soalnya|karena|tapi)\b/i;

/**
 * Splits a capture sentence into the task phrase and trailing first-person commentary
 * ("Presentasi Etika Profesi Kamis depan, aku baru punya kerangkanya").
 * The commentary is not part of the title; it is kept as draft notes.
 */
export function extractExplicitRangeFromText(
  text: string,
  timezone: string,
  nowIso?: string
): { start_at: string; end_at: string; deadline: string } | null {
  const rangeMatch =
    /\b(?:jam|pukul|at)?\s*(\d{1,2})(?:[:.](\d{1,2}))?\s*(?:-|–|—|sampai|hingga|to)\s*(\d{1,2})(?:[:.](\d{1,2}))?\b/i.exec(
      text
    );
  if (!rangeMatch) return null;

  const startClock = parseExplicitClock(rangeMatch[0]);
  if (!startClock) return null;
  const startHour = Number(rangeMatch[1]);
  const startMinute = Number(rangeMatch[2] ?? 0);
  const endHour = Number(rangeMatch[3]);
  const endMinute = Number(rangeMatch[4] ?? 0);
  if (startMinute > 59 || endMinute > 59 || endHour > 23 || startHour > 23) return null;

  const zone = isValidIanaZone(timezone) ? timezone : "UTC";
  const nowUtc = nowIso ? DateTime.fromISO(nowIso, { zone: "utc" }) : DateTime.utc();
  const nowLocal = (nowUtc.isValid ? nowUtc : DateTime.utc()).setZone(zone);
  const resolvedDeadline = extractDeadlineFromText(text, timezone, nowIso).deadline;
  if (!resolvedDeadline) return null;
  const start = DateTime.fromISO(resolvedDeadline, { zone: "utc" }).setZone(zone);
  if (!start.isValid) return null;

  let end = start.set({
    hour: endHour,
    minute: endMinute,
    second: 0,
    millisecond: 0
  });
  if (end <= start) end = end.plus({ days: 1 });
  if (!end.isValid || startClock.hour !== start.hour || startClock.minute !== start.minute) return null;

  return {
    start_at: toUtcIso(start),
    end_at: toUtcIso(end),
    deadline: toUtcIso(start)
  };
}

function splitTitleFromCommentary(rawText: string): { taskText: string; commentary: string | null } {
  const parts = rawText.split(/[,;]/);
  if (parts.length === 1) return { taskText: rawText, commentary: null };

  const kept: string[] = [];
  let commentary: string | null = null;
  for (const part of parts) {
    const clause = part.trim();
    if (!clause) continue;
    if (COMMENTARY_CLAUSE.test(clause)) {
      commentary = [commentary, clause].filter(Boolean).join(", ");
      continue;
    }
    kept.push(clause);
  }
  return {
    taskText: kept.length > 0 ? kept.join(", ") : rawText,
    commentary
  };
}

function cleanTitle(rawText: string): string {
  let cleaned = rawText.replace(/\s+/g, " ").trim();

  // Drop conversational openers so first-person framing below can be recognized.
  cleaned = cleaned.replace(/^(?:ok|oke|okay|ya|yah|siap|nah|jadi)\b[\s,.:;-]*/i, "").trim();

  // Drop a leading meta sentence ("Aku ada tugas yang harus dikumpulkan nih.") when a
  // following sentence actually names the activity.
  const sentences = cleaned.split(/(?<=[.!?])\s+/);
  if (sentences.length > 1 && /^(aku|saya|gue|gw|kami)\b/i.test(sentences[0] ?? "")) {
    cleaned = sentences.slice(1).join(" ").trim();
  }

  // Strip duration clauses (e.g. ", butuh 45 menit", "selama 1,5 jam", "1 jam 30 menit", "90 menit")
  cleaned = cleaned.replace(
    /(?:[,;:-]\s*|\s+)?\b(?:(?:butuh|selama|kira-?kira|sekitar|kurang\s+lebih|estimasi|durasi)\s+(?:waktu\s+)?)?(?:\d{1,2}\s*(?:jam|hours?|hrs?|h)\s*(?:dan\s+)?\d{1,2}\s*(?:menit|mnt|minutes?|mins?|m)|\d{1,2}[.,]\d{1,2}\s*(?:jam|hours?|hrs?)|(?:\d{1,2}\s+)?setengah\s+jam|\d{1,2}\s*(?:jam|hours?|hrs?)|\d{1,3}\s*(?:menit|mnt|minutes?|mins?))\b/gi,
    " "
  );

  // Strip ISO datetimes / dates (with optional local time)
  cleaned = cleaned.replace(
    /\b(?:(?:untuk|pada|di|sebelum|sampai|hingga|deadline|tenggat|target)\s+)?\d{4}-\d{2}-\d{2}(?:[T\s]\d{1,2}[:.]\d{2}(?::\d{2})?Z?)?\b/gi,
    " "
  );

  // Strip named dates such as "3 Des 2026" or "3 December 2026: Tutup Pendaftaran".
  cleaned = cleaned.replace(
    new RegExp(
      `\\b(?:(?:untuk|pada|di|sebelum|sampai|hingga|deadline|tenggat|target)\\s+)?\\d{1,2}\\s+(?:${MONTH_NAME_SOURCE})(?:\\s+\\d{4})?(?:\\s*:\\s*[^,;]+)?`,
      "gi"
    ),
    " "
  );

  // Strip explicit time ranges before the single-clock rule leaves the end time behind.
  cleaned = cleaned.replace(
    /\b(?:jam|pukul|at)?\s*\d{1,2}(?:[:.]\d{1,2})?\s*(?:-|–|—|sampai|hingga|to)\s*\d{1,2}(?:[:.]\d{1,2})?(?:\s*(?:pagi|siang|sore|malam|wib|wita|wit|am|pm))?\b/gi,
    " "
  );

  // Strip explicit clock phrases (e.g. "jam 10 pagi", "pukul 14:30 WIB")
  cleaned = cleaned.replace(
    /\b(?:(?:pada|di|sebelum|sampai|hingga|mulai)\s+)?(?:jam|pukul|at)\s+\d{1,2}(?:[:.]\d{1,2})?(?:\s*(?:pagi|siang|sore|malam|wib|wita|wit|am|pm))?\b/gi,
    " "
  );

  // Normalize whitespace after stripping durations/ISO/clocks so paired relative-date + time-of-day phrases stay contiguous
  cleaned = cleaned.replace(/\s+/g, " ").trim();

  // Strip Indonesian "besok <weekday>" / "<weekday> besok" phrases before standalone "besok" or weekday stripping
  cleaned = cleaned.replace(
    new RegExp(
      `\\b(?:(?:untuk|pada|di|sebelum|sampai|hingga|deadline|tenggat|target)\\s+)?(?:besok\\s+(?:hari\\s+)?(?:${ALL_WEEKDAY_SOURCE})|(?:hari\\s+)?(?:${ALL_WEEKDAY_SOURCE})\\s+besok)(?:\\s+(?:pagi|siang|sore|malam|morning|afternoon|evening|night))?\\b`,
      "gi"
    ),
    " "
  );

  // Strip relative date/time phrases (including paired time-of-day words like "besok sore", "pagi ini")
  cleaned = cleaned.replace(
    /\b(?:(?:untuk|pada|di|sebelum|sampai|hingga|deadline|tenggat|target)\s+)?(?:(?:minggu\s+depan|pekan\s+depan|next\s+week|day\s+after\s+tomorrow|lusa|besok|tomorrow|hari\s+ini|today|\d{1,2}\s*(?:hari\s+lagi|days?\s+from\s+now|days?))(?:\s+(?:pagi|siang|sore|malam|morning|afternoon|evening|night))?|(?:pagi|siang|sore|malam)\s+(?:besok|lusa|ini|nanti)|nanti\s+(?:pagi|siang|sore|malam)|tomorrow\s+(?:morning|afternoon|evening|night)|tonight)\b/gi,
    " "
  );

  // Strip weekday phrases (e.g. "hari jumat", "senin", "Kamis depan sore")
  cleaned = cleaned.replace(
    /\b(?:(?:untuk|pada|di|sebelum|sampai|hingga|deadline|tenggat|target)\s+)?(?:hari\s+)?(?:senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu|ahad|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s+depan)?(?:\s+(?:pagi|siang|sore|malam|morning|afternoon|evening|night))?\b/gi,
    " "
  );

  // A weekday/date that lost its head ("Kamis depan" / "besok sore") leaves a dangling tail
  cleaned = cleaned.replace(/\s*\b(?:depan|besok|nanti)\b(?:\s+(?:pagi|siang|sore|malam))?\s*$/i, "");

  // Normalize spacing/boundary punctuation before stripping conversational framing
  cleaned = cleaned
    .replace(/\s+/g, " ")
    .replace(/^[\s,.;:!?–—-]+|[\s,.;:!?–—-]+$/g, "")
    .trim();

  // Strip request prefixes and first-person framing ("besok saya ada presentasi ..." -> "presentasi ...")
  cleaned = cleaned
    .replace(
      /^(?:tolong\s+|bantu\s+|mau\s+|ingin\s+|tambah(kan)?\s+(?:tugas|kegiatan)\s+)/i,
      ""
    )
    .replace(
      /^(?:aku|saya|gue|gw|kami)\s+(?:ada|punya|harus|mau|ingin|perlu|lagi|sedang)\s+/i,
      ""
    )
    .replace(/^(?:ada|punya)\s+(?=\S)/i, "")
    .replace(
      /\s+(?:deadline\s*nya|deadlinenya|tenggat\s*nya|tenggatnya|yang\s+harus\s+(?:di)?kumpulkan)\s*$/i,
      ""
    )
    .replace(/\s+(?:nih|sih|ya|deh|dong|kok)\s*$/i, "")
    .trim();

  // Normalize punctuation and dangling connectors at boundaries
  cleaned = cleaned
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/^[\s,.;:!?–—-]+|[\s,.;:!?–—-]+$/g, "")
    .replace(/\s+(?:pada|di|untuk|sebelum|sampai|hingga|selama|butuh|dan|dengan)$/i, "")
    .replace(/^(?:dan|dengan|untuk|pada)\s+/i, "")
    .replace(/^[\s,.;:!?–—-]+|[\s,.;:!?–—-]+$/g, "")
    .trim();

  if (cleaned.length > 0) {
    cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }

  const capped = cleaned.slice(0, 200).trim();
  return capped.length > 0 ? capped : rawText.trim().slice(0, 200);
}

/**
 * Deterministic rule-based capture extraction fallback.
 * Works with zero AI provider configured and never claims AI parsing.
 */
export function sanitizeCaptureTitle(rawTitle: string): string {
  return cleanTitle(rawTitle);
}

export function extractDeterministicCapture(input: {
  text: string;
  timezone: string;
  now?: string;
}): DeterministicCaptureExtraction {
  const { taskText, commentary } = splitTitleFromCommentary(input.text);
  const title = cleanTitle(taskText);
  const estimate_minutes = extractDurationMinutes(input.text);
  const explicitRange = extractExplicitRangeFromText(input.text, input.timezone, input.now);
  const { deadline, assumption: deadlineAssumption } = explicitRange
    ? { deadline: explicitRange.deadline, assumption: null }
    : extractDeadlineFromText(input.text, input.timezone, input.now);
  const time_expression = extractTimeExpression(input.text, deadline !== null);

  let priority: Priority = "medium";
  if (/\b(urgent|penting|segera|kritis|darurat|high\s+priority|lomba|kompetisi|ujian|presentasi)\b/i.test(input.text)) {
    priority = "high";
  } else if (/\b(santai|rendah|low\s+priority|tidak\s+mendesak)\b/i.test(input.text)) {
    priority = "low";
  }

  let energy_requirement: Energy = "medium";
  if (/\b(berat|fokus\s+tinggi|deep\s+work|sulit|kompleks)\b/i.test(input.text)) {
    energy_requirement = "high";
  } else if (/\b(ringan|santai|mudah|cepat)\b/i.test(input.text)) {
    energy_requirement = "low";
  }

  const assumptions: string[] = [];
  if (deadlineAssumption) assumptions.push(deadlineAssumption);

  const clarification_questions: string[] = [];
  if (estimate_minutes === null) {
    clarification_questions.push("Kira-kira butuh berapa menit untuk menyelesaikan kegiatan ini?");
  }
  if (deadline === null) {
    clarification_questions.push("Apakah kegiatan ini memiliki tenggat waktu tertentu?");
  }

  return {
    title,
    estimate_minutes,
    deadline,
    start_at: explicitRange?.start_at ?? null,
    end_at: explicitRange?.end_at ?? null,
    time_expression,
    priority,
    energy_requirement,
    notes: commentary ?? "",
    assumptions,
    clarification_questions: clarification_questions.slice(0, 3),
    requires_confirmation: assumptions.length > 0 || clarification_questions.length > 0
  };
}

export type ClarificationQuestionInput = string | { question: string; options?: string[] };

const DEADLINE_QUESTION_RE =
  /(?:tenggat|deadline|kapan|tanggal|\b(?:senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu|ahad|besok|lusa|jan|feb|mar|apr|mei|jun|jul|agu|sep|okt|nov|des|januari|februari|maret|april|juni|juli|agustus|september|oktober|november|desember)\b)/i;

const CHOICE_DATE_OR_NUM_START_RE =
  /^(?:besok|lusa|hari\s+ini|minggu\s+depan|pekan\s+depan|senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu|ahad|\d+)\b/i;

function sanitizeQuestionOptions(rawOptions?: readonly string[]): string[] | undefined {
  if (!rawOptions || rawOptions.length === 0) return undefined;
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawOptions) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.replace(/\s+/g, " ").trim();
    if (trimmed.length < 1 || trimmed.length > 120) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    deduped.push(trimmed);
    if (deduped.length >= 5) break;
  }
  return deduped.length >= 2 ? deduped : undefined;
}

function extractChoiceOptionsFromQuestion(question: string): string[] | undefined {
  const withoutTrailing = question.replace(/[?.!]+$/g, "").replace(/\s+/g, " ").trim();
  if (!/\s+(?:atau|or)\s+/i.test(withoutTrailing)) return undefined;
  if (
    /^(?:kapan|berapa|bagaimana|mengapa|kenapa|siapa|apa\s+saja)\b/i.test(withoutTrailing) &&
    !withoutTrailing.includes(":")
  ) {
    return undefined;
  }

  let body = withoutTrailing;
  const colonIdx = body.lastIndexOf(":");
  if (colonIdx !== -1 && /\s+(?:atau|or)\s+/i.test(body.slice(colonIdx + 1))) {
    body = body.slice(colonIdx + 1).trim();
  }

  body = body
    .replace(
      /^(?:(?:apakah\s+)?maksudnya|apakah|maksud\s+kamu|pilih(?:\s+salah\s+satu)?|mana\s+yang\s+benar|untuk)\s+/i,
      ""
    )
    .trim();

  const orParts = body.split(/\s+(?:atau|or)\s+/i);
  if (orParts.length < 2) return undefined;

  const candidates: string[] = [];
  for (let i = 0; i < orParts.length - 1; i += 1) {
    const part = orParts[i]!.trim();
    if (part.includes(",")) {
      for (const sub of part.split(",")) {
        const cleaned = sub.trim();
        if (cleaned) candidates.push(cleaned);
      }
    } else if (part) {
      candidates.push(part);
    }
  }
  const lastPart = orParts[orParts.length - 1]!.trim();
  if (lastPart) candidates.push(lastPart);

  if (candidates.length === 2) {
    let left = candidates[0]!;
    const right = candidates[1]!;

    if (/^['"]/.test(right)) {
      const quoteIdx = left.search(/['"]/);
      if (quoteIdx > 0) {
        left = left.slice(quoteIdx).trim();
      }
    } else if (CHOICE_DATE_OR_NUM_START_RE.test(right)) {
      const match = new RegExp(
        `\\b(?:besok|lusa|hari\\s+ini|minggu\\s+depan|pekan\\s+depan|${ALL_WEEKDAY_SOURCE}|\\d+)\\b`,
        "i"
      ).exec(left);
      if (match && match.index > 0) {
        left = left.slice(match.index).trim();
      }
    }
    candidates[0] = left;
  }

  return sanitizeQuestionOptions(candidates);
}

/**
 * Builds structured blocking clarification questions (max 3 per turn).
 */
export function buildBlockingClarificationQuestions(input: {
  deadline: string | null;
  estimate_minutes: number | null;
  timeWindowNeedsClarification: boolean;
  aiQuestions?: readonly ClarificationQuestionInput[];
  maxQuestions?: number;
}): CaptureClarificationQuestion[] {
  const cap = Math.max(1, Math.min(3, input.maxQuestions ?? 3));
  const questions: CaptureClarificationQuestion[] = [];

  if (input.aiQuestions && input.aiQuestions.length > 0) {
    for (const rawItem of input.aiQuestions) {
      if (questions.length >= cap) break;
      const questionText = (typeof rawItem === "string" ? rawItem : rawItem.question).trim();
      if (!questionText) continue;
      const explicitOptions =
        typeof rawItem === "string" ? undefined : sanitizeQuestionOptions(rawItem.options);
      const options = explicitOptions ?? extractChoiceOptionsFromQuestion(questionText);

      const lower = questionText.toLowerCase();
      if (DEADLINE_QUESTION_RE.test(lower)) {
        questions.push({
          id: createId("q"),
          code: "MISSING_DEADLINE",
          question: questionText,
          field: "deadline",
          ...(options ? { options } : {})
        });
      } else if (/menit|durasi|lama|estimasi/.test(lower)) {
        questions.push({
          id: createId("q"),
          code: "MISSING_ESTIMATE",
          question: questionText,
          field: "estimate_minutes",
          ...(options ? { options } : {})
        });
      } else if (/jam|jendela|window|waktu/.test(lower)) {
        questions.push({
          id: createId("q"),
          code: "AMBIGUOUS_TIME_WINDOW",
          question: questionText,
          field: "time_window",
          ...(options ? { options } : {})
        });
      } else {
        questions.push({
          id: createId("q"),
          code: "CLARIFY_DETAILS",
          question: questionText,
          field: "notes",
          ...(options ? { options } : {})
        });
      }
    }
    return questions.slice(0, cap);
  }

  if (input.timeWindowNeedsClarification) {
    questions.push({
      id: createId("q"),
      code: "AMBIGUOUS_TIME_WINDOW",
      question: "Jam mulai dan selesai mana yang tersedia untuk jendela waktu tersebut?",
      field: "time_window"
    });
  }

  // A missing deadline/estimate is NOT blocking: quick capture must still produce an
  // editable draft (PRODUCT.md "quick capture ... langsung disimpan sebagai draft").
  // Those gaps surface as `missing_fields` on the draft, not as questions.
  return questions.slice(0, cap);
}

function parseClarificationTimeOnly(
  answer: string
): { hour: number; minute: number; inferredFromPeriod: boolean } | null {
  const normalized = answer.trim().toLowerCase();
  const hasRangeOrBound =
    /\b(?:sebelum|setelah|sesudah|antara|sampai|hingga|s\.?d\.?|before|after)\b/.test(
      normalized
    ) || /\d{1,2}[:.]\d{2}\s*[-–—]\s*\d{1,2}[:.]\d{2}/.test(normalized);

  if (!hasRangeOrBound) {
    const explicit = parseExplicitClock(answer);
    if (explicit) {
      return { ...explicit, inferredFromPeriod: false };
    }
    const bareClock = /^\s*(\d{1,2})[:.](\d{2})(?:\s*(?:wib|wita|wit))?\s*$/i.exec(answer);
    if (bareClock) {
      const hour = Number(bareClock[1]);
      const minute = Number(bareClock[2]);
      if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        return { hour, minute, inferredFromPeriod: false };
      }
    }
  }

  if (/\b(?:tengah\s+malam|midnight|23[:.]59)\b/.test(normalized)) {
    return { hour: 23, minute: 59, inferredFromPeriod: true };
  }
  if (/\bsiang\s*\/\s*sore\b|\b12[:.]00\s*[-–—]\s*18[:.]00\b/.test(normalized)) {
    return { hour: 15, minute: 0, inferredFromPeriod: true };
  }
  if (/\bpagi\b|\bsebelum\s+12[:.]00\b/.test(normalized)) {
    return {
      hour: /\bsebelum\s+12[:.]00\b/.test(normalized) ? 10 : 9,
      minute: 0,
      inferredFromPeriod: true
    };
  }
  if (/\bsiang\b/.test(normalized)) {
    return { hour: 13, minute: 0, inferredFromPeriod: true };
  }
  if (/\bsore\b/.test(normalized)) {
    return { hour: 16, minute: 0, inferredFromPeriod: true };
  }
  if (/\bmalam\b|\bsetelah\s+18[:.]00\b/.test(normalized)) {
    return { hour: 20, minute: 0, inferredFromPeriod: true };
  }

  return null;
}

/**
 * Strictly parses a single clarification answer for ONLY the field that was asked.
 * Never fabricates or modifies any field that was not asked.
 */
export function parseClarificationAnswerForField(input: {
  field: ClarificationQuestionField;
  answer: string;
  timezone: string;
  nowIso: string;
  existingDeadline?: string | null;
}): {
  resolved: boolean;
  deadline?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  estimate_minutes?: number | null;
  notes?: string;
  assumption?: string | null;
} {
  const answer = input.answer.trim();
  if (!answer) return { resolved: false };

  if (input.field === "deadline") {
    if (/^(tidak\s+ada|belum\s+ada|tanpa\s+tenggat|none|no\s+deadline|-)$/i.test(answer)) {
      return {
        resolved: true,
        deadline: null,
        assumption: "Pengguna mengonfirmasi kegiatan belum memiliki tenggat waktu tetap."
      };
    }
    const extracted = extractDeadlineFromText(answer, input.timezone, input.nowIso);
    if (extracted.deadline) {
      return {
        resolved: true,
        deadline: extracted.deadline,
        assumption: extracted.assumption
      };
    }

    const timeOnly = parseClarificationTimeOnly(answer);
    if (timeOnly) {
      const zone = isValidIanaZone(input.timezone) ? input.timezone : "UTC";
      const nowUtc = DateTime.fromISO(input.nowIso, { zone: "utc" });
      const nowLocal = (nowUtc.isValid ? nowUtc : DateTime.utc()).setZone(zone);
      const existingDt = input.existingDeadline
        ? DateTime.fromISO(input.existingDeadline, { zone: "utc" }).setZone(zone)
        : null;
      const baseDt = existingDt && existingDt.isValid ? existingDt : nowLocal;
      let target = baseDt.set({
        hour: timeOnly.hour,
        minute: timeOnly.minute,
        second: 0,
        millisecond: 0
      });
      if ((!existingDt || !existingDt.isValid) && target <= nowLocal) {
        target = target.plus({ days: 1 });
      }
      return {
        resolved: true,
        deadline: toUtcIso(target),
        assumption: `Jam tenggat dari jawaban "${answer}" diselesaikan ke ${target.toFormat("yyyy-MM-dd HH:mm")} (${zone}).`
      };
    }

    return { resolved: false };
  }

  if (input.field === "estimate_minutes") {
    const parsed = extractDurationMinutes(answer);
    if (parsed !== null) {
      return { resolved: true, estimate_minutes: parsed };
    }
    const bareNumber = /^\d{1,4}$/.exec(answer);
    if (bareNumber) {
      const value = Number(bareNumber[0]);
      if (value >= 5 && value <= 1440) {
        return { resolved: true, estimate_minutes: value };
      }
    }
    return { resolved: false };
  }

  if (input.field === "time_window") {
    const range = extractExplicitRangeFromText(answer, input.timezone, input.nowIso);
    if (range) {
      return {
        resolved: true,
        deadline: range.deadline,
        start_at: range.start_at,
        end_at: range.end_at,
        assumption: null
      };
    }
    const extracted = extractDeadlineFromText(answer, input.timezone, input.nowIso);
    return {
      resolved: true,
      deadline: extracted.deadline ?? undefined,
      assumption: extracted.assumption
    };
  }

  if (input.field === "notes") {
    const isActionOnly =
      /^(?:ya|yes|oke|ok|siap|lanjut|boleh|tidak|no|nggak|enggak)(?:[\s,.;!-]+(?:buatkan|dibuatkan|lakukan|silakan|teruskan|lanjutkan))?[\s.!]*$/i.test(
        answer.trim()
      );
    return isActionOnly ? { resolved: true } : { resolved: true, notes: answer };
  }

  return { resolved: false };
}
