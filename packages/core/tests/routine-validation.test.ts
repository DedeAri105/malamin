import { describe, expect, it } from "vitest";
import {
  findNextAvailableWeeklySlot,
  validateRoutineWeeklyWindows,
  type RoutineValidationIssue,
  type RoutineWeeklyWindowInput
} from "../src/index";

function issuesFor(
  sleepStart: string,
  sleepEnd: string,
  weeklyWindows: readonly RoutineWeeklyWindowInput[]
): RoutineValidationIssue[] {
  return validateRoutineWeeklyWindows({ sleepStart, sleepEnd, weeklyWindows });
}

describe("validateRoutineWeeklyWindows with sleep crossing midnight (22:30–06:00)", () => {
  it("rejects a slot that starts before wake-up (05:30–08:00)", () => {
    const issues = issuesFor("22:30", "06:00", [{ day: 1, start: "05:30", end: "08:00" }]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ day: 1, slotIndex: 0, code: "sleep_overlap" });
    expect(issues[0].message).toContain("05:30–08:00");
    expect(issues[0].message).toContain("menabrak jam tidur (22:30–06:00)");
  });

  it("rejects a slot that runs into bedtime (21:00–23:00)", () => {
    const issues = issuesFor("22:30", "06:00", [{ day: 2, start: "21:00", end: "23:00" }]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ day: 2, slotIndex: 0, code: "sleep_overlap" });
  });

  it("accepts a slot exactly filling the active interval (06:00–22:30)", () => {
    expect(issuesFor("22:30", "06:00", [{ day: 1, start: "06:00", end: "22:30" }])).toEqual([]);
  });
});

describe("validateRoutineWeeklyWindows with same-day sleep (01:00–08:00)", () => {
  it("rejects a slot overlapping the end of sleep (07:00–09:00)", () => {
    const issues = issuesFor("01:00", "08:00", [{ day: 3, start: "07:00", end: "09:00" }]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ day: 3, slotIndex: 0, code: "sleep_overlap" });
  });

  it("accepts slots touching the sleep boundaries (00:00–01:00 and 08:00–12:00)", () => {
    expect(
      issuesFor("01:00", "08:00", [
        { day: 3, start: "00:00", end: "01:00" },
        { day: 3, start: "08:00", end: "12:00" }
      ])
    ).toEqual([]);
  });
});

describe("validateRoutineWeeklyWindows range checks", () => {
  it("reports invalid_range for start === end and start after end", () => {
    const equal = issuesFor("22:30", "06:00", [{ day: 0, start: "12:00", end: "12:00" }]);
    expect(equal).toMatchObject([{ day: 0, slotIndex: 0, code: "invalid_range" }]);

    const reversed = issuesFor("22:30", "06:00", [{ day: 0, start: "13:00", end: "12:00" }]);
    expect(reversed).toMatchObject([{ day: 0, slotIndex: 0, code: "invalid_range" }]);
    expect(reversed[0].message).toContain("13:00–12:00");
  });

  it("reports invalid_range defensively for unparseable times", () => {
    const issues = issuesFor("22:30", "06:00", [
      { day: 5, start: "24:00", end: "12:00" },
      { day: 5, start: "9:00", end: "12:00" }
    ]);
    expect(issues).toHaveLength(2);
    expect(issues.every((issue) => issue.code === "invalid_range")).toBe(true);
  });

  it("does not run overlap checks for invalid_range slots", () => {
    // 23:00–22:00 would also cross bedtime, and 10:00–09:00 would precede the
    // valid 09:30–11:00 slot; neither may produce sleep/slot overlap issues.
    const issues = issuesFor("22:30", "06:00", [
      { day: 1, start: "10:00", end: "09:00" },
      { day: 1, start: "09:30", end: "11:00" },
      { day: 1, start: "23:00", end: "22:00" }
    ]);
    expect(issues).toHaveLength(2);
    expect(issues.every((issue) => issue.code === "invalid_range")).toBe(true);
  });
});

