import { describe, expect, it } from "vitest";
import { localDateTimeToUtcIso } from "../src/utils/time";

describe("localDateTimeToUtcIso", () => {
  it("converts an unambiguous wall time", () => {
    expect(localDateTimeToUtcIso("2026-11-26T06:30", "Asia/Jakarta")).toBe(
      "2026-11-25T23:30:00.000Z"
    );
  });

  it("rejects a wall time that does not exist during spring DST", () => {
    expect(localDateTimeToUtcIso("2026-03-08T02:30", "America/New_York")).toBeNull();
  });

  it("rejects an ambiguous wall time during fall DST", () => {
    expect(localDateTimeToUtcIso("2026-11-01T01:30", "America/New_York")).toBeNull();
  });

  it("rejects impossible calendar dates", () => {
    expect(localDateTimeToUtcIso("2026-02-30T10:00", "Asia/Jakarta")).toBeNull();
  });
});
