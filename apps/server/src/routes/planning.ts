import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  AppError,
  applyPlanRequestSchema,
  applyPlanResponseSchema,
  aiParameterOverridesSchema,
  approvalRequired,
  assertPreparationStepTransition,
  buildDefaultPreparationSteps,
  clampPageLimit,
  computeDeterministicPlan,
  computePlanHash,
  constraintViolation,
  contextVersionConflict,
  createId,
  createPlanDraftSchema,
  createPreparationProposalSchema,
  createReplanRequestSchema,
  DEFAULT_PAGE_LIMIT,
  deriveRemindersFromRevision,
  invalidRequest,
  notFound,
  planDecisionRequestSchema,
  planDecisionResponseSchema,
  planDraftSchema,
  planExpired,
  planRevisionListQuerySchema,
  planRevisionSchema,
  plannerPolicySchema,
  preparationProposalSchema,
  preparationStepSchema,
  storageFailure,
  updatePreparationStepSchema,
  validationFailed,
  type Energy,
  type PlanDraftInputStep,
  type PlanDistributionMode,
  type PlannerPolicy,
  type PlannerTaskInput,
  type PlanSession,
  type PreparationStepStatus,
  type Priority,
  type SessionOverride
} from "@malamin/core";
import {
  DEFAULT_PLANNER_POLICY,
  DEFAULT_REMINDER_LEAD_MINUTES,
  PLAN_DRAFT_TTL_MINUTES,
  type AgentLimits
} from "../config";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { withClientDisconnect } from "../http/disconnect";
import { requireIfMatch, resourceEtag } from "../http/etag";
import { executeIdempotent, executeIdempotentAsync } from "../http/idempotency";
import { toPage } from "../http/pagination";
import { sendOutcome } from "../http/respond";
import { randomToken, sha256Hex } from "../http/security";
import { authorPlanSessions } from "../ai/plan-author";
import { createAiSessionId, type AiRuntime } from "../ai/catalog";
import { getTask } from "../repositories/drafts";
import { getAiSelection } from "../repositories/ai";
import {
  bumpPlanningContextVersion,
  cancelActiveRemindersForAccount,
  expireOpenApprovalsForDraft,
  findApplyAuditEventId,
  findApprovalByTokenHash,
  getActivePlanRevision,
  getPlanDraft,
  getPlanDraftPolicy,
  getPlanDraftSessionOverrides,
  getPlanRevisionById,
  getPlanRevisionBySourceDraft,
  getPlanningContextVersion,
  getPreparationStep,
  insertApproval,
  insertPlanDraft,
  insertPlanRevision,
  insertPreparationProposal,
  insertPreparationStep,
  insertReminder,
  listPlanRevisions,
  listPreparationStepsForTasks,
  listRemindersForRevision,
  markPreparationStepsScheduled,
  markTasksScheduled,
  nextPlanRevisionNumber,
  supersedeActivePlanRevision,
  toApproval,
  toPlanDraft,
  toPlanRevision,
  toPreparationProposal,
  toPreparationStep,
  toReminder,
  updateApprovalStatus,
  updatePlanDraftRow,
  updatePreparationStepRow,
  type PreparationStepRow
} from "../repositories/planning";
import { getAvailability, listActiveCommitmentsInRange, toAvailability } from "../repositories/routine";

function resolvePolicy(
  partial: Partial<PlannerPolicy> | undefined,
  base: PlannerPolicy = DEFAULT_PLANNER_POLICY
): PlannerPolicy {
  return plannerPolicySchema.parse({
    min_session_minutes: partial?.min_session_minutes ?? base.min_session_minutes,
    max_session_minutes: partial?.max_session_minutes ?? base.max_session_minutes,
    break_minutes: partial?.break_minutes ?? base.break_minutes,
    min_lead_time_minutes: partial?.min_lead_time_minutes ?? base.min_lead_time_minutes
  });
}

function validateSessionOverrides(
  overrides: readonly SessionOverride[] | undefined,
  tasks: readonly PlannerTaskInput[],
  steps: readonly PlanDraftInputStep[]
): void {
  if (!overrides || overrides.length === 0) return;
  const taskIdSet = new Set(tasks.map((task) => task.id));
  const stepIdsByTask = new Map<string, Set<string>>();
  for (const step of steps) {
    const set = stepIdsByTask.get(step.task_id) ?? new Set<string>();
    set.add(step.id);
    stepIdsByTask.set(step.task_id, set);
  }

  for (let index = 0; index < overrides.length; index += 1) {
    const override = overrides[index]!;
    if (!taskIdSet.has(override.task_id)) {
      throw validationFailed(
        `session_overrides[${index}] merujuk task_id yang tidak termasuk dalam target rencana.`,
        {
          field: "session_overrides",
          index,
          task_id: override.task_id,
          preparation_step_id: override.preparation_step_id
        }
      );
    }
    const taskSteps = stepIdsByTask.get(override.task_id);
    if (taskSteps && taskSteps.size > 0) {
      if (override.preparation_step_id === null || !taskSteps.has(override.preparation_step_id)) {
        throw validationFailed(
          `session_overrides[${index}] harus merujuk preparation_step_id yang valid untuk task ini.`,
          {
            field: "session_overrides",
            index,
            task_id: override.task_id,
            preparation_step_id: override.preparation_step_id
          }
        );
      }
    } else if (override.preparation_step_id !== null) {
      throw validationFailed(
        `session_overrides[${index}] harus memakai preparation_step_id: null untuk task tanpa langkah persiapan.`,
        {
          field: "session_overrides",
          index,
          task_id: override.task_id,
          preparation_step_id: override.preparation_step_id
        }
      );
    }
  }
}

