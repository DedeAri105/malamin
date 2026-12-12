import { describe, expect, it } from "vitest";
import { resolveModelParameters } from "../src/model-parameters";

describe("resolveModelParameters", () => {
  it("uses reasoning defaults without emitting temperature", () => {
    const quick = resolveModelParameters({
      capabilities: { reasoning: true },
      mode: "quick",
      limits: { maxOutputTokens: 1024 },
      selectionMode: "auto"
    });
    expect(quick).toEqual({ maxTokens: 4096, thinkingLevel: "low", contextProfile: "standard" });
    expect(quick.temperature).toBeUndefined();
    expect("temperature" in quick).toBe(false);

    expect(
      resolveModelParameters({
        capabilities: { reasoning: true },
        mode: "chat",
        limits: { maxOutputTokens: 1024 },
        selectionMode: "auto"
      }).thinkingLevel
    ).toBe("medium");
    expect(
      resolveModelParameters({
        capabilities: { reasoning: true },
        mode: "plan",
        limits: { maxOutputTokens: 1024 },
        selectionMode: "auto"
      }).thinkingLevel
    ).toBe("medium");
  });

  it("keeps a provider output limit that is above the reasoning floor", () => {
    const result = resolveModelParameters({
      capabilities: { reasoning: true },
      mode: "chat",
      limits: { maxOutputTokens: 8000 },
      selectionMode: "auto"
    });
    expect(result.maxTokens).toBe(8000);
  });

  it("uses non-reasoning defaults per task mode", () => {
    const quick = resolveModelParameters({
      capabilities: { reasoning: false },
      mode: "quick",
      limits: { maxOutputTokens: 1024 },
      selectionMode: "auto"
    });
    expect(quick).toEqual({
      maxTokens: 2048,
      temperature: 0.2,
      thinkingLevel: "off",
      contextProfile: "standard"
    });

    for (const mode of ["chat", "plan"] as const) {
      const result = resolveModelParameters({
        capabilities: { reasoning: false },
        mode,
        limits: { maxOutputTokens: 1024 },
        selectionMode: "auto"
      });
      expect(result.temperature).toBe(0.4);
      expect(result.thinkingLevel).toBe("off");
      expect(result.maxTokens).toBe(2048);
    }
  });

  it("keeps a provider output limit that is above the non-reasoning floor", () => {
    const result = resolveModelParameters({
      capabilities: { reasoning: false },
      mode: "quick",
      limits: { maxOutputTokens: 5000 },
      selectionMode: "auto"
    });
    expect(result.maxTokens).toBe(5000);
  });

  it("marks context windows below 16000 as compact and 16000 as standard", () => {
    const resolve = (contextWindow?: number) =>
      resolveModelParameters({
        capabilities: { reasoning: true, contextWindow },
        mode: "chat",
        limits: { maxOutputTokens: 1024 },
        selectionMode: "auto"
      }).contextProfile;

    expect(resolve(15999)).toBe("compact");
    expect(resolve(4096)).toBe("compact");
    expect(resolve(16000)).toBe("standard");
    expect(resolve(200000)).toBe("standard");
    expect(resolve(undefined)).toBe("standard");
  });

  it("clamps manual overrides to safe ranges", () => {
    const high = resolveModelParameters({
      capabilities: { reasoning: false },
      mode: "chat",
      limits: { maxOutputTokens: 1024 },
      selectionMode: "manual",
      overrides: { temperature: 5, max_output_tokens: 100, thinking_level: "high" }
    });
    expect(high.temperature).toBe(2);
    expect(high.maxTokens).toBe(256);
    expect(high.thinkingLevel).toBe("high");

    const low = resolveModelParameters({
      capabilities: { reasoning: false },
      mode: "chat",
      limits: { maxOutputTokens: 1024 },
      selectionMode: "manual",
      overrides: { temperature: -3, max_output_tokens: 20000 }
    });
    expect(low.temperature).toBe(0);
    expect(low.maxTokens).toBe(16384);
    expect(low.thinkingLevel).toBe("off");
  });

  it("falls back to auto values when manual overrides are absent", () => {
    const auto = resolveModelParameters({
      capabilities: { reasoning: false },
      mode: "plan",
      limits: { maxOutputTokens: 1024 },
      selectionMode: "auto"
    });
    const manual = resolveModelParameters({
      capabilities: { reasoning: false },
      mode: "plan",
      limits: { maxOutputTokens: 1024 },
      selectionMode: "manual"
    });
    expect(manual).toEqual(auto);
  });

  it("drops temperature for reasoning models even when manually overridden", () => {
    const result = resolveModelParameters({
      capabilities: { reasoning: true, contextWindow: 15999 },
      mode: "quick",
      limits: { maxOutputTokens: 1024 },
      selectionMode: "manual",
      overrides: { temperature: 1.5, max_output_tokens: 8192, thinking_level: "high" }
    });
    expect(result.temperature).toBeUndefined();
    expect("temperature" in result).toBe(false);
    expect(result.maxTokens).toBe(8192);
    expect(result.thinkingLevel).toBe("high");
    expect(result.contextProfile).toBe("compact");
  });

  it("is deterministic for identical input", () => {
    const input = {
      capabilities: { reasoning: true, contextWindow: 32000 },
      mode: "plan" as const,
      limits: { maxOutputTokens: 2048 },
      selectionMode: "manual" as const,
      overrides: { max_output_tokens: 4096, thinking_level: "medium" as const }
    };
    expect(resolveModelParameters(input)).toEqual(resolveModelParameters(input));
  });
});
