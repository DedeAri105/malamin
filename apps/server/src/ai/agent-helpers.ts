import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import type { z } from "@malamin/core";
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
  | "provider_error";

/**
 * Maps a provider failure message to an actionable class the UI can explain.
 * Heuristic on purpose: the message already comes redacted from the provider.
 */
export function classifyProviderError(message: string): ProviderErrorClass {
  const text = message.toLowerCase();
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
