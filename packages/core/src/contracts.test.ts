import { describe, expect, it } from "vitest";
import { createTaskDraftSchema, errorEnvelopeSchema, registerSchema } from "./contracts";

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
      priority: "high",
      energy_requirement: "medium"
    });

    expect(draft.title).toBe("Presentasi Etika Profesi");
    expect(draft.priority).toBe("high");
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