function commitmentRangeWithOverrides(
  window: { start_at: string; end_at: string },
  overrides?: readonly SessionOverride[]
): { start_at: string; end_at: string } {
  if (!overrides || overrides.length === 0) return window;
  let startMs = Date.parse(window.start_at);
  let endMs = Date.parse(window.end_at);
  for (const override of overrides) {
    const ms = Date.parse(override.start_at);
    if (!Number.isFinite(ms)) continue;
    if (ms < startMs) startMs = ms;
    const paddedEndMs = ms + 24 * 60 * 60 * 1000;
    if (paddedEndMs > endMs) endMs = paddedEndMs;
  }
  return {
    start_at: new Date(startMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
    end_at: new Date(endMs).toISOString().replace(/\.\d{3}Z$/, "Z")
  };
}

export function registerPlanningRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    requireAuth: preHandlerHookHandler;
    ai: AiRuntime;
    limits: AgentLimits;
    clock: () => Date;
  }
): void {
  const { db, requireAuth, ai, limits, clock } = deps;

  function nowUtc(): string {
    return clock().toISOString().replace(/\.\d{3}Z$/, "Z");
  }

  function loadValidatedTasks(accountId: string, taskIds: readonly string[]): PlannerTaskInput[] {
    const uniqueIds = Array.from(new Set(taskIds));
    const tasks: PlannerTaskInput[] = [];
    for (const taskId of uniqueIds) {
      const row = getTask(db, accountId, taskId);
      if (!row) {
        throw validationFailed("Kegiatan yang dipilih tidak ditemukan. Muat ulang daftar lalu pilih lagi.", { field: "task_ids", task_id: taskId });
      }
      if (row.status === "archived" || row.status === "completed") {
        throw constraintViolation("Kegiatan ini belum bisa dijadwalkan pada statusnya sekarang.", {
          task_id: taskId,
          status: row.status
        });
      }
      tasks.push({
        id: row.id,
        title: row.title,
        deadline: row.deadline,
        estimate_minutes: row.estimate_minutes,
        progress: row.progress,
        priority: row.priority as Priority,
        energy_requirement: row.energy_requirement as Energy
      });
    }
    return tasks;
  }

  function resolveStepsForPlanning(
    accountId: string,
    taskIds: readonly string[],
    explicitSteps: readonly PlanDraftInputStep[] | undefined
  ): PlanDraftInputStep[] {
    const taskIdSet = new Set(taskIds);
    let steps: PlanDraftInputStep[];
    if (explicitSteps !== undefined) {
      for (const step of explicitSteps) {
        if (!taskIdSet.has(step.task_id)) {
          throw validationFailed(
            `PreparationStep ${step.id} merujuk task_id ${step.task_id} yang tidak termasuk dalam task_ids.`,
            { field: "preparation_steps", step_id: step.id, task_id: step.task_id }
          );
        }
      }
      steps = [...explicitSteps];
    } else {
      const dbSteps = listPreparationStepsForTasks(db, accountId, taskIds);
      steps = dbSteps.map((s) => ({
        id: s.id,
        task_id: s.task_id,
        title: s.title,
        estimated_minutes: s.estimated_minutes,
        order: s.step_order,
        energy_requirement: s.energy_requirement as Energy
      }));
    }

    const stepKeys = new Set<string>();
    for (const step of steps) {
      const key = `${step.task_id}::${step.id}`;
      if (stepKeys.has(key)) {
        throw validationFailed("Preparation step memiliki ID duplikat untuk task ini.", {
          field: "preparation_steps",
          task_id: step.task_id,
          step_id: step.id
        });
      }
      stepKeys.add(key);
    }
    return steps;
  }

  // --- POST /v1/preparation-proposals ---
  app.post("/v1/preparation-proposals", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const input = createPreparationProposalSchema.parse(request.body);

    const outcome = executeIdempotent(
      db,
      request,
      { method: "POST", path: "/v1/preparation-proposals", payload: input, required: true },
      () => {
        const task = getTask(db, auth.accountId, input.task_id);
        if (!task) throw notFound("Task tidak ditemukan.");
        if (task.status === "archived" || task.status === "completed") {
          throw constraintViolation(
            "Kegiatan ini belum bisa dibuatkan usulan langkah persiapan pada statusnya sekarang.",
            { task_id: task.id, status: task.status }
          );
        }

        const now = nowUtc();
        const proposalId = createId("prp");
        const source = input.source ?? "template";
        const proposalRow = insertPreparationProposal(db, {
          id: proposalId,
          account_id: auth.accountId,
          task_id: task.id,
          source,
          status: "proposed",
          created_at: now,
          updated_at: now
        });

        const stepInputs =
          input.steps ?? buildDefaultPreparationSteps(task.title, task.estimate_minutes);

        const stepRows: PreparationStepRow[] = stepInputs.map((step, index) =>
          insertPreparationStep(db, {
            id: createId("step"),
            account_id: auth.accountId,
            proposal_id: proposalId,
            task_id: task.id,
            title: step.title,
            description: step.description ?? "",
            estimated_minutes: step.estimated_minutes,
            step_order: step.order ?? index + 1,
            status: "proposed",
            energy_requirement: step.energy_requirement ?? "medium",
            source,
            needs_confirmation: 1,
            version: 1,
            created_at: now,
            updated_at: now
          })
        );

        bumpPlanningContextVersion(db, auth.accountId, now);

        recordAudit(db, request, {
          action: "preparation_proposal.create",
          resourceType: "preparation_proposal",
          resourceId: proposalId,
          statusCode: 201,
          details: { task_id: task.id, step_count: stepRows.length }
        });

        return {
          statusCode: 201,
          body: preparationProposalSchema.parse(toPreparationProposal(proposalRow, stepRows)),
          headers: { ETag: resourceEtag(1) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });

  // --- PATCH /v1/preparation-steps/:stepId ---
  app.patch(
    "/v1/preparation-steps/:stepId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { stepId: string };
      const input = updatePreparationStepSchema.parse(request.body);

      const outcome = executeIdempotent(
        db,
        request,
        {
          method: "PATCH",
          path: `/v1/preparation-steps/${params.stepId}`,
          payload: input,
          required: true
        },
        () => {
          const row = getPreparationStep(db, auth.accountId, params.stepId);
          if (!row) throw notFound("PreparationStep tidak ditemukan.");
          requireIfMatch(request, row.version);

          if (row.status === "scheduled" || row.status === "completed") {
            throw constraintViolation(
              "PreparationStep yang sudah dijadwalkan atau selesai tidak bisa diubah langsung; buat replan draft baru.",
              { step_id: row.id, status: row.status }
            );
          }

          if (input.status && input.status !== row.status) {
            assertPreparationStepTransition(row.status as PreparationStepStatus, input.status);
          }

          const now = nowUtc();
          const updated = updatePreparationStepRow(db, {
            ...row,
            title: input.title ?? row.title,
            description: input.description ?? row.description,
            estimated_minutes: input.estimated_minutes ?? row.estimated_minutes,
            step_order: input.order ?? row.step_order,
            status: input.status ?? row.status,
            energy_requirement: input.energy_requirement ?? row.energy_requirement,
            needs_confirmation:
              input.needs_confirmation === undefined
                ? row.needs_confirmation
                : input.needs_confirmation
                  ? 1
                  : 0,
            version: row.version + 1,
            updated_at: now
          });

          bumpPlanningContextVersion(db, auth.accountId, now);

          recordAudit(db, request, {
            action: "preparation_step.update",
            resourceType: "preparation_step",
            resourceId: updated.id,
            statusCode: 200
          });

          return {
            statusCode: 200,
            body: preparationStepSchema.parse(toPreparationStep(updated)),
            headers: { ETag: resourceEtag(updated.version) }
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );

  // --- POST /v1/plans/drafts ---
  app.post("/v1/plans/drafts", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const input = createPlanDraftSchema.parse(request.body);

    const outcome = await executeIdempotentAsync(
      db,
      request,
      { method: "POST", path: "/v1/plans/drafts", payload: input, required: true },
      async () => {
        const currentContextVersion = getPlanningContextVersion(db, auth.accountId);
        if (
          input.expected_context_version !== undefined &&
          input.expected_context_version !== currentContextVersion
        ) {
          throw contextVersionConflict(
            "Konteks rencana berubah. Muat ulang pratinjau sebelum membuat draft.",
            {
              expected_context_version: input.expected_context_version,
              actual_context_version: currentContextVersion
            }
          );
        }

        const tasks = loadValidatedTasks(auth.accountId, input.task_ids);
        const distribution = input.distribution ?? "auto";
        const sessionOverrides = input.session_overrides ?? [];
        const steps = resolveStepsForPlanning(auth.accountId, input.task_ids, input.preparation_steps);
        validateSessionOverrides(sessionOverrides, tasks, steps);
        const availabilityRow = getAvailability(db, auth.accountId);
        const availability = availabilityRow ? toAvailability(availabilityRow) : null;
        const commitmentRange = commitmentRangeWithOverrides(input.window, sessionOverrides);
        let commitments = listActiveCommitmentsInRange(
          db,
          auth.accountId,
          commitmentRange.start_at,
          commitmentRange.end_at
        );
        const activeRevision = getActivePlanRevision(db, auth.accountId);
        const previousRevision = activeRevision ? toPlanRevision(activeRevision) : null;
        const previousSessions = previousRevision?.sessions ?? [];
        const selectedTaskIds = new Set(tasks.map((task) => task.id));
        const preservedTaskPriorityMap: Record<string, Priority> = {};
        const preservedTaskIds = (previousRevision?.task_ids ?? []).filter((taskId) => {
          if (selectedTaskIds.has(taskId)) return false;
          const task = getTask(db, auth.accountId, taskId);
          if (task !== null && task.status !== "archived" && task.status !== "completed") {
            preservedTaskPriorityMap[task.id] = task.priority as Priority;
            return true;
          }
          return false;
        });

        let planningTasks = tasks;
        let planningSteps = steps;
        let planningWindow = input.window;
        let activePreservedTaskIds = preservedTaskIds;
        let rescheduleAssumption: string | null = null;
        const selectedEarliestDeadline = tasks.reduce<number | null>((earliest, task) => {
          const deadlineMs = task.deadline ? Date.parse(task.deadline) : Number.NaN;
          if (!Number.isFinite(deadlineMs)) return earliest;
          return earliest === null || deadlineMs < earliest ? deadlineMs : earliest;
        }, null);
        const selectedIsUrgent = tasks.some((task) => task.priority === "high");
        if (
          input.planning_mode !== "deterministic" &&
          selectedIsUrgent &&
          selectedEarliestDeadline !== null &&
          preservedTaskIds.length > 0
        ) {
          const movableTaskIds = preservedTaskIds
            .map((taskId) => getTask(db, auth.accountId, taskId))
            .filter((preservedTask): preservedTask is NonNullable<typeof preservedTask> => {
              if (!preservedTask?.deadline) return false;
              const preservedDeadline = Date.parse(preservedTask.deadline);
              return Number.isFinite(preservedDeadline) && preservedDeadline > selectedEarliestDeadline;
            })
            .sort((left, right) => {
              const priorityRank = { low: 0, medium: 1, high: 2 } as const;
              const rankDelta =
                priorityRank[left.priority as keyof typeof priorityRank] -
                priorityRank[right.priority as keyof typeof priorityRank];
              return rankDelta !== 0 ? rankDelta : Date.parse(right.deadline!) - Date.parse(left.deadline!);
            })
            .slice(0, 1)
            .map((preservedTask) => preservedTask.id);
          if (movableTaskIds.length > 0) {
            const movableTasks = loadValidatedTasks(auth.accountId, movableTaskIds);
            const movableTaskIdSet = new Set(movableTaskIds);
            const movableSteps = (previousRevision?.preparation_steps ?? []).filter((step) =>
              movableTaskIdSet.has(step.task_id)
            );
            const movableSessions = previousSessions.filter((session) =>
              movableTaskIdSet.has(session.task_id)
            );
            const movableEndMs = Math.max(
              Date.parse(input.window.end_at),
              ...movableTasks.map((task) =>
                task.deadline ? Date.parse(task.deadline) : Number.NaN
              ),
              ...movableSessions.map((session) => Date.parse(session.end_at))
            );
            planningTasks = [...tasks, ...movableTasks];
            planningSteps = [...steps, ...movableSteps];
            planningWindow = {
              ...input.window,
              end_at: new Date(movableEndMs).toISOString()
            };
            activePreservedTaskIds = preservedTaskIds.filter(
              (taskId) => !movableTaskIdSet.has(taskId)
            );
            rescheduleAssumption = `Task berprioritas lebih rendah dengan tenggat lebih longgar (${movableTasks
              .map((task) => `“${task.title}”`)
              .join(", ")}) ikut dijadwalkan ulang agar task mendesak tetap mendapat slot.`;
          }
        }

        const preservedTaskIdSet = new Set(activePreservedTaskIds);
        if (rescheduleAssumption) {
          commitments = listActiveCommitmentsInRange(
            db,
            auth.accountId,
            planningWindow.start_at,
            planningWindow.end_at
          );
        }
        const preservedSteps = (previousRevision?.preparation_steps ?? []).filter((step) =>
          preservedTaskIdSet.has(step.task_id)
        );
        const preservedSessions = previousSessions.filter((session) =>
          preservedTaskIdSet.has(session.task_id)
        );
        const policy = resolvePolicy(input.policy);
        const currentEnergy: Energy = input.current_energy ?? "medium";
        const now = nowUtc();

        const plannerInput = {
          tasks: planningTasks,
          preparation_steps: planningSteps,
          window: planningWindow,
          current_energy: currentEnergy,
          distribution,
          pinned_sessions: sessionOverrides,
          commitments,
          availability,
          expected_context_version: currentContextVersion,
          policy,
          now,
          draft_ttl_minutes: PLAN_DRAFT_TTL_MINUTES,
          previous_sessions: previousSessions,
          preserved_sessions: preservedSessions,
          preserved_session_priorities: preservedTaskPriorityMap
        };
        let plan = computeDeterministicPlan(plannerInput);
        let planningSource: "ai" | "deterministic" = "deterministic";
        let planningAudit: Record<string, unknown> = {};

        if (input.planning_mode !== "deterministic") {
          const selection = getAiSelection(db, auth.accountId);
          const model =
            selection && (await ai.hasConfiguredCredential(selection.provider))
              ? ai.getModel(selection.provider, selection.model)
              : undefined;

          if (!selection || !model) {
            if (input.planning_mode === "ai") {
              throw new AppError(
                503,
                "PROVIDER_UNAVAILABLE",
                "Provider AI belum dipilih atau kredensialnya belum tersedia."
              );
            }
            plan = {
              ...plan,
              assumptions: [
                ...plan.assumptions,
                "Mode AI tidak tersedia; jadwal dihitung dengan planner deterministik."
              ]
            };
          } else {
            const storedOverrides = (() => {
              try {
                return aiParameterOverridesSchema.parse(JSON.parse(selection.overrides_json));
              } catch {
                return undefined;
              }
            })();
            const authored = await withClientDisconnect(reply.raw, (signal) =>
              authorPlanSessions({
                ai,
                model,
                plannerInput,
                limits,
                provider: selection.provider,
                sessionId: createAiSessionId(),
                instruction: input.planning_note,
                selection: { mode: selection.mode, overrides: storedOverrides },
                signal
              })
            );

            if (!authored.ok) {
              if (input.planning_mode === "ai") {
                if (authored.reason === "invalid_candidates") {
                  throw constraintViolation(
                    "AI tidak menghasilkan jadwal yang memenuhi batasan setelah 3 percobaan.",
                    { provider_error_code: authored.errorCode }
                  );
                }
                throw new AppError(
                  503,
                  "PROVIDER_UNAVAILABLE",
                  authored.errorMessage,
                  { details: { provider_error_code: authored.errorCode } }
                );
              }
              plan = {
                ...plan,
                assumptions: [
                  ...plan.assumptions,
                  `Penulisan jadwal AI gagal (${authored.errorCode}); planner deterministik digunakan.`
                ]
              };
              planningAudit = {
                provider: authored.diagnostics.provider,
                model: authored.diagnostics.model,
                attempts: authored.diagnostics.attempts,
                provider_error_code: authored.errorCode
              };
            } else {
              planningSource = "ai";
              const aiWindow = authored.sessions.reduce(
                (window, session) => ({
                  start_at:
                    Date.parse(session.start_at) < Date.parse(window.start_at)
                      ? session.start_at
                      : window.start_at,
                  end_at:
                    Date.parse(session.end_at) > Date.parse(window.end_at)
                      ? session.end_at
                      : window.end_at,
                  timezone: window.timezone
                }),
                { ...plannerInput.window }
              );
              const toDiffEntry = (session: PlanSession) => ({
                task_id: session.task_id,
                preparation_step_id: session.preparation_step_id,
                title: session.title,
                start_at: session.start_at,
                end_at: session.end_at
              });
              plan = {
                window: aiWindow,
                sessions: authored.sessions,
                reasons: authored.reasons,
                assumptions: [
                  ...authored.assumptions,
                  "Jadwal ditulis AI lalu divalidasi kode tanpa mengubah slot secara otomatis."
                ],
                conflicts: [],
                alternatives: authored.alternatives,
                diff: {
                  before: previousSessions.map(toDiffEntry),
                  after: authored.sessions.map(toDiffEntry)
                },
                plan_hash: "",
                expires_at: new Date(
                  Date.parse(now) + PLAN_DRAFT_TTL_MINUTES * 60_000
                )
                  .toISOString()
                  .replace(/\.\d{3}Z$/, "Z")
              };
              planningAudit = {
                provider: authored.diagnostics.provider,
                model: authored.diagnostics.model,
                attempts: authored.diagnostics.attempts,
                tools_used: authored.diagnostics.tools_used,
                steps_executed: authored.diagnostics.steps_executed,
                estimated_cost_usd: authored.diagnostics.estimated_cost_usd
              };
            }
          }
        }

        if (rescheduleAssumption && !plan.assumptions.includes(rescheduleAssumption)) {
          plan = {
            ...plan,
            assumptions: [...plan.assumptions, rescheduleAssumption]
          };
        }

        const finalTaskIds = [...planningTasks.map((task) => task.id), ...activePreservedTaskIds];
        const finalSteps = [...planningSteps, ...preservedSteps];
        const finalSessions = [...plan.sessions, ...preservedSessions].sort(
          (left, right) =>
            Date.parse(left.start_at) - Date.parse(right.start_at) ||
            Date.parse(left.end_at) - Date.parse(right.end_at) ||
            left.task_id.localeCompare(right.task_id) ||
            (left.preparation_step_id ?? "").localeCompare(right.preparation_step_id ?? "") ||
            left.chunk_index - right.chunk_index
        );
        const finalWindow = preservedSessions.reduce(
          (window, session) => ({
            start_at:
              Date.parse(session.start_at) < Date.parse(window.start_at)
                ? session.start_at
                : window.start_at,
            end_at:
              Date.parse(session.end_at) > Date.parse(window.end_at)
                ? session.end_at
                : window.end_at,
            timezone: window.timezone
          }),
          { ...plan.window }
        );
        const finalReasons =
          preservedSessions.length > 0
            ? [...plan.reasons, "Sesi task lain dari revisi aktif dipertahankan agar rencana lama tidak hilang."]
            : plan.reasons;
        const finalDiff = {
          before: plan.diff.before,
          after: [
            ...plan.diff.after,
            ...preservedSessions.map((session) => ({
              task_id: session.task_id,
              preparation_step_id: session.preparation_step_id,
              title: session.title,
              start_at: session.start_at,
              end_at: session.end_at
            }))
          ].sort(
            (left, right) =>
              Date.parse(left.start_at) - Date.parse(right.start_at) ||
              Date.parse(left.end_at) - Date.parse(right.end_at) ||
              left.task_id.localeCompare(right.task_id) ||
              (left.preparation_step_id ?? "").localeCompare(right.preparation_step_id ?? "") ||
              (left.title < right.title ? -1 : left.title > right.title ? 1 : 0)
          )
        };
        const finalPlanHash = computePlanHash({
          task_ids: finalTaskIds,
          preparation_steps: finalSteps,
          sessions: finalSessions,
          window: finalWindow,
          current_energy: currentEnergy,
          policy,
          expected_context_version: currentContextVersion
        });

        return {
          commit: () => {
            const committedContextVersion = getPlanningContextVersion(db, auth.accountId);
            if (committedContextVersion !== currentContextVersion) {
              throw contextVersionConflict(
                "Konteks rencana berubah. Muat ulang pratinjau sebelum membuat draft.",
                {
                  expected_context_version: currentContextVersion,
                  actual_context_version: committedContextVersion
                }
              );
            }

            const draftRow = insertPlanDraft(db, {
              id: createId("pln"),
              account_id: auth.accountId,
              status: "awaiting_approval",
              planning_source: planningSource,
              distribution,
              session_overrides_json: JSON.stringify(sessionOverrides),
              version: 1,
              plan_hash: finalPlanHash,
              expected_context_version: currentContextVersion,
              window_start_at: finalWindow.start_at,
              window_end_at: finalWindow.end_at,
              window_timezone: finalWindow.timezone,
              current_energy: currentEnergy,
              policy_json: JSON.stringify(policy),
              task_ids_json: JSON.stringify(finalTaskIds),
              preparation_steps_json: JSON.stringify(finalSteps),
              sessions_json: JSON.stringify(finalSessions),
              reasons_json: JSON.stringify(finalReasons),
              assumptions_json: JSON.stringify(plan.assumptions),
              conflicts_json: JSON.stringify(plan.conflicts),
              alternatives_json: JSON.stringify(plan.alternatives),
              diff_json: JSON.stringify(finalDiff),
              expires_at: plan.expires_at,
              created_at: now,
              updated_at: now
            });

            recordAudit(db, request, {
              action: "plan_draft.create",
              resourceType: "plan_draft",
              resourceId: draftRow.id,
              statusCode: 201,
              details: {
                plan_hash: draftRow.plan_hash,
                context_version: currentContextVersion,
                session_count: finalSessions.length,
                conflict_count: plan.conflicts.length,
                planning_source: planningSource,
                rescheduled_active_tasks: rescheduleAssumption !== null,
                ...planningAudit
              }
            });

            return {
              statusCode: 201,
              body: planDraftSchema.parse(toPlanDraft(draftRow)),
              headers: { ETag: resourceEtag(draftRow.version) }
            };
          }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });

  // --- GET /v1/plans/drafts/:draftId ---
  app.get("/v1/plans/drafts/:draftId", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { draftId: string };
    const row = getPlanDraft(db, auth.accountId, params.draftId);
    if (!row) throw notFound("PlanDraft tidak ditemukan.");

    const draft = toPlanDraft(row);
    const now = nowUtc();
    if (
      (draft.status === "awaiting_approval" || draft.status === "draft") &&
      Date.parse(draft.expires_at) <= Date.parse(now)
    ) {
      draft.status = "expired";
    }

    reply.header("ETag", resourceEtag(draft.version));
    return planDraftSchema.parse(draft);
  });

  // --- POST /v1/plans/drafts/:draftId/decision ---
  app.post(
    "/v1/plans/drafts/:draftId/decision",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { draftId: string };
      const input = planDecisionRequestSchema.parse(request.body);

      const outcome = executeIdempotent(
        db,
        request,
        {
          method: "POST",
          path: `/v1/plans/drafts/${params.draftId}/decision`,
          payload: input,
          required: true,
          cacheResponse: input.decision !== "approve"
        },
        () => {
          const row = getPlanDraft(db, auth.accountId, params.draftId);
          if (!row) throw notFound("PlanDraft tidak ditemukan.");

          if (row.status === "applied" || row.status === "rejected" || row.status === "expired") {
            throw approvalRequired("Pratinjau rencana ini sudah tidak bisa diputuskan. Hitung ulang pratinjaunya.", {
              draft_id: row.id,
              status: row.status
            });
          }

          if (input.plan_hash !== row.plan_hash) {
            throw approvalRequired("Pratinjau rencana sudah berubah. Muat ulang lalu tinjau kembali.", {
              expected_plan_hash: row.plan_hash,
              received_plan_hash: input.plan_hash
            });
          }

          const currentContextVersion = getPlanningContextVersion(db, auth.accountId);
          if (
            input.expected_context_version !== currentContextVersion ||
            row.expected_context_version !== currentContextVersion
          ) {
            throw contextVersionConflict(
              "Konteks rencana berubah. Muat ulang pratinjau sebelum menyetujui.",
              {
                expected_context_version: input.expected_context_version,
                actual_context_version: currentContextVersion
              }
            );
          }

          const now = nowUtc();
          if (Date.parse(row.expires_at) <= Date.parse(now)) {
            throw planExpired("PlanDraft sudah kedaluwarsa. Buat draft baru.", {
              draft_id: row.id,
              expires_at: row.expires_at
            });
          }

          const draft = toPlanDraft(row);

          if (input.decision === "approve") {
            const blockingConflicts = draft.conflicts.filter((c) => c.severity === "blocking");
            if (blockingConflicts.length > 0) {
              throw constraintViolation(
                "PlanDraft masih memiliki konflik blocking dan belum dapat disetujui.",
                { conflicts: blockingConflicts.map((c) => c.code) }
              );
            }

            expireOpenApprovalsForDraft(db, auth.accountId, row.id);

            const plaintextToken = randomToken();
            const approvalRow = insertApproval(db, {
              id: createId("apr"),
              account_id: auth.accountId,
              draft_id: row.id,
              plan_hash: row.plan_hash,
              expected_context_version: currentContextVersion,
              scope: "plan_and_preparation",
              status: "approved",
              token_hash: sha256Hex(plaintextToken),
              expires_at: row.expires_at,
              decided_at: now,
              consumed_at: null,
              created_at: now
            });

            recordAudit(db, request, {
              action: "plan_draft.approve",
              resourceType: "approval",
              resourceId: approvalRow.id,
              statusCode: 200,
              details: { draft_id: row.id, plan_hash: row.plan_hash }
            });

            return {
              statusCode: 200,
              body: planDecisionResponseSchema.parse({
                draft,
                approval: toApproval(approvalRow, plaintextToken)
              }),
              headers: { ETag: resourceEtag(row.version) }
            };
          }

          if (input.decision === "reject") {
            expireOpenApprovalsForDraft(db, auth.accountId, row.id);

            const updatedDraft = updatePlanDraftRow(db, {
              ...row,
              status: "rejected",
              version: row.version + 1,
              updated_at: now
            });

            const approvalRow = insertApproval(db, {
              id: createId("apr"),
              account_id: auth.accountId,
              draft_id: row.id,
              plan_hash: row.plan_hash,
              expected_context_version: currentContextVersion,
              scope: "plan_and_preparation",
              status: "rejected",
              token_hash: null,
              expires_at: row.expires_at,
              decided_at: now,
              consumed_at: null,
              created_at: now
            });

            recordAudit(db, request, {
              action: "plan_draft.reject",
              resourceType: "plan_draft",
              resourceId: row.id,
              statusCode: 200,
              details: { approval_id: approvalRow.id }
            });

            return {
              statusCode: 200,
              body: planDecisionResponseSchema.parse({
                draft: toPlanDraft(updatedDraft),
                approval: toApproval(approvalRow, null)
              }),
              headers: { ETag: resourceEtag(updatedDraft.version) }
            };
          }

          // decision === "request_changes": invalidates previous approvals and produces a new draft version
          expireOpenApprovalsForDraft(db, auth.accountId, row.id);

          const nextWindow = input.changes?.window ?? draft.window;
          const nextEnergy: Energy = input.changes?.current_energy ?? draft.current_energy ?? "medium";
          const nextSteps = resolveStepsForPlanning(auth.accountId, draft.task_ids, input.changes?.preparation_steps ?? draft.preparation_steps);
          const nextPolicy = resolvePolicy(input.changes?.policy, getPlanDraftPolicy(row));
          const nextDistribution = (input.changes?.distribution ?? row.distribution) as PlanDistributionMode;
          const nextSessionOverrides =
            input.changes?.session_overrides ?? getPlanDraftSessionOverrides(row);
          const tasks = loadValidatedTasks(auth.accountId, draft.task_ids);
          validateSessionOverrides(nextSessionOverrides, tasks, nextSteps);
          const availabilityRow = getAvailability(db, auth.accountId);
          const availability = availabilityRow ? toAvailability(availabilityRow) : null;
          const commitmentRange = commitmentRangeWithOverrides(
            nextWindow,
            nextSessionOverrides
          );
          const commitments = listActiveCommitmentsInRange(
            db,
            auth.accountId,
            commitmentRange.start_at,
            commitmentRange.end_at
          );
          const activeRevision = getActivePlanRevision(db, auth.accountId);
          const previousSessions = activeRevision ? toPlanRevision(activeRevision).sessions : [];

          const recomputed = computeDeterministicPlan({
            tasks,
            preparation_steps: nextSteps,
            window: nextWindow,
            current_energy: nextEnergy,
            distribution: nextDistribution,
            pinned_sessions: nextSessionOverrides,
            commitments,
            availability,
            expected_context_version: currentContextVersion,
            policy: nextPolicy,
            now,
            draft_ttl_minutes: PLAN_DRAFT_TTL_MINUTES,
            previous_sessions: previousSessions
          });

          const updatedDraft = updatePlanDraftRow(db, {
            ...row,
            status: "awaiting_approval",
            planning_source: "deterministic",
            distribution: nextDistribution,
            session_overrides_json: JSON.stringify(nextSessionOverrides),
            version: row.version + 1,
            plan_hash: recomputed.plan_hash,
            expected_context_version: currentContextVersion,
            window_start_at: recomputed.window.start_at,
            window_end_at: recomputed.window.end_at,
            window_timezone: recomputed.window.timezone,
            current_energy: nextEnergy,
            policy_json: JSON.stringify(nextPolicy),
            preparation_steps_json: JSON.stringify(nextSteps),
            sessions_json: JSON.stringify(recomputed.sessions),
            reasons_json: JSON.stringify(
              input.note ? [...recomputed.reasons, `Catatan perubahan: ${input.note}`] : recomputed.reasons
            ),
            assumptions_json: JSON.stringify(recomputed.assumptions),
            conflicts_json: JSON.stringify(recomputed.conflicts),
            alternatives_json: JSON.stringify(recomputed.alternatives),
            diff_json: JSON.stringify(recomputed.diff),
            expires_at: recomputed.expires_at,
            updated_at: now
          });

          recordAudit(db, request, {
            action: "plan_draft.request_changes",
            resourceType: "plan_draft",
            resourceId: row.id,
            statusCode: 200,
            details: {
              new_version: updatedDraft.version,
              new_plan_hash: updatedDraft.plan_hash
            }
          });

          return {
            statusCode: 200,
            body: planDecisionResponseSchema.parse({
              draft: toPlanDraft(updatedDraft),
              approval: null
            }),
            headers: { ETag: resourceEtag(updatedDraft.version) }
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );

  // --- POST /v1/plans/drafts/:draftId/apply ---
  app.post(
    "/v1/plans/drafts/:draftId/apply",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { draftId: string };
      const input = applyPlanRequestSchema.parse(request.body);

      if (input.draft_id !== params.draftId) {
        throw invalidRequest("Permintaan tidak cocok dengan pratinjau yang dibuka. Muat ulang lalu coba lagi.", {
          path_draft_id: params.draftId,
          body_draft_id: input.draft_id
        });
      }

      const outcome = executeIdempotent(
        db,
        request,
        {
          method: "POST",
          path: `/v1/plans/drafts/${params.draftId}/apply`,
          payload: input,
          required: true
        },
        () => {
          const draftRow = getPlanDraft(db, auth.accountId, params.draftId);
          if (!draftRow) throw notFound("PlanDraft tidak ditemukan.");

          const tokenHash = sha256Hex(input.approval_token);
          const approvalRow = findApprovalByTokenHash(db, auth.accountId, draftRow.id, tokenHash);

          // If draft is already applied, return same revision ONLY if binding matches; else 409
          if (draftRow.status === "applied") {
            if (
              approvalRow &&
              approvalRow.status === "consumed" &&
              approvalRow.plan_hash === input.plan_hash &&
              approvalRow.expected_context_version === input.expected_context_version &&
              draftRow.plan_hash === input.plan_hash
            ) {
              const existingRevision = getPlanRevisionBySourceDraft(db, auth.accountId, draftRow.id);
              if (existingRevision) {
                const existingReminders = listRemindersForRevision(
                  db,
                  auth.accountId,
                  existingRevision.id
                ).map(toReminder);
                const replayedAuditEventId = findApplyAuditEventId(
                  db,
                  auth.accountId,
                  existingRevision.id
                );
                if (!replayedAuditEventId) {
                  throw storageFailure(
                    "Audit penerapan rencana tidak ditemukan untuk revisi aktif."
                  );
                }
                return {
                  statusCode: 201,
                  body: applyPlanResponseSchema.parse({
                    revision: toPlanRevision(existingRevision),
                    reminders: existingReminders,
                    audit_event_id: replayedAuditEventId
                  }),
                  headers: { ETag: resourceEtag(existingRevision.revision_number) }
                };
              }
            }
            throw approvalRequired("Rencana ini sudah diterapkan dengan persetujuan lain. Muat ulang data terbaru.", {
              draft_id: draftRow.id
            });
          }

          if (draftRow.status !== "awaiting_approval") {
            throw approvalRequired(
              "Pratinjau rencana ini sudah tidak bisa diterapkan. Hitung ulang pratinjaunya.",
              { draft_id: draftRow.id, status: draftRow.status }
            );
          }

          if (input.plan_hash !== draftRow.plan_hash) {
            throw approvalRequired("Pratinjau rencana sudah berubah. Muat ulang lalu tinjau kembali.", {
              expected_plan_hash: draftRow.plan_hash,
              received_plan_hash: input.plan_hash
            });
          }

          if (!approvalRow || approvalRow.status !== "approved") {
            throw approvalRequired("Persetujuan ini sudah tidak berlaku. Setujui ulang pratinjau rencananya.", {
              draft_id: draftRow.id
            });
          }

          if (
            approvalRow.plan_hash !== draftRow.plan_hash ||
            approvalRow.expected_context_version !== input.expected_context_version
          ) {
            throw approvalRequired("Persetujuan ini milik versi rencana yang berbeda. Setujui ulang pratinjaunya.", {
              draft_id: draftRow.id
            });
          }

          const now = nowUtc();
          if (
            Date.parse(approvalRow.expires_at) <= Date.parse(now) ||
            Date.parse(draftRow.expires_at) <= Date.parse(now)
          ) {
            throw approvalRequired("Persetujuan sudah kedaluwarsa. Buat dan setujui draft baru.", {
              reason: "approval_expired",
              expires_at: approvalRow.expires_at
            });
          }

          const currentContextVersion = getPlanningContextVersion(db, auth.accountId);
          if (
            input.expected_context_version !== currentContextVersion ||
            draftRow.expected_context_version !== currentContextVersion
          ) {
            throw contextVersionConflict(
              "Konteks rencana berubah setelah pratinjau. Muat ulang dan setujui draft baru.",
              {
                expected_context_version: input.expected_context_version,
                actual_context_version: currentContextVersion
              }
            );
          }

          const draft = toPlanDraft(draftRow);
          const blockingConflicts = draft.conflicts.filter((c) => c.severity === "blocking");
          if (blockingConflicts.length > 0) {
            throw constraintViolation(
              "Core constraint masih dilanggar sehingga rencana tidak dapat diterapkan.",
              { conflicts: blockingConflicts.map((c) => c.code) }
            );
          }

          // Revalidate that all tasks are still active/draft/scheduled
          loadValidatedTasks(auth.accountId, draft.task_ids);

          // --- Atomic commit: invalidate older drafts, supersede old revision, insert new revision,
          //     consume approval, schedule tasks/steps, cancel old reminders, derive new reminders, audit ---
          const nextContextVersion = bumpPlanningContextVersion(db, auth.accountId, now);
          supersedeActivePlanRevision(db, auth.accountId, now);

          const revisionNumber = nextPlanRevisionNumber(db, auth.accountId);
          const revisionRow = insertPlanRevision(db, {
            id: createId("rev"),
            account_id: auth.accountId,
            revision_number: revisionNumber,
            source_draft_id: draftRow.id,
            approval_id: approvalRow.id,
            plan_hash: draftRow.plan_hash,
            context_version: nextContextVersion,
            status: "active",
            planning_source: draftRow.planning_source,
            window_start_at: draftRow.window_start_at,
            window_end_at: draftRow.window_end_at,
            window_timezone: draftRow.window_timezone,
            task_ids_json: draftRow.task_ids_json,
            preparation_steps_json: draftRow.preparation_steps_json,
            sessions_json: draftRow.sessions_json,
            reasons_json: draftRow.reasons_json,
            assumptions_json: draftRow.assumptions_json,
            created_at: now,
            superseded_at: null
          });

          updatePlanDraftRow(db, {
            ...draftRow,
            status: "applied",
            version: draftRow.version + 1,
            updated_at: now
          });

          updateApprovalStatus(db, auth.accountId, approvalRow.id, "consumed", now);

          const scheduledTaskIds = Array.from(new Set(draft.sessions.map((s) => s.task_id)));
          markTasksScheduled(db, auth.accountId, scheduledTaskIds, now);

          const scheduledStepIds = Array.from(
            new Set(
              draft.sessions
                .map((s) => s.preparation_step_id)
                .filter((id): id is string => id !== null)
            )
          );
          markPreparationStepsScheduled(db, auth.accountId, scheduledStepIds, now);

          cancelActiveRemindersForAccount(db, auth.accountId, now);

          const revision = toPlanRevision(revisionRow);
          const availabilityRow = getAvailability(db, auth.accountId);
          const quietHours = availabilityRow
            ? {
                timezone: availabilityRow.timezone,
                quiet_hours_start: availabilityRow.quiet_hours_start,
                quiet_hours_end: availabilityRow.quiet_hours_end
              }
            : null;

          const derivedReminders = deriveRemindersFromRevision({
            revision,
            quietHours,
            now,
            leadMinutes: DEFAULT_REMINDER_LEAD_MINUTES
          });

          const reminderRows = derivedReminders.map((rem) =>
            insertReminder(db, {
              id: createId("rem"),
              account_id: auth.accountId,
              revision_id: rem.revision_id,
              task_id: rem.task_id,
              preparation_step_id: rem.preparation_step_id,
              session_id: rem.session_id,
              kind: rem.kind,
              title: rem.title,
              action_label: rem.action_label,
              scheduled_at: rem.scheduled_at,
              next_attempt_at: rem.next_attempt_at,
              status: "scheduled",
              retry_count: 0,
              version: 1,
              created_at: now,
              updated_at: now
            })
          );

          const auditEventId = recordAudit(db, request, {
            action: "plan.apply",
            resourceType: "plan_revision",
            resourceId: revision.id,
            statusCode: 201,
            details: {
              draft_id: draftRow.id,
              approval_id: approvalRow.id,
              plan_hash: draftRow.plan_hash,
              revision_number: revision.revision_number,
              reminder_count: reminderRows.length
            }
          });

          return {
            statusCode: 201,
            body: applyPlanResponseSchema.parse({
              revision,
              reminders: reminderRows.map(toReminder),
              audit_event_id: auditEventId
            }),
            headers: { ETag: resourceEtag(revision.revision_number) }
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );

  // --- POST /v1/replans ---
  app.post("/v1/replans", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const input = createReplanRequestSchema.parse(request.body);

    const outcome = executeIdempotent(
      db,
      request,
      { method: "POST", path: "/v1/replans", payload: input, required: true },
      () => {
        const currentContextVersion = getPlanningContextVersion(db, auth.accountId);
        if (
          input.expected_context_version !== undefined &&
          input.expected_context_version !== currentContextVersion
        ) {
          throw contextVersionConflict(
            "Konteks rencana berubah. Muat ulang sebelum membuat replan.",
            {
              expected_context_version: input.expected_context_version,
              actual_context_version: currentContextVersion
            }
          );
        }

        const activeRevisionRow = getActivePlanRevision(db, auth.accountId);
        const activeRevision = activeRevisionRow ? toPlanRevision(activeRevisionRow) : null;
        const taskIds = input.task_ids ?? activeRevision?.task_ids ?? [];
        if (taskIds.length === 0) {
          throw validationFailed(
            "Tidak ada task aktif untuk direncanakan ulang. Sertakan task_ids.",
            { field: "task_ids" }
          );
        }

        const tasks = loadValidatedTasks(auth.accountId, taskIds);
        const steps = resolveStepsForPlanning(auth.accountId, taskIds, input.preparation_steps);
        const sessionOverrides = input.session_overrides ?? [];
        validateSessionOverrides(sessionOverrides, tasks, steps);
        const availabilityRow = getAvailability(db, auth.accountId);
        const availability = availabilityRow ? toAvailability(availabilityRow) : null;
        const commitmentRange = commitmentRangeWithOverrides(input.window, sessionOverrides);
        const commitments = listActiveCommitmentsInRange(
          db,
          auth.accountId,
          commitmentRange.start_at,
          commitmentRange.end_at
        );
        const policy = resolvePolicy(input.policy);
        const currentEnergy: Energy = input.current_energy ?? "medium";
        const now = nowUtc();

        const plan = computeDeterministicPlan({
          tasks,
          preparation_steps: steps,
          window: input.window,
          current_energy: currentEnergy,
          distribution: input.distribution ?? "auto",
          pinned_sessions: input.session_overrides,
          commitments,
          availability,
          expected_context_version: currentContextVersion,
          policy,
          now,
          draft_ttl_minutes: PLAN_DRAFT_TTL_MINUTES,
          previous_sessions: activeRevision?.sessions ?? []
        });

        const draftRow = insertPlanDraft(db, {
          id: createId("pln"),
          account_id: auth.accountId,
          status: "awaiting_approval",
          planning_source: "deterministic",
          distribution: input.distribution ?? "auto",
          session_overrides_json: JSON.stringify(sessionOverrides),
          version: 1,
          plan_hash: plan.plan_hash,
          expected_context_version: currentContextVersion,
          window_start_at: plan.window.start_at,
          window_end_at: plan.window.end_at,
          window_timezone: plan.window.timezone,
          current_energy: currentEnergy,
          policy_json: JSON.stringify(policy),
          task_ids_json: JSON.stringify(tasks.map((t) => t.id)),
          preparation_steps_json: JSON.stringify(steps),
          sessions_json: JSON.stringify(plan.sessions),
          reasons_json: JSON.stringify([`Replan: ${input.reason}`, ...plan.reasons]),
          assumptions_json: JSON.stringify(plan.assumptions),
          conflicts_json: JSON.stringify(plan.conflicts),
          alternatives_json: JSON.stringify(plan.alternatives),
          diff_json: JSON.stringify(plan.diff),
          expires_at: plan.expires_at,
          created_at: now,
          updated_at: now
        });

        recordAudit(db, request, {
          action: "plan.replan",
          resourceType: "plan_draft",
          resourceId: draftRow.id,
          statusCode: 201,
          details: {
            reason: input.reason,
            previous_revision_id: activeRevision?.id ?? null,
            plan_hash: draftRow.plan_hash
          }
        });

        return {
          statusCode: 201,
          body: planDraftSchema.parse(toPlanDraft(draftRow)),
          headers: { ETag: resourceEtag(draftRow.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });

  // --- GET /v1/plan-revisions ---
  app.get("/v1/plan-revisions", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const query = planRevisionListQuerySchema.parse(request.query ?? {});
    const limit = clampPageLimit(query.limit ?? DEFAULT_PAGE_LIMIT);
    const rows = listPlanRevisions(db, auth.accountId, {
      status: query.status,
      limit,
      cursor: query.cursor
    });
    const page = toPage(rows, limit, (row) => ({ created_at: row.created_at, id: row.id }));

    return {
      items: page.items.map(toPlanRevision),
      next_cursor: page.next_cursor,
      has_more: page.has_more
    };
  });

  // --- GET /v1/plan-revisions/:revisionId ---
  app.get(
    "/v1/plan-revisions/:revisionId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { revisionId: string };
      const row = getPlanRevisionById(db, auth.accountId, params.revisionId);
      if (!row) throw notFound("PlanRevision tidak ditemukan.");

      reply.header("ETag", resourceEtag(row.revision_number));
      return planRevisionSchema.parse(toPlanRevision(row));
    }
  );
}
