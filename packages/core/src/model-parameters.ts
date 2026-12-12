export interface ModelCapabilities {
  reasoning: boolean;
  contextWindow?: number;
}

export interface ModelParameterLimits {
  maxOutputTokens: number;
}

export type AgentTaskMode = "quick" | "chat" | "plan";

export type ThinkingLevel = "off" | "low" | "medium" | "high";

export interface AiParameterOverrides {
  temperature?: number;
  max_output_tokens?: number;
  thinking_level?: ThinkingLevel;
}

export interface ResolvedModelParameters {
  maxTokens: number;
  temperature?: number;
  thinkingLevel: ThinkingLevel;
  contextProfile: "compact" | "standard";
}

const REASONING_MIN_OUTPUT_TOKENS = 4096;
const STANDARD_MIN_OUTPUT_TOKENS = 2048;
const COMPACT_CONTEXT_WINDOW = 16000;
const MIN_OUTPUT_TOKENS = 256;
const MAX_OUTPUT_TOKENS = 16384;
const MIN_TEMPERATURE = 0;
const MAX_TEMPERATURE = 2;

function resolveAutoParameters(input: {
  capabilities: ModelCapabilities;
  mode: AgentTaskMode;
  limits: ModelParameterLimits;
}): ResolvedModelParameters {
  const contextProfile =
    input.capabilities.contextWindow !== undefined &&
    input.capabilities.contextWindow < COMPACT_CONTEXT_WINDOW
      ? "compact"
      : "standard";

  if (input.capabilities.reasoning) {
    return {
      maxTokens: Math.max(input.limits.maxOutputTokens, REASONING_MIN_OUTPUT_TOKENS),
      thinkingLevel: input.mode === "quick" ? "low" : "medium",
      contextProfile
    };
  }

  return {
    maxTokens: Math.max(input.limits.maxOutputTokens, STANDARD_MIN_OUTPUT_TOKENS),
    temperature: input.mode === "quick" ? 0.2 : 0.4,
    thinkingLevel: "off",
    contextProfile
  };
}

/**
 * Resolves the parameters sent to a model. Pure and deterministic: no env, DB, or clock access.
 *
 * - `auto` derives safe defaults from capabilities, task mode, and provider limits.
 * - `manual` applies user overrides on top of the auto result, clamping them to safe ranges.
 * - `temperature` is always dropped for reasoning models.
 */
export function resolveModelParameters(input: {
  capabilities: ModelCapabilities;
  mode: AgentTaskMode;
  limits: ModelParameterLimits;
  selectionMode: "auto" | "manual";
  overrides?: AiParameterOverrides;
}): ResolvedModelParameters {
  const auto = resolveAutoParameters(input);

  if (input.selectionMode === "auto") {
    return auto;
  }

  const overrides = input.overrides ?? {};
  const resolved: ResolvedModelParameters = {
    maxTokens:
      overrides.max_output_tokens !== undefined
        ? Math.min(MAX_OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, overrides.max_output_tokens))
        : auto.maxTokens,
    thinkingLevel: overrides.thinking_level ?? auto.thinkingLevel,
    contextProfile: auto.contextProfile
  };

  if (!input.capabilities.reasoning) {
    resolved.temperature =
      overrides.temperature !== undefined
        ? Math.min(MAX_TEMPERATURE, Math.max(MIN_TEMPERATURE, overrides.temperature))
        : auto.temperature;
  }

  return resolved;
}
