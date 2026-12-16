import { describe, expect, it } from "vitest";
import {
  DIGEST_COMPACT_MAX_DAYS,
  DIGEST_COMPACT_WINDOW_DAYS,
  DIGEST_STANDARD_WINDOW_DAYS,
  buildContextDigest
} from "../src/ai/context-digest";

const NOW = "2026-12-12T03:00:00Z"; // 10:00 WIB, Sabtu
const TIMEZONE = "Asia/Jakarta";

const baseInput = {
  now: NOW,
  timezone: TIMEZONE,
  profile: {
    sleep_start: "23:00",
    sleep_end: "06:00",
    focus_start: "08:00",
    focus_end: "17:00",
    preferred_session_minutes: 45
  },
  commitments: [
    {
      title: "Kuliah Basis Data",
      start_at: "2026-12-12T09:00:00+07:00", // 02:00Z
      end_at: "2026-12-12T10:30:00+07:00",
      block_kind: "fixed" as const
    }
  ],
  sessions: [
    {
      title: "Belajar UAS",
      start_at: "2026-12-12T13:00:00+07:00",
      end_at: "2026-12-12T14:00:00+07:00"
    }
  ]
};

describe("context digest", () => {
  it("builds a pure 7-day standard digest with local time, weekday, profile, busy and free slots", () => {
    const digest = buildContextDigest({ ...baseInput, windowDays: DIGEST_STANDARD_WINDOW_DAYS });

    expect(digest.compact).toBe(false);
    expect(digest.window_days).toBe(7);
    expect(digest.timezone).toBe(TIMEZONE);
    expect(digest.local_now).toBe("2026-12-12 10:00");
    expect(digest.day_of_week).toBe("Sabtu");
    expect(digest.profile).toMatchObject({
      sleep_start: "23:00",
      sleep_end: "06:00",
      focus_start: "08:00",
      focus_end: "17:00",
      preferred_session_minutes: 45
    });
    expect(digest.days).toHaveLength(7);
    expect(digest.days.map((day) => day.date)).toEqual([
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18"
    ]);

    const today = digest.days[0]!;
    expect(today.day_name).toBe("Sabtu");
    expect(today.busy.map((item) => `${item.kind}:${item.title}`)).toEqual([
      "commitment:Kuliah Basis Data",
      "session:Belajar UAS"
    ]);
    // Awake 06:00-23:00 minus 02:00Z-03:30Z and 06:00Z-07:00Z.
    expect(today.free.map((slot) => slot.minutes).reduce((sum, m) => sum + m, 0)).toBe(
      17 * 60 - 90 - 60
    );
    expect(today.free.every((slot) => slot.minutes > 0)).toBe(true);
    expect(digest.text).toContain("Waktu lokal: 2026-12-12 10:00 (Sabtu)");
    expect(digest.text).toContain("Kuliah Basis Data");
    expect(digest.text).toContain("Belajar UAS");
    expect(digest.text).toContain("Peta 7 hari:");
  });

  it("uses compact rendering at the 4-day boundary and standard above it", () => {
    expect(DIGEST_COMPACT_MAX_DAYS).toBe(4);
    const compact = buildContextDigest({ ...baseInput, windowDays: DIGEST_COMPACT_WINDOW_DAYS });
    expect(compact.compact).toBe(true);
    expect(compact.days).toHaveLength(4);
    expect(compact.text).toContain("kosong");
    expect(compact.text).not.toContain("sibuk");

    const standard = buildContextDigest({ ...baseInput, windowDays: 5 });
    expect(standard.compact).toBe(false);
    expect(standard.days).toHaveLength(5);
    expect(standard.text).toContain("sibuk");
  });

  it("clamps the horizon to 1..7 days and defaults to 7", () => {
    expect(buildContextDigest(baseInput).window_days).toBe(7);
    expect(buildContextDigest({ ...baseInput, windowDays: 0 }).window_days).toBe(1);
    expect(buildContextDigest({ ...baseInput, windowDays: 99 }).window_days).toBe(7);
    expect(buildContextDigest({ ...baseInput, windowDays: 3.6 }).window_days).toBe(4);
  });

  it("states the sleep assumption when the profile is empty", () => {
    const digest = buildContextDigest({ now: NOW, timezone: TIMEZONE, windowDays: 1 });
    expect(digest.assumptions.join(" ")).toContain("23:00–06:00");
    expect(digest.text).toContain("Asumsi:");
  });

  it("rejects an invalid timezone", () => {
    expect(() => buildContextDigest({ now: NOW, timezone: "Mars/Olympus" })).toThrow(
      /Timezone IANA tidak valid/
    );
  });

  it("maps local dates to accurate weekday names around Thursday 17 Dec 2026", () => {
    const digest = buildContextDigest({
      now: "2026-12-16T22:36:00Z", // Kamis, 17 Des 2026 05:36 WIB
      timezone: TIMEZONE,
      windowDays: 7
    });
    expect(digest.local_now).toBe("2026-12-17 05:36");
    expect(digest.day_of_week).toBe("Kamis");
    expect(digest.days.map((day) => `${day.date}=${day.day_name}`).slice(0, 4)).toEqual([
      "2026-12-17=Kamis",
      "2026-12-18=Jumat",
      "2026-12-19=Sabtu",
      "2026-12-20=Minggu"
    ]);
    expect(digest.text).toContain(
      "Pemetaan tanggal → hari: 2026-12-17 = Kamis, 2026-12-18 = Jumat, 2026-12-19 = Sabtu"
    );
    expect(digest.text).toContain("- Kamis 17 Des 2026 (2026-12-17):");
    expect(digest.text).toContain("- Jumat 18 Des 2026 (2026-12-18):");
    expect(digest.text).toContain("- Sabtu 19 Des 2026 (2026-12-19):");
    expect(digest.text).not.toContain("Kam 18 Des");
    expect(digest.text).not.toContain("Jum 19 Des");
  });
});
