import { describe, expect, it } from "vitest";
import { decodeCursor, encodeCursor } from "../src/pagination";

describe("pagination cursors", () => {
  it("round-trips cursor values outside Latin1", () => {
    const values = { start_at: "2026-11-26T10:00:00Z", id: "tugas-é-日本語-🚀" };
    expect(decodeCursor(encodeCursor(values))).toEqual(values);
  });

  it("rejects malformed cursors", () => {
    expect(() => decodeCursor("not-a-cursor")).toThrow();
  });
});
