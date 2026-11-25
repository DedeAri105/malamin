import type { PlanningDefaults, TaskDraftStatus } from "./contracts";
import { constraintViolation } from "./errors";

export const DEFAULT_AREA_NAME = "Pribadi";

export const DEFAULT_PLANNING_DEFAULTS: PlanningDefaults = {
  default_session_minutes: 50,
  break_minutes: 10
};

export const TASK_DRAFT_TRANSITIONS: Record<TaskDraftStatus, readonly TaskDraftStatus[]> = {
  draft: ["incomplete", "ready", "discarded"],
  incomplete: ["ready", "discarded"],
  ready: ["staged", "discarded"],
  staged: [],
  discarded: []
};

export function canTransitionTaskDraft(from: TaskDraftStatus, to: TaskDraftStatus): boolean {
  return TASK_DRAFT_TRANSITIONS[from].includes(to);
}

export function assertTaskDraftTransition(from: TaskDraftStatus, to: TaskDraftStatus): void {
  if (!canTransitionTaskDraft(from, to)) {
    throw constraintViolation(`TaskDraft tidak bisa berpindah dari ${from} ke ${to}.`, {
      from,
      to
    });
  }
}

export function canStageTaskDraft(status: TaskDraftStatus): boolean {
  return status === "draft" || status === "incomplete" || status === "ready";
}

export function assertTaskDraftStageable(status: TaskDraftStatus): void {
  if (!canStageTaskDraft(status)) {
    throw constraintViolation(`TaskDraft berstatus ${status} tidak bisa di-stage.`, { status });
  }
}

export type DraftReadiness = {
  missing_fields: string[];
  assumed_fields: string[];
  status: "ready" | "incomplete";
};

export function deriveDraftReadiness(input: {
  area_id: string | null;
  estimate_minutes: number | null;
}): DraftReadiness {
  const missing: string[] = [];
  if (!input.area_id) missing.push("area_id");
  if (input.estimate_minutes === null) missing.push("estimate_minutes");

  return {
    missing_fields: missing,
    assumed_fields: [],
    status: missing.length === 0 ? "ready" : "incomplete"
  };
}

export function isRecurringWindowCrossingMidnight(start: string, end: string): boolean {
  return end <= start;
}
