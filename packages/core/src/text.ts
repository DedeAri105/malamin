const WEEKDAY_TOKENS = [
  "senin|monday",
  "selasa|tuesday",
  "rabu|wednesday",
  "kamis|thursday",
  "jumat|jum'at|friday",
  "sabtu|saturday",
  "minggu|ahad|sunday"
] as const;

const ALL_WEEKDAY_SOURCE = WEEKDAY_TOKENS.join("|");

const MONTH_NAME_SOURCE =
  "jan(?:uari)?|january|feb(?:ruari)?|february|mar(?:et)?|march|apr(?:il)?|mei|may|jun(?:i)?|june|jul(?:i)?|july|agu(?:stus)?|agt|aug(?:ust)?|sep(?:t(?:ember)?)?|okt(?:ober)?|oct(?:ober)?|nov(?:ember)?|des(?:ember)?|dec(?:ember)?";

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
 * Normalizes a free-form capture title: strips dates, durations, clock times, and
 * conversational framing, then caps the result at 200 characters.
 */
export function sanitizeCaptureTitle(rawTitle: string): string {
  return cleanTitle(rawTitle);
}
