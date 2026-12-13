import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import {
  AppError,
  assertTaskDraftTransition,
  assertTaskDraftStageable,
  availabilitySchema,
  canStageTaskDraft,
  canTransitionTaskDraft,
  clampPageLimit,
  createCommitmentSchema,
  decodeCursor,
  DEFAULT_AREA_NAME,
  DEFAULT_PAGE_LIMIT,
  DEFAULT_PLANNING_DEFAULTS,
  deriveDraftReadiness,
  encodeCursor,
  isRecurringWindowCrossingMidnight,
  MAX_PAGE_LIMIT,
  saveAvailabilitySchema,
  taskDraftSchema,
  taskSchema,
  timeResolutionRequestSchema,
  updateCommitmentSchema
} from "../src/index";

const TIMESTAMP = "2026-11-25T10:00:00Z";

describe("TaskDraft state machine", () => {
  it("allows only the canonical transitions", () => {
    expect(canTransitionTaskDraft("draft", "incomplete")).toBe(true);
    expect(canTransitionTaskDraft("draft", "ready")).toBe(true);
    expect(canTransitionTaskDraft("incomplete", "ready")).toBe(true);
    expect(canTransitionTaskDraft("ready", "staged")).toBe(true);
    expect(canTransitionTaskDraft("draft", "staged")).toBe(true);
    expect(canTransitionTaskDraft("incomplete", "staged")).toBe(true);
    expect(canTransitionTaskDraft("ready", "draft")).toBe(false);
    expect(canTransitionTaskDraft("staged", "ready")).toBe(false);
    expect(canTransitionTaskDraft("discarded", "ready")).toBe(false);
  });

  it("throws a domain conflict for an invalid transition", () => {
    try {
      assertTaskDraftTransition("ready", "draft");
      throw new Error("expected conflict");
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).statusCode).toBe(409);
      expect((error as AppError).code).toBe("CONSTRAINT_VIOLATION");
    }
  });

  it("marks every non-terminal draft stageable", () => {
    expect(canStageTaskDraft("draft")).toBe(true);
    expect(canStageTaskDraft("incomplete")).toBe(true);
    expect(canStageTaskDraft("ready")).toBe(true);
    expect(canStageTaskDraft("staged")).toBe(false);
    expect(canStageTaskDraft("discarded")).toBe(false);

    try {
      assertTaskDraftStageable("staged");
      throw new Error("expected conflict");
    } catch (error) {
      expect((error as AppError).code).toBe("CONSTRAINT_VIOLATION");
    }
  });

  it("derives readiness from estimate_minutes", () => {
    const ready = deriveDraftReadiness({ estimate_minutes: 30 });
    expect(ready.status).toBe("ready");
    expect(ready.missing_fields).toEqual([]);
    expect(ready.assumed_fields).toEqual([]);

    const incomplete = deriveDraftReadiness({ estimate_minutes: null });
    expect(incomplete.status).toBe("incomplete");
    expect(incomplete.missing_fields).toContain("estimate_minutes");
  });
});

describe("pagination helpers", () => {
  it("round-trips cursors", () => {
    const cursor = encodeCursor({ created_at: TIMESTAMP, id: "area_1" });
    expect(decodeCursor(cursor)).toEqual({ created_at: TIMESTAMP, id: "area_1" });
  });

  it("rejects malformed cursors", () => {
    try {
      decodeCursor("bukan-cursor");
      throw new Error("expected invalid cursor");
    } catch (error) {
      expect((error as AppError).code).toBe("INVALID_REQUEST");
      expect((error as AppError).statusCode).toBe(400);
    }
  });

  it("clamps limits to the contract range", () => {
    expect(clampPageLimit(undefined)).toBe(DEFAULT_PAGE_LIMIT);
    expect(clampPageLimit(500)).toBe(MAX_PAGE_LIMIT);
    expect(clampPageLimit(10)).toBe(10);
    expect(() => clampPageLimit(0)).toThrowError();
  });
});

