import { describe, expect, it } from "vitest";
import { resolveStreamParameters } from "../src/ai/parameter-resolver";

const limits = { maxOutputTokens: 1024 };

describe("resolveStreamParameters", () => {
  it("uses reasoning defaults for a reasoning model in auto mode", () => {
    const result = resolveStreamParameters({
      model: { reasoning: true, contextWindow: 200_000 },
      mode: "chat",
      limits,
      selection: { mode: "auto" }
    });

    expect(result).toEqual({
      maxTokens: 4096,
      thinkingLevel: "medium",
      contextProfile: "standard"
    });
    expect("temperature" in result).toBe(false);
  });

  it("uses temperature defaults for a non-reasoning model in auto mode", () => {
    const quick = resolveStreamParameters({
      model: { reasoning: false },
      mode: "quick",
      limits,
      selection: { mode: "auto" }
    });
    expect(quick).toEqual({
      maxTokens: 2048,
      temperature: 0.2,
      thinkingLevel: "off",
      contextProfile: "standard"
    });

    const chat = resolveStreamParameters({
      model: { reasoning: false },
      mode: "chat",
      limits,
      selection: { mode: "auto" }
    });
    expect(chat.temperature).toBe(0.4);
  });

  it("treats a missing reasoning capability as non-reasoning", () => {
    const result = resolveStreamParameters({
      model: {},
      mode: "quick",
      limits,
      selection: { mode: "auto" }
    });

    expect(result.thinkingLevel).toBe("off");
    expect(result.temperature).toBe(0.2);
  });

  it("marks a small context window as compact", () => {
    const result = resolveStreamParameters({
      model: { reasoning: false, contextWindow: 8_000 },
      mode: "chat",
      limits,
      selection: { mode: "auto" }
    });

    expect(result.contextProfile).toBe("compact");
  });

  it("applies manual overrides on a non-reasoning model", () => {
    const result = resolveStreamParameters({
      model: { reasoning: false },
      mode: "chat",
      limits,
      selection: {
        mode: "manual",
        overrides: { temperature: 1.5, max_output_tokens: 512, thinking_level: "high" }
      }
    });

    expect(result).toEqual({
      maxTokens: 512,
      temperature: 1.5,
      thinkingLevel: "high",
      contextProfile: "standard"
    });
  });

  it("drops temperature overrides for reasoning models and clamps output tokens", () => {
    const result = resolveStreamParameters({
      model: { reasoning: true },
      mode: "quick",
      limits,
      selection: {
        mode: "manual",
        overrides: { temperature: 1.5, max_output_tokens: 999_999 }
      }
    });

    expect(result.maxTokens).toBe(16_384);
    expect(result.thinkingLevel).toBe("low");
    expect("temperature" in result).toBe(false);
  });

  it("raises the output budget above the configured limit when reasoning needs it", () => {
    const result = resolveStreamParameters({
      model: { reasoning: true },
      mode: "plan",
      limits: { maxOutputTokens: 12_000 },
      selection: { mode: "auto" }
    });

    expect(result.maxTokens).toBe(12_000);
    expect(result.thinkingLevel).toBe("medium");
  });
});
