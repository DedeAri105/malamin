import { createHash } from "node:crypto";
import type {
  Energy,
  PlanDraftInputStep,
  PlanSession,
  PlannerPolicy,
  PlanningWindow
} from "./contracts";

export function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return Object.fromEntries(
      entries.map(([key, entryValue]) => [key, canonicalizeValue(entryValue)])
    );
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

export type PlanHashInput = {
  task_ids: readonly string[];
  preparation_steps: readonly (Omit<PlanDraftInputStep, "energy_requirement"> & {
    energy_requirement?: Energy;
  })[];
  sessions: readonly (Omit<PlanSession, "energy_requirement"> & {
    energy_requirement?: Energy;
  })[];
  window: PlanningWindow;
  current_energy?: Energy;
  policy: PlannerPolicy;
  expected_context_version: number;
};

export function computePlanHash(input: PlanHashInput): string {
  const sortedTaskIds = [...input.task_ids].sort();
  const sortedSteps = [...input.preparation_steps]
    .map((step) => ({
      id: step.id,
      task_id: step.task_id,
      title: step.title,
      estimated_minutes: step.estimated_minutes,
      order: step.order,
      energy_requirement: step.energy_requirement ?? "medium"
    }))
    .sort((a, b) => {
      if (a.task_id !== b.task_id) return a.task_id < b.task_id ? -1 : 1;
      if (a.order !== b.order) return a.order - b.order;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  const sortedSessions = [...input.sessions]
    .map((session) => ({
      task_id: session.task_id,
      preparation_step_id: session.preparation_step_id,
      title: session.title,
      start_at: session.start_at,
      end_at: session.end_at,
      duration_minutes: session.duration_minutes,
      chunk_index: session.chunk_index,
      chunk_count: session.chunk_count,
      energy_requirement: session.energy_requirement ?? "medium"
    }))
    .sort((a, b) => {
      if (a.start_at !== b.start_at) return a.start_at < b.start_at ? -1 : 1;
      if (a.end_at !== b.end_at) return a.end_at < b.end_at ? -1 : 1;
      if (a.task_id !== b.task_id) return a.task_id < b.task_id ? -1 : 1;
      const stepA = a.preparation_step_id ?? "";
      const stepB = b.preparation_step_id ?? "";
      if (stepA !== stepB) return stepA < stepB ? -1 : 1;
      return a.chunk_index - b.chunk_index;
    });

  const payload = {
    current_energy: input.current_energy ?? "medium",
    expected_context_version: input.expected_context_version,
    policy: {
      break_minutes: input.policy.break_minutes,
      max_session_minutes: input.policy.max_session_minutes,
      min_lead_time_minutes: input.policy.min_lead_time_minutes,
      min_session_minutes: input.policy.min_session_minutes
    },
    preparation_steps: sortedSteps,
    sessions: sortedSessions,
    task_ids: sortedTaskIds,
    window: {
      end_at: input.window.end_at,
      start_at: input.window.start_at,
      timezone: input.window.timezone
    }
  };

  const digest = createHash("sha256").update(canonicalJson(payload)).digest("hex");
  return `sha256:${digest}`;
}