describe("domain constants and helpers", () => {
  it("exposes the default Area contract", () => {
    expect(DEFAULT_AREA_NAME).toBe("Pribadi");
    expect(DEFAULT_PLANNING_DEFAULTS).toEqual({
      default_session_minutes: 50,
      break_minutes: 10
    });
  });

  it("detects recurring windows that cross midnight", () => {
    expect(isRecurringWindowCrossingMidnight("23:00", "06:00")).toBe(true);
    expect(isRecurringWindowCrossingMidnight("06:00", "09:00")).toBe(false);
  });
});

describe("shared contracts", () => {
  it("requires quiet hours on availability", () => {
    const availability = availabilitySchema.parse({
      id: "avl_1",
      account_id: "usr_1",
      timezone: "Asia/Jakarta",
      sleep_start: "23:00",
      sleep_end: "06:00",
      quiet_hours_start: "22:00",
      quiet_hours_end: "06:00",
      weekly_windows: [{ day: 4, start: "06:00", end: "09:00" }],
      version: 1,
      created_at: TIMESTAMP,
      updated_at: TIMESTAMP
    });

    expect(availability.quiet_hours_start).toBe("22:00");
    expect(availability.quiet_hours_end).toBe("06:00");
  });

  it("rejects availability input without quiet hours", () => {
    const result = saveAvailabilitySchema.safeParse({
      timezone: "Asia/Jakarta",
      sleep_start: "23:00",
      sleep_end: "06:00",
      weekly_windows: []
    });

    expect(result.success).toBe(false);
  });

  it("keeps preserved fields on TaskDraft and Task", () => {
    const draft = taskDraftSchema.parse({
      id: "tdr_1",
      account_id: "usr_1",
      title: "Makalah",
      tags: ["kuliah"],
      deadline: TIMESTAMP,
      estimate_minutes: 90,
      progress: 20,
      priority: "high",
      energy_requirement: "low",
      commitment_id: "cmt_1",
      notes: "Catatan",
      missing_fields: [],
      assumed_fields: [],
      source: "import",
      status: "ready",
      version: 1,
      created_at: TIMESTAMP,
      updated_at: TIMESTAMP
    });
    const task = taskSchema.parse({
      ...draft,
      id: "tsk_1",
      origin_draft_id: draft.id,
      status: "draft"
    });

    expect(task.tags).toEqual(["kuliah"]);
    expect(task.commitment_id).toBe("cmt_1");
    expect(task.notes).toBe("Catatan");
    expect(task.source).toBe("import");
    expect(task.priority).toBe("high");
  });

  it("rejects a commitment whose end is not after start", () => {
    expect(() =>
      createCommitmentSchema.parse({
        title: "Rapat",
        start_at: "2026-11-25T10:00:00Z",
        end_at: "2026-11-25T10:00:00Z"
      })
    ).toThrowError(ZodError);
  });

  it("rejects a commitment update whose end is not after start when both are supplied", () => {
    expect(() =>
      updateCommitmentSchema.parse({
        start_at: "2026-11-25T10:00:00Z",
        end_at: "2026-11-25T09:00:00Z"
      })
    ).toThrowError(ZodError);
    expect(() => updateCommitmentSchema.parse({ end_at: "2026-11-25T11:00:00Z" })).not.toThrow();
  });

  it("ignores client-supplied availability and commitments in time resolution input", () => {
    const parsed = timeResolutionRequestSchema.parse({
      expression: "malam ini",
      timezone: "Asia/Jakarta",
      availability: { sleep_start: "23:00" },
      commitments: [{ start_at: TIMESTAMP, end_at: TIMESTAMP }]
    }) as Record<string, unknown>;

    expect(parsed).toEqual({ expression: "malam ini", timezone: "Asia/Jakarta" });
    expect(parsed.availability).toBeUndefined();
    expect(parsed.commitments).toBeUndefined();
  });
});
