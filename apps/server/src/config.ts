import { DEFAULT_PLANNER_POLICY, type PlannerPolicy } from "@malamin/core";

/**
 * Open product decision #14 (AGENTS.md §28 / TECHNICAL_REQUIREMENTS.md §22):
 * Default plan draft & approval expiry TTL is still open.
 * Kept as a single server-side constant; the server always returns `expires_at`
 * and clients must never hardcode this TTL.
 */
export const PLAN_DRAFT_TTL_MINUTES = 1440;

export { DEFAULT_PLANNER_POLICY };

export const DEFAULT_REMINDER_LEAD_MINUTES = 15;

/**
 * Open product decision #7 (AGENTS.md §28 / TECHNICAL_REQUIREMENTS.md §12 & §22):
 * Numeric agent operational limits are still open.
 * Every limit is centralized here so tuning or overriding in tests requires
 * editing only one module.
 */
export type AgentLimits = {
  /** Maximum conversational turns / model steps per capture run. */
  maxSteps: number;
  /** Maximum total tool invocations per capture run. */
  maxToolCalls: number;
  /** Maximum wall-clock duration for a single agent run (milliseconds). */
  timeoutMs: number;
  /** Maximum output tokens requested per model turn. */
  maxOutputTokens: number;
  /** Maximum estimated USD cost per single capture run. */
  maxCostUsd: number;
  /** Maximum clarification questions returned in a single turn (product invariant <= 3). */
  maxClarificationQuestions: number;
  /** Maximum total clarification rounds before finalizing or stopping (product invariant <= 3). */
  maxClarificationRounds: number;
  /** TTL for pending capture clarification sessions in minutes (server-authoritative). */
  clarificationTtlMinutes: number;
  /** Maximum characters accepted from untrusted tool output sent back to the model. */
  maxToolOutputChars: number;
};

export const DEFAULT_AGENT_LIMITS: AgentLimits = {
  maxSteps: 6,
  maxToolCalls: 8,
  timeoutMs: 180_000,
  maxOutputTokens: 1_024,
  maxCostUsd: 0.05,
  maxClarificationQuestions: 3,
  maxClarificationRounds: 3,
  clarificationTtlMinutes: 15,
  maxToolOutputChars: 8_000
};

/**
 * Rate limits for AI settings mutations and capture runs (per route + client IP).
 * Also part of open decision #6; centralized here.
 */
export const AI_RATE_LIMITS = {
  credentialWrite: { max: 20, windowMs: 15 * 60 * 1000 },
  selectionWrite: { max: 30, windowMs: 15 * 60 * 1000 },
  capture: { max: 30, windowMs: 15 * 60 * 1000 },
  assistantMessage: { max: 40, windowMs: 15 * 60 * 1000 }
} as const;
