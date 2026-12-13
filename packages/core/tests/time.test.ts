import { describe, expect, it } from "vitest";
import {
  AppError,
  isEndAfterStart,
  getLocalDayBounds,
  isValidIanaZone,
  resolveTimeWindow,
  type ResolverAvailability,
  type TimeResolverContext
} from "../src/index";

const JAKARTA: ResolverAvailability = {
  timezone: "Asia/Jakarta",
  sleep_start: "23:00",
  sleep_end: "06:00",
  weekly_windows: [{ day: 4, start: "06:00", end: "09:00" }]
};

const NOW = "2026-11-25T13:00:00Z";

function contextWith(
  availability: ResolverAvailability | null,
  commitments: Array<{ start_at: string; end_at: string }> = []
): TimeResolverContext {
  return { availability, commitments };
}

function expectAppError(work: () => unknown, statusCode: number, code: string): void {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.statusCode).toBe(statusCode);
    expect(appError.code).toBe(code);
    return;
  }
  throw new Error("expected AppError");
}

describe("time resolver: explicit windows", () => {
  it("resolves an explicit UTC window", () => {
    const result = resolveTimeWindow(
      {
        start_at: "2026-11-25T01:00:00Z",
        end_at: "2026-11-25T02:30:00Z",
        timezone: "Asia/Jakarta"
      },
      contextWith(null)
    );

    expect(result.status).toBe("resolved");
    expect(result.start_at).toBe("2026-11-25T01:00:00Z");
    expect(result.end_at).toBe("2026-11-25T02:30:00Z");
    expect(result.source_window).toBe("explicit");
    expect(result.requires_confirmation).toBe(false);
  });

  it("rejects an explicit window whose end is not after start", () => {
    expectAppError(
      () =>
        resolveTimeWindow(
          {
            start_at: "2026-11-25T02:00:00Z",
            end_at: "2026-11-25T02:00:00Z",
            timezone: "Asia/Jakarta"
          },
          contextWith(null)
        ),
      422,
      "INVALID_TIME_WINDOW"
    );
  });

  it("asks for the missing half of an explicit window", () => {
    const result = resolveTimeWindow(
      { start_at: "2026-11-25T02:00:00Z", timezone: "Asia/Jakarta" },
      contextWith(null)
    );

    expect(result.status).toBe("needs_clarification");
    expect(result.source_window).toBe("explicit");
    expect(result.start_at).toBeNull();
  });

  it("rejects mixing an expression with explicit bounds", () => {
    expectAppError(
      () =>
        resolveTimeWindow(
          {
            expression: "45 menit",
            start_at: "2026-11-25T02:00:00Z",
            end_at: "2026-11-25T03:00:00Z",
            timezone: "Asia/Jakarta"
          },
          contextWith(null)
        ),
      400,
      "INVALID_REQUEST"
    );
  });

  it("rejects an invalid IANA timezone", () => {
    expectAppError(
      () => resolveTimeWindow({ expression: "malam ini", timezone: "Mars/Olympus" }, contextWith(null)),
      422,
      "VALIDATION_FAILED"
    );
  });
});

