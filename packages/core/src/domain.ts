import type {
  ApprovalStatus,
  PlanDraftStatus,
  PlanRevisionStatus,
  PlannerPolicy,
  PlanningDefaults,
  PreparationStepStatus,
  ReminderStatus,
  TaskDraftStatus
} from "./contracts";
import { constraintViolation } from "./errors";

export const DEFAULT_AREA_NAME = "Pribadi";

export const DEFAULT_PLANNING_DEFAULTS: PlanningDefaults = {
  default_session_minutes: 50,
  break_minutes: 10
};

export const DEFAULT_PLANNER_POLICY: PlannerPolicy = {
  min_session_minutes: 25,
  max_session_minutes: 50,
  break_minutes: 10,
  min_lead_time_minutes: 5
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
  estimate_minutes: number | null;
}): DraftReadiness {
  const missing: string[] = [];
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

export const PREPARATION_STEP_TRANSITIONS: Record<
  PreparationStepStatus,
  readonly PreparationStepStatus[]
> = {
  proposed: ["confirmed", "scheduled", "skipped"],
  confirmed: ["scheduled", "completed", "skipped"],
  scheduled: ["completed", "skipped"],
  completed: [],
  skipped: []
};

export function canTransitionPreparationStep(
  from: PreparationStepStatus,
  to: PreparationStepStatus
): boolean {
  return PREPARATION_STEP_TRANSITIONS[from].includes(to);
}

export function assertPreparationStepTransition(
  from: PreparationStepStatus,
  to: PreparationStepStatus
): void {
  if (!canTransitionPreparationStep(from, to)) {
    throw constraintViolation(`PreparationStep tidak bisa berpindah dari ${from} ke ${to}.`, {
      from,
      to
    });
  }
}

export const PLAN_DRAFT_TRANSITIONS: Record<PlanDraftStatus, readonly PlanDraftStatus[]> = {
  draft: ["awaiting_approval", "expired"],
  awaiting_approval: ["applied", "rejected", "expired", "draft"],
  rejected: [],
  expired: [],
  applied: []
};

export function canTransitionPlanDraft(from: PlanDraftStatus, to: PlanDraftStatus): boolean {
  return PLAN_DRAFT_TRANSITIONS[from].includes(to);
}

export function assertPlanDraftTransition(from: PlanDraftStatus, to: PlanDraftStatus): void {
  if (!canTransitionPlanDraft(from, to)) {
    throw constraintViolation(`PlanDraft tidak bisa berpindah dari ${from} ke ${to}.`, {
      from,
      to
    });
  }
}

export const APPROVAL_TRANSITIONS: Record<ApprovalStatus, readonly ApprovalStatus[]> = {
  pending: ["approved", "rejected", "expired"],
  approved: ["consumed", "expired"],
  rejected: [],
  expired: [],
  consumed: []
};

export function canTransitionApproval(from: ApprovalStatus, to: ApprovalStatus): boolean {
  return APPROVAL_TRANSITIONS[from].includes(to);
}

export const PLAN_REVISION_TRANSITIONS: Record<PlanRevisionStatus, readonly PlanRevisionStatus[]> = {
  active: ["superseded"],
  superseded: []
};

export const REMINDER_TRANSITIONS: Record<ReminderStatus, readonly ReminderStatus[]> = {
  scheduled: ["delivered", "snoozed", "dismissed", "cancelled", "failed"],
  snoozed: ["scheduled", "delivered", "dismissed", "cancelled", "failed"],
  delivered: ["dismissed", "snoozed", "cancelled"],
  dismissed: [],
  cancelled: [],
  failed: ["scheduled", "cancelled"]
};

export function canTransitionReminder(from: ReminderStatus, to: ReminderStatus): boolean {
  return REMINDER_TRANSITIONS[from].includes(to);
}

export function assertReminderTransition(from: ReminderStatus, to: ReminderStatus): void {
  if (!canTransitionReminder(from, to)) {
    throw constraintViolation(`Reminder tidak bisa berpindah dari ${from} ke ${to}.`, {
      from,
      to
    });
  }
}
