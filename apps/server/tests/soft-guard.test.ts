import { describe, expect, it } from "vitest";
import { runSoftGuard } from "../src/ai/soft-guard";

const TIMEZONE = "Asia/Jakarta";
const SLEEP = { start: "23:00", end: "06:00" };

function local(day: string, clock: string): string {
  return `${day}T${clock}:00+07:00`;
}

describe("soft guard", () => {
  it("flags a candidate that overlaps the sleep window and suggests a free gap", () => {
    const result = runSoftGuard({
      timezone: TIMEZONE,
      sleep: SLEEP,
      candidates: [
        {
          title: "Belajar malam",
          start_at: local("2026-12-12", "23:30"),
          end_at: local("2026-12-13", "00:30")
        }
      ]
    });

    expect(result.ok).toBe(false);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]).toMatchObject({
      type: "sleep",
      candidate_title: "Belajar malam",
      overlap_start_at: new Date(local("2026-12-12", "23:30")).toISOString(),
      overlap_end_at: new Date(local("2026-12-13", "00:30")).toISOString()
    });
    expect(result.conflicts[0]?.message).toContain("jam tidur");
    expect(result.suggested_free_slots.length).toBeGreaterThan(0);
    expect(result.suggested_free_slots[0]?.minutes).toBe(60);
  });

  it("flags a candidate that overlaps a fixed event", () => {
    const result = runSoftGuard({
      timezone: TIMEZONE,
      sleep: SLEEP,
      fixedEvents: [
        { title: "Rapat proyek", start_at: local("2026-12-12", "09:00"), end_at: local("2026-12-12", "10:00") }
      ],
      candidates: [
        { title: "Draft laporan", start_at: local("2026-12-12", "09:30"), end_at: local("2026-12-12", "10:30") }
      ]
    });

    expect(result.ok).toBe(false);
    expect(result.conflicts[0]).toMatchObject({
      type: "fixed_event",
      title: "Rapat proyek",
      overlap_start_at: new Date(local("2026-12-12", "09:30")).toISOString(),
      overlap_end_at: new Date(local("2026-12-12", "10:00")).toISOString()
    });
    expect(result.conflicts[0]?.message).toContain("Rapat proyek");
    expect(result.suggested_free_slots[0]?.minutes).toBe(60);
  });

  it("flags a candidate that overlaps an active scheduled block", () => {
    const result = runSoftGuard({
      timezone: TIMEZONE,
      sleep: SLEEP,
      activeBlocks: [
        { title: "Sesi fokus", start_at: local("2026-12-12", "13:00"), end_at: local("2026-12-12", "14:00") }
      ],
      candidates: [
        { title: "Review kode", start_at: local("2026-12-12", "13:30"), end_at: local("2026-12-12", "14:30") }
      ]
    });

    expect(result.ok).toBe(false);
    expect(result.conflicts[0]).toMatchObject({
      type: "active_block",
      title: "Sesi fokus"
    });
    expect(result.conflicts[0]?.message).toContain("blok terjadwal aktif");
  });

  it("returns no conflicts and no suggestions for a free candidate", () => {
    const result = runSoftGuard({
      timezone: TIMEZONE,
      sleep: SLEEP,
      fixedEvents: [
        { title: "Kuliah", start_at: local("2026-12-12", "09:00"), end_at: local("2026-12-12", "10:30") }
      ],
      activeBlocks: [
        { title: "Sesi fokus", start_at: local("2026-12-12", "13:00"), end_at: local("2026-12-12", "14:00") }
      ],
      candidates: [
        { title: "Olahraga", start_at: local("2026-12-12", "16:00"), end_at: local("2026-12-12", "17:00") }
      ]
    });

    expect(result.ok).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(result.suggested_free_slots).toEqual([]);
  });

  it("reports every conflicting candidate with its index", () => {
    const result = runSoftGuard({
      timezone: TIMEZONE,
      sleep: SLEEP,
      fixedEvents: [
        { title: "Kuliah", start_at: local("2026-12-12", "09:00"), end_at: local("2026-12-12", "10:30") }
      ],
      candidates: [
        { title: "Aman", start_at: local("2026-12-12", "15:00"), end_at: local("2026-12-12", "16:00") },
        { title: "Bentrok", start_at: local("2026-12-12", "10:00"), end_at: local("2026-12-12", "11:00") }
      ]
    });

    expect(result.ok).toBe(false);
    expect(result.conflicts.map((conflict) => conflict.candidate_index)).toEqual([1]);
  });
});