describe("validateRoutineWeeklyWindows slot overlaps", () => {
  it("rejects overlapping slots on the same day (08:00–13:00 vs 12:00–15:00)", () => {
    const issues = issuesFor("22:30", "06:00", [
      { day: 4, start: "08:00", end: "13:00" },
      { day: 4, start: "12:00", end: "15:00" }
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ day: 4, slotIndex: 1, code: "slot_overlap" });
    expect(issues[0].message).toContain("12:00–15:00");
  });

  it("accepts back-to-back slots on the same day (08:00–12:00, 12:00–15:00)", () => {
    expect(
      issuesFor("22:30", "06:00", [
        { day: 4, start: "08:00", end: "12:00" },
        { day: 4, start: "12:00", end: "15:00" }
      ])
    ).toEqual([]);
  });

  it("uses the per-day input position as slotIndex, not the global index", () => {
    const issues = issuesFor("22:30", "06:00", [
      { day: 1, start: "08:00", end: "13:00" },
      { day: 2, start: "08:00", end: "13:00" },
      { day: 1, start: "12:00", end: "15:00" }
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ day: 1, slotIndex: 1, code: "slot_overlap" });
  });

  it("detects overlaps after sorting by start, regardless of input order", () => {
    const issues = issuesFor("22:30", "06:00", [
      { day: 6, start: "12:00", end: "15:00" },
      { day: 6, start: "08:00", end: "13:00" }
    ]);
    expect(issues).toHaveLength(1);
    // slotIndex stays the per-day input position of the later-starting slot.
    expect(issues[0]).toMatchObject({ day: 6, slotIndex: 0, code: "slot_overlap" });
  });

  it("does not flag identical times on different days", () => {
    expect(
      issuesFor("22:30", "06:00", [
        { day: 1, start: "08:00", end: "13:00" },
        { day: 2, start: "12:00", end: "15:00" }
      ])
    ).toEqual([]);
  });
});

describe("findNextAvailableWeeklySlot", () => {
  it("returns the full active interval for an empty cross-midnight day", () => {
    expect(
      findNextAvailableWeeklySlot({ sleepStart: "22:30", sleepEnd: "06:00", dayWindows: [] })
    ).toEqual({ start: "06:00", end: "22:30" });
  });

  it("returns the longest active segment for an empty same-day-sleep day", () => {
    // Segments are 00:00–01:00 (1h) and 08:00–23:59 (~16h); longest wins.
    expect(
      findNextAvailableWeeklySlot({ sleepStart: "01:00", sleepEnd: "08:00", dayWindows: [] })
    ).toEqual({ start: "08:00", end: "23:59" });
    // Late-evening sleep: the morning segment is the longest one.
    expect(
      findNextAvailableWeeklySlot({ sleepStart: "22:00", sleepEnd: "23:00", dayWindows: [] })
    ).toEqual({ start: "00:00", end: "22:00" });
  });

  it("continues right after the last slot with the same duration", () => {
    expect(
      findNextAvailableWeeklySlot({
        sleepStart: "22:30",
        sleepEnd: "06:00",
        dayWindows: [{ day: 1, start: "06:00", end: "09:00" }]
      })
    ).toEqual({ start: "09:00", end: "12:00" });
  });

  it("clamps the continuation to the end of the active segment", () => {
    expect(
      findNextAvailableWeeklySlot({
        sleepStart: "22:30",
        sleepEnd: "06:00",
        dayWindows: [{ day: 1, start: "20:00", end: "22:00" }]
      })
    ).toEqual({ start: "22:00", end: "22:30" });
  });

  it("continues after the last slot even when windows are unsorted", () => {
    expect(
      findNextAvailableWeeklySlot({
        sleepStart: "22:30",
        sleepEnd: "06:00",
        dayWindows: [
          { day: 1, start: "09:00", end: "12:00" },
          { day: 1, start: "06:00", end: "09:00" }
        ]
      })
    ).toEqual({ start: "12:00", end: "15:00" });
  });

  it("returns null when the day is full", () => {
    expect(
      findNextAvailableWeeklySlot({
        sleepStart: "22:30",
        sleepEnd: "06:00",
        dayWindows: [{ day: 1, start: "06:00", end: "22:30" }]
      })
    ).toBeNull();
  });

  it("returns null when the last slot ends at a same-day sleep boundary", () => {
    expect(
      findNextAvailableWeeklySlot({
        sleepStart: "01:00",
        sleepEnd: "08:00",
        dayWindows: [{ day: 1, start: "00:00", end: "01:00" }]
      })
    ).toBeNull();
  });

  it("never suggests a range overlapping sleep or an existing slot", () => {
    // Existing slot already runs into sleep: no segment contains it.
    expect(
      findNextAvailableWeeklySlot({
        sleepStart: "22:30",
        sleepEnd: "06:00",
        dayWindows: [{ day: 1, start: "05:30", end: "08:00" }]
      })
    ).toBeNull();
  });
});
