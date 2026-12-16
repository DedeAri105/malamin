import type { AgentMessage, AgentToolResult } from "@earendil-works/pi-agent-core";
import type { z } from "@malamin/core";
import type { AiErrorCategory } from "@malamin/core";
import { redactString } from "./redaction";

const ISO_WITH_ZONE_RE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

export function normalizeIsoToUtc(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!ISO_WITH_ZONE_RE.test(trimmed)) return value;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return value;
  return new Date(ms).toISOString();
}

export function coerceNumberInput(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed.length === 0) return value;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : value;
}

export function normalizeLowerString(value: unknown): unknown {
  return typeof value === "string" ? value.trim().toLowerCase() : value;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type ProviderErrorClass =
  | "rate_limited"
  | "auth"
  | "model_access_disabled"
  | "model_unavailable"
  | "timeout"
  | "internal_error"
  | "provider_error";

/**
 * Maps a provider failure message to an actionable class the UI can explain.
 * Heuristic on purpose: the message already comes redacted from the provider.
 */

const INTERNAL_ERROR_TEXT = [
  "undefined is not an object",
  "cannot read properties",
  "is not a function",
  "is not iterable",
  "not an object (evaluating"
] as const;

/**
 * True for local runtime TypeErrors thrown inside the agent/SDK stack itself
 * (never a network or provider failure). Such errors must never be reported
 * to the user as an unreachable provider.
 */
export function isInternalAgentErrorText(text: string): boolean {
  const lowered = text.toLowerCase();
  return INTERNAL_ERROR_TEXT.some((needle) => lowered.includes(needle));
}

/**
 * Defensively cleans transcript messages restored from storage and every
 * provider-facing transcript snapshot before an LLM request. A persisted or
 * in-loop toolCall block whose `name` (or `id`) was lost crashes the SDK while
 * it normalizes history (`block.name.length`). Invalid toolCall blocks are
 * DROPPED together with their toolResult pair — never renamed or re-ided,
 * which would break the toolCall/toolResult pairing strict providers enforce.
 * Orphaned toolResults (toolCallId without a surviving toolCall) and assistant
 * messages emptied by filtering are dropped as well; other blocks pass
 * through, with missing text coerced to "".
 *
 * Historical reasoning cannot be replayed safely across turns or across tool
 * steps inside one turn: thinking / reasoning / redacted_thinking blocks and
 * any reasoning metadata fields (including `reasoning_details`) are removed
 * so strict providers never see an invalid Responses continuation. Valid text
 * and toolCall blocks remain.
 */
const REASONING_BLOCK_TYPES: Readonly<Record<string, true>> = {
  thinking: true,
  reasoning: true,
  redacted_thinking: true
};
const isReasoningBlockType = (type: string): boolean => REASONING_BLOCK_TYPES[type] === true;
const REASONING_PROPERTY_KEYS = [
  "reasoning",
  "reasoning_details",
  "thinking",
  "thinkingSignature"
] as const;

function stripReasoningProperties(target: Record<string, unknown>): void {
  for (const key of REASONING_PROPERTY_KEYS) {
    delete target[key];
  }
}

export function sanitizeAgentMessages(messages: readonly unknown[]): AgentMessage[] {
  const isValidToolCall = (block: Record<string, unknown>): boolean =>
    typeof block.id === "string" &&
    block.id !== "" &&
    typeof block.name === "string" &&
    block.name.trim() !== "" &&
    (block.arguments === undefined || isPlainObject(block.arguments));

  const toolCallNames = new Map<string, string>();
  for (const message of messages) {
    if (!isPlainObject(message) || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (
        isPlainObject(block) &&
        block.type === "toolCall" &&
        isValidToolCall(block)
      ) {
        toolCallNames.set(block.id as string, block.name as string);
      }
    }
  }

  const sanitized: AgentMessage[] = [];
  for (const message of messages) {
    if (!isPlainObject(message) || typeof message.role !== "string") continue;
    const next: Record<string, unknown> = { ...message };
    stripReasoningProperties(next);

    if (message.role === "toolResult") {
      const toolCallId = message.toolCallId;
      if (typeof toolCallId !== "string" || !toolCallNames.has(toolCallId)) continue;
      const toolName = toolCallNames.get(toolCallId) ?? "unknown_tool";
      const rawBlocks =
        typeof message.content === "string"
          ? [{ type: "text", text: message.content }]
          : Array.isArray(message.content)
            ? message.content
            : [];
      const blocks: Record<string, unknown>[] = [];
      for (const rawBlock of rawBlocks) {
        if (!isPlainObject(rawBlock) || typeof rawBlock.type !== "string") continue;
        if (rawBlock.type === "text") {
          blocks.push({
            ...rawBlock,
            text: typeof rawBlock.text === "string" ? rawBlock.text : ""
          });
        } else if (
          rawBlock.type === "image" &&
          typeof rawBlock.data === "string" &&
          typeof rawBlock.mimeType === "string"
        ) {
          const image: Record<string, unknown> = { ...rawBlock };
          stripReasoningProperties(image);
          blocks.push(image);
        }
      }
      next.toolCallId = toolCallId;
      next.toolName =
        typeof message.toolName === "string" && message.toolName.trim() !== ""
          ? message.toolName
          : toolName;
      next.content = blocks;
      next.isError = typeof message.isError === "boolean" ? message.isError : false;
      sanitized.push(next as AgentMessage);
      continue;
    }

    if (typeof message.content === "string") {
      if (message.role === "assistant") {
        if (message.content.trim().length === 0) continue;
        // pi-ai only accepts assistant content as blocks; a legacy DB fallback
        // row can carry a plain string and crashes convertMessages on `.filter`.
        next.content = [{ type: "text", text: message.content }];
      }
      sanitized.push(next as AgentMessage);
      continue;
    }
    if (!Array.isArray(message.content)) {
      if (message.role === "assistant") continue;
      next.content = "";
      sanitized.push(next as AgentMessage);
      continue;
    }
    const blocks: Record<string, unknown>[] = [];
    for (const block of message.content) {
      if (!isPlainObject(block) || typeof block.type !== "string") continue;
      if (isReasoningBlockType(block.type)) continue;
      if (block.type === "toolCall" && !isValidToolCall(block)) continue;
      const repaired: Record<string, unknown> = { ...block };
      stripReasoningProperties(repaired);
      if (block.type === "toolCall" && repaired.arguments === undefined) {
        repaired.arguments = {};
      }
      if (block.type === "text" && typeof repaired.text !== "string") {
        repaired.text = "";
      }
      blocks.push(repaired);
    }
    if (message.role === "assistant") {
      const meaningful = blocks.some(
        (block) =>
          block.type === "toolCall" ||
          (block.type === "text" &&
            typeof block.text === "string" &&
            block.text.trim().length > 0) ||
          (block.type !== "text" && block.type !== "toolCall")
      );
      if (!meaningful) continue;
    }
    if (blocks.length === 0 && message.role !== "assistant") {
      next.content = "";
    } else {
      next.content = blocks;
    }
    sanitized.push(next as AgentMessage);
  }
  return sanitized;
}
export function classifyProviderError(message: string): ProviderErrorClass {
  const text = message.toLowerCase();
  if (isInternalAgentErrorText(text)) {
    return "internal_error";
  }
  if (
    text.includes("model access is disabled") ||
    text.includes("model access disabled") ||
    text.includes("permission_error")
  ) {
    return "model_access_disabled";
  }
  if (
    text.includes("429") ||
    text.includes("rate limit") ||
    text.includes("usage limit") ||
    text.includes("quota")
  ) {
    return "rate_limited";
  }
  if (
    text.includes("401") ||
    text.includes("403") ||
    text.includes("unauthorized") ||
    text.includes("invalid api key") ||
    text.includes("api key")
  ) {
    return "auth";
  }
  if (
    text.includes("404") ||
    text.includes("model not found") ||
    text.includes("unknown model")
  ) {
    return "model_unavailable";
  }
  if (
    text.includes("timeout") ||
    text.includes("timed out") ||
    text.includes("aborted") ||
    text.includes("batas waktu")
  ) {
    return "timeout";
  }
  return "provider_error";
}

/**
 * Extracts an explicit HTTP status code from a provider error, looking at
 * numeric `status`/`statusCode`/`code` fields (including the cause chain)
 * first, then at a status-looking number inside the message text.
 */
export function extractProviderStatusCode(error: unknown): number | undefined {
  const seen = new Set<object>();
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === "object" && current !== null; depth += 1) {
    if (seen.has(current)) break;
    seen.add(current);
    const record = current as Record<string, unknown>;
    for (const key of ["status", "statusCode", "status_code"]) {
      const value = record[key];
      if (typeof value === "number" && Number.isFinite(value)) return value;
    }
    const code = record["code"];
    if (typeof code === "number" && Number.isFinite(code)) return code;
    current = record["cause"];
  }
  let message = "";
  if (error instanceof Error) {
    message = error.message;
  } else if (typeof error === "string") {
    message = error;
  } else if (typeof current === "object" && current !== null && "message" in current && typeof current.message === "string") {
    message = current.message;
  }
  const match = message.match(/\b(400|401|403|404|408|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

function errorMessageText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "";
}

const NETWORK_ERROR_TEXT = [
  "timeout",
  "timed out",
  "aborted",
  "batas waktu",
  "fetch failed",
  "network",
  "econnrefused",
  "econnreset",
  "enetunreach",
  "enotfound",
  "eai_again",
  "etimedout",
  "socket",
  "dns",
  "connection"
] as const;

/**
 * Classifies a provider failure into the core `AiErrorCategory` buckets:
 * explicit HTTP status wins (401/403 → auth, 400/404 → model, 429 →
 * rate_limit, 408/504 → network); otherwise the message text decides, with
 * timeout/DNS/fetch failures as network and everything else as app_error.
 */
export function classifyAiErrorCategory(error: unknown): AiErrorCategory {
  if (typeof error === "number") {
    if (error === 401 || error === 403) return "auth";
    if (error === 429) return "rate_limit";
    if (error === 400 || error === 404) return "model";
    if (error === 408 || error === 504) return "network";
    return "app_error";
  }

  const statusCode = extractProviderStatusCode(error);
  if (statusCode !== undefined) return classifyAiErrorCategory(statusCode);

  const text = errorMessageText(error).toLowerCase();
  if (NETWORK_ERROR_TEXT.some((needle) => text.includes(needle))) return "network";
  if (
    text.includes("429") ||
    text.includes("rate limit") ||
    text.includes("usage limit") ||
    text.includes("quota")
  ) {
    return "rate_limit";
  }
  if (
    text.includes("model access is disabled") ||
    text.includes("model access disabled") ||
    text.includes("permission_error") ||
    text.includes("401") ||
    text.includes("403") ||
    text.includes("unauthorized") ||
    text.includes("invalid api key") ||
    text.includes("api key")
  ) {
    return "auth";
  }
  if (
    text.includes("404") ||
    text.includes("model not found") ||
    text.includes("unknown model") ||
    text.includes("invalid model") ||
    text.includes("400") ||
    text.includes("bad request")
  ) {
    return "model";
  }
  return "app_error";
}

/** Maps a diagnostic category back to the legacy connection-test status enum. */
export function connectionStatusForCategory(
  category: AiErrorCategory,
  message?: string
): Exclude<ProviderErrorClass, "provider_error" | "internal_error"> | "provider_error" {
  switch (category) {
    case "auth":
      return message && classifyProviderError(message) === "model_access_disabled"
        ? "model_access_disabled"
        : "auth";
    case "rate_limit":
      return "rate_limited";
    case "model":
      return "model_unavailable";
    case "network":
      return "timeout";
    case "app_error":
      return "provider_error";
  }
}

/** Safe token budget for the connection diagnostic: reasoning models get room to think. */
export function testConnectionMaxTokens(model: { reasoning?: boolean }): number {
  return model.reasoning ? 1024 : 32;
}

export function truncateToolText(text: string, maxChars: number): string {
  const safe = redactString(text);
  if (safe.length <= maxChars) return safe;
  return `${safe.slice(0, maxChars)}...[truncated]`;
}

export function makeToolResult(
  payload: unknown,
  maxChars: number,
  isError = false
): AgentToolResult<unknown> {
  return {
    content: [{ type: "text", text: truncateToolText(JSON.stringify(payload), maxChars) }],
    details: payload,
    isError
  };
}

export function formatInvalidToolArgsReason(toolName: string, error: z.ZodError): {
  reason: string;
  firstPath: string;
} {
  const hint = `Perbaiki argumen lalu panggil ulang \`${toolName}\`.`;
  const issueSummary = error.issues
    .slice(0, 5)
    .map((issue) => {
      const path = issue.path.length === 0 ? "(root)" : issue.path.join(".");
      return `${path}: ${issue.message}`;
    })
    .join("; ");
  const prefix = redactString(`Argumen tool '${toolName}' tidak valid (${issueSummary}).`);
  const maxPrefixLen = Math.max(0, 400 - hint.length - 1);
  const boundedPrefix =
    prefix.length > maxPrefixLen ? `${prefix.slice(0, Math.max(0, maxPrefixLen - 3))}...` : prefix;
  const reason = boundedPrefix ? `${boundedPrefix} ${hint}` : hint;
  const firstPath = error.issues[0]?.path.join(".") || "root";
  return { reason, firstPath };
}