describe("time resolver: Indonesian expressions", () => {
  it("resolves 'malam ini' up to the sleep boundary", () => {
    const result = resolveTimeWindow(
      { expression: "malam ini", now: NOW, timezone: "Asia/Jakarta" },
      contextWith(JAKARTA)
    );

    expect(result.status).toBe("resolved");
    expect(result.start_at).toBe("2026-11-25T13:15:00Z");
    expect(result.end_at).toBe("2026-11-25T16:00:00Z");
    expect(result.source_window).toBe("routine");
    expect(result.assumptions.join(" ")).toContain("15 menit");
  });

  it("does not assume a free night without availability", () => {
    const result = resolveTimeWindow(
      { expression: "malam ini", now: NOW, timezone: "Asia/Jakarta" },
      contextWith(null)
    );

    expect(result.status).toBe("needs_clarification");
    expect(result.start_at).toBeNull();
    expect(result.end_at).toBeNull();
    expect(result.assumptions[0]).toContain("tidak dianggap bebas");
    expect(result.assumptions[0]).not.toMatch(/\b(start_at|end_at|availability)\b/);
  });

  it("caps a night duration at the sleep boundary", () => {
    const result = resolveTimeWindow(
      { expression: "malam ini 5 jam", now: NOW, timezone: "Asia/Jakarta" },
      contextWith(JAKARTA)
    );

    expect(result.status).toBe("resolved");
    expect(result.start_at).toBe("2026-11-25T13:15:00Z");
    expect(result.end_at).toBe("2026-11-25T16:00:00Z");
    expect(result.requires_confirmation).toBe(true);
    expect(result.assumptions.join(" ")).toContain("dipangkas");
  });

  it("resolves 'besok pagi' from a matching weekly window", () => {
    const result = resolveTimeWindow(
      { expression: "besok pagi", now: NOW, timezone: "Asia/Jakarta" },
      contextWith(JAKARTA)
    );

    expect(result.status).toBe("resolved");
    expect(result.start_at).toBe("2026-11-25T23:00:00Z");
    expect(result.end_at).toBe("2026-11-26T02:00:00Z");
    expect(result.source_window).toBe("routine");
  });

  it("resolves 'besok pagi jam delapan' to the stated clock", () => {
    const result = resolveTimeWindow(
      { expression: "besok pagi jam delapan", now: NOW, timezone: "Asia/Jakarta" },
      contextWith(JAKARTA)
    );

    expect(result.status).toBe("resolved");
    expect(result.start_at).toBe("2026-11-26T01:00:00Z");
    expect(result.end_at).toBe("2026-11-26T02:00:00Z");
  });

  it("resolves 'jam delapan 45 menit' to the next occurrence and asks for confirmation", () => {
    const result = resolveTimeWindow(
      { expression: "jam delapan 45 menit", now: NOW, timezone: "Asia/Jakarta" },
      contextWith(JAKARTA)
    );

    expect(result.status).toBe("resolved");
    expect(result.start_at).toBe("2026-11-26T01:00:00Z");
    expect(result.end_at).toBe("2026-11-26T01:45:00Z");
    expect(result.source_window).toBe("explicit");
    expect(result.requires_confirmation).toBe(true);
  });

  it("asks for a duration when only a clock is given", () => {
    const result = resolveTimeWindow(
      { expression: "jam delapan", now: NOW, timezone: "Asia/Jakarta" },
      contextWith(JAKARTA)
    );

    expect(result.status).toBe("needs_clarification");
    expect(result.start_at).toBe("2026-11-26T01:00:00Z");
    expect(result.end_at).toBeNull();
  });

  it("resolves a bare duration from now plus prep time", () => {
    const result = resolveTimeWindow(
      { expression: "45 menit", now: NOW, timezone: "Asia/Jakarta" },
      contextWith(null)
    );

    expect(result.status).toBe("resolved");
    expect(result.start_at).toBe("2026-11-25T13:15:00Z");
    expect(result.end_at).toBe("2026-11-25T14:00:00Z");
    expect(result.source_window).toBe("now");
  });

  it("asks for clarification on an unknown expression", () => {
    const result = resolveTimeWindow(
      { expression: "ntar sore", now: NOW, timezone: "Asia/Jakarta" },
      contextWith(JAKARTA)
    );

    expect(result.status).toBe("needs_clarification");
    expect(result.source_window).toBeNull();
  });

  it("states that resolution follows the routine timezone when it differs from the request", () => {
    const result = resolveTimeWindow(
      { expression: "malam ini", now: NOW, timezone: "UTC" },
      contextWith(JAKARTA)
    );

    expect(result.status).toBe("resolved");
    expect(result.requires_confirmation).toBe(true);
    expect(result.assumptions.join(" ")).toContain("resolusi memakai Asia/Jakarta");
  });
});

