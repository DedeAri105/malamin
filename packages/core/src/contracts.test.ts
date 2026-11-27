import { describe, expect, it } from "vitest";
import {
  createTaskDraftSchema,
  errorEnvelopeSchema,
  registerSchema,
  tagSchema,
  tagsSchema
} from "./contracts";

describe("canonical contracts", () => {
  it("accepts a local account registration", () => {
    expect(
      registerSchema.parse({
        display_name: "Rani",
        timezone: "Asia/Jakarta",
        pin: "246810"
      }).display_name
    ).toBe("Rani");
  });

  it("rejects a short PIN", () => {
    expect(() =>
      registerSchema.parse({
        display_name: "Rani",
        timezone: "Asia/Jakarta",
        pin: "1234"
      })
    ).toThrow();
  });

  it("accepts a structured manual draft", () => {
    const draft = createTaskDraftSchema.parse({
      title: "Presentasi Etika Profesi",
      tags: ["  Kuliah ", "SPK", "kuliah"],
      priority: "high",
      energy_requirement: "medium"
    });

    expect(draft.title).toBe("Presentasi Etika Profesi");
    expect(draft.tags).toEqual(["kuliah", "spk"]);
    expect(draft.priority).toBe("high");
  });

  it("validates, normalizes, dedupes, and caps tags", () => {
    expect(tagSchema.parse("  Kerja_Tim-1 ")).toBe("kerja_tim-1");
    expect(tagsSchema.parse(["Kuliah", "kuliah", "SPK 2"])).toEqual(["kuliah", "spk 2"]);
    expect(() => tagSchema.parse("")).toThrow();
    expect(() => tagSchema.parse("-mulai-dash")).toThrow();
    expect(() => tagSchema.parse("a".repeat(33))).toThrow();
    expect(() =>
      tagsSchema.parse(["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"])
    ).toThrow();
  });

  it("keeps requestId as the documented error exception", () => {
    const error = errorEnvelopeSchema.parse({
      code: "INVALID_REQUEST",
      message: "Permintaan tidak valid.",
      retryable: false,
      details: {},
      requestId: "req_12345678"
    });

    expect(error.requestId).toBe("req_12345678");
  });
});
