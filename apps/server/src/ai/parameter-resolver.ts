import { resolveModelParameters } from "@malamin/core";

export interface StreamParameterOptions {
  maxTokens: number;
  temperature?: number;
  thinkingLevel: "off" | "low" | "medium" | "high";
  contextProfile: "standard" | "compact";
}

/**
 * Thin adapter over the core `resolveModelParameters` contract so the agent
 * harness can resolve stream parameters without importing core directly.
 */
export function resolveStreamParameters(input: {
  model: { reasoning?: boolean; contextWindow?: number };
  mode: "quick" | "chat" | "plan";
  limits: { maxOutputTokens: number };
  selection: {
    mode: "auto" | "manual";
    overrides?: {
      temperature?: number;
      max_output_tokens?: number;
      thinking_level?: "off" | "low" | "medium" | "high";
    };
  };
}): StreamParameterOptions {
  const resolved = resolveModelParameters({
    capabilities: {
      reasoning: Boolean(input.model.reasoning),
      contextWindow: input.model.contextWindow
    },
    mode: input.mode,
    limits: input.limits,
    selectionMode: input.selection.mode,
    overrides: input.selection.overrides
  });

  return {
    maxTokens: resolved.maxTokens,
    ...(resolved.temperature !== undefined ? { temperature: resolved.temperature } : {}),
    thinkingLevel: resolved.thinkingLevel,
    contextProfile: resolved.contextProfile
  };
}