describe("time resolver: cross-midnight and DST", () => {
  it("keeps a cross-midnight night window on the correct local dates", () => {
    const result = resolveTimeWindow(
      { expression: "malam ini", now: "2026-11-25T15:00:00Z", timezone: "Asia/Jakarta" },
      contextWith({ ...JAKARTA, sleep_start: "00:30", sleep_end: "07:00" })
    );

    expect(result.status).toBe("resolved");
    expect(result.start_at).toBe("2026-11-25T15:15:00Z");
    expect(result.end_at).toBe("2026-11-25T17:30:00Z");
  });

  it("uses the wake boundary when asking after midnight", () => {
    const result = resolveTimeWindow(
      { expression: "malam ini", now: "2026-11-25T17:30:00Z", timezone: "Asia/Jakarta" },
      contextWith(JAKARTA)
    );

    expect(result.status).toBe("resolved");
    expect(result.start_at).toBe("2026-11-25T17:45:00Z");
    expect(result.end_at).toBe("2026-11-25T23:00:00Z");
  });

  it("handles a DST spring-forward boundary deterministically", () => {
    const result = resolveTimeWindow(
      { expression: "malam ini", now: "2026-03-08T06:30:00Z", timezone: "America/New_York" },
      contextWith({
        timezone: "America/New_York",
        sleep_start: "03:00",
        sleep_end: "07:00",
        weekly_windows: []
      })
    );

    expect(result.status).toBe("resolved");
    expect(result.start_at).toBe("2026-03-08T06:45:00Z");
    expect(result.end_at).toBe("2026-03-08T07:00:00Z");
  });
});

describe("time resolver: commitments", () => {
  it("subtracts an overlapping commitment and asks for confirmation", () => {
    const result = resolveTimeWindow(
      {
        start_at: "2026-11-25T13:00:00Z",
        end_at: "2026-11-25T16:00:00Z",
        timezone: "Asia/Jakarta"
      },
      contextWith(null, [{ start_at: "2026-11-25T13:30:00Z", end_at: "2026-11-25T14:00:00Z" }])
    );

    expect(result.status).toBe("resolved");
    expect(result.start_at).toBe("2026-11-25T13:00:00Z");
    expect(result.end_at).toBe("2026-11-25T13:30:00Z");
    expect(result.requires_confirmation).toBe(true);
    expect(result.assumptions.join(" ")).toContain("commitment");
  });

  it("returns clarification when commitments consume the whole window", () => {
    const result = resolveTimeWindow(
      {
        start_at: "2026-11-25T13:00:00Z",
        end_at: "2026-11-25T14:00:00Z",
        timezone: "Asia/Jakarta"
      },
      contextWith(null, [{ start_at: "2026-11-25T13:00:00Z", end_at: "2026-11-25T14:00:00Z" }])
    );

    expect(result.status).toBe("needs_clarification");
    expect(result.assumptions[0]).toContain("commitment");
  });
});

describe("isEndAfterStart", () => {
  it("compares instants using their offsets", () => {
    expect(isEndAfterStart("2026-11-25T10:00:00Z", "2026-11-25T17:30:00+07:00")).toBe(true);
    expect(isEndAfterStart("2026-11-25T10:00:00Z", "2026-11-25T10:00:00Z")).toBe(false);
    expect(isEndAfterStart("not-a-date", "2026-11-25T10:00:00Z")).toBe(false);
  });
});

describe("timezone helpers", () => {
  it("accepts IANA zone names and rejects runtime aliases", () => {
    expect(isValidIanaZone("Asia/Jakarta")).toBe(true);
    expect(isValidIanaZone("UTC")).toBe(true);
    expect(isValidIanaZone("local")).toBe(false);
    expect(isValidIanaZone("system")).toBe(false);
    expect(isValidIanaZone("Bogus/Zone")).toBe(false);
  });

  it("computes a seven-day week end in local calendar days across DST", () => {
    const bounds = getLocalDayBounds(new Date("2026-03-07T12:00:00Z"), "America/New_York");

    expect(bounds.dayStartIso).toBe("2026-03-07T05:00:00Z");
    expect(bounds.dayEndIso).toBe("2026-03-08T05:00:00Z");
    // DST starts on 2026-03-08, so the local week ends at 00:00 EDT, not 8 UTC days later.
    expect(bounds.weekEndIso).toBe("2026-03-14T04:00:00Z");
  });
});
