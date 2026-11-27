import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  AppError,
  approvalRequired,
  approveAssistantProposalRequestSchema,
  approveAssistantProposalResponseSchema,
  assistantSessionDetailSchema,
  assistantSessionExportSchema,
  assistantSessionListResponseSchema,
  assistantSessionSummarySchema,
  canonicalJson,
  classifyIntent,
  computeDeterministicPlan,
  computePlanHash,
  constraintViolation,
  contextVersionConflict,
  createAssistantSessionRequestSchema,
  createCommitmentSchema,
  createId,
  createTaskDraftSchema,
  deriveDraftReadiness,
  deriveRemindersFromRevision,
  energySchema,
  invalidTimeWindow,
  isEndAfterStart,
  isValidIanaZone,
  notFound,
  planDistributionModeSchema,
  planDraftInputStepSchema,
  plannerPolicySchema,
  planningWindowSchema,
  rateLimited,
  rejectAssistantProposalResponseSchema,
  reviseAssistantProposalRequestSchema,
  reviseAssistantProposalResponseSchema,
  saveAvailabilitySchema,
  sendAssistantMessageRequestSchema,
  sendAssistantMessageResponseSchema,
  sessionOverrideSchema,
  updateTaskSchema,
  validationFailed,
  z,
  type AssistantStreamEvent,
  type CaptureActivity,
  type CaptureProviderStatus,
  type Energy,
  type PlanDistributionMode,
  type PlanDraftInputStep,
  type PlannerTaskInput,
  type Priority,
  type SessionOverride,
  type TaskStatus
} from "@malamin/core";
import {
  buildDeterministicAssistantFallback,
  computeRescheduleProposal,
  runAssistantAgent,
  type StagedAssistantProposal
} from "../ai/assistant-agent";
import { createAiSessionId, type AiRuntime } from "../ai/catalog";
import {
  AI_RATE_LIMITS,
  DEFAULT_PLANNER_POLICY,
  DEFAULT_REMINDER_LEAD_MINUTES,
  PLAN_DRAFT_TTL_MINUTES,
  type AgentLimits
} from "../config";
import { nowIso, withTransaction } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { executeIdempotent, executeIdempotentAsync } from "../http/idempotency";
import { sendOutcome } from "../http/respond";
import { sha256Hex } from "../http/security";
import type { RateLimit } from "../http/security-controls";
import { getAiSelection } from "../repositories/ai";
import { getOrCreateDefaultAreaId } from "../repositories/areas";
import {
  createAssistantSession,
  deleteAssistantMessagesByIds,
  deleteAssistantSession,
  getAssistantProposal,
  getAssistantSessionDetail,
  getAssistantSessionRow,
  getAssistantSessionSummary,
  insertAssistantMessage,
  insertAssistantProposal,
  listAssistantMessagesForSession,
  listAssistantProposalsForMessage,
  listAssistantSessions,
  listRecentAssistantMessages,
  toAssistantMessage,
  toAssistantProposal,
  touchAssistantSession,
  updateAssistantProposalStatus,
  updateAssistantSessionTitle
} from "../repositories/assistant";
import {
  getTask,
  insertTaskDraft,
  parseStringArray,
  updateTask,
  type TaskRow
} from "../repositories/drafts";
import {
  bumpPlanningContextVersion,
  cancelActiveRemindersForAccount,
  cancelActiveRemindersForTask,
  getActivePlanRevision,
  getPlanningContextVersion,
  insertApproval,
  insertPlanDraft,
  insertPlanRevision,
  insertReminder,
  markPreparationStepsScheduled,
  markTasksScheduled,
  nextPlanRevisionNumber,
  supersedeActivePlanRevision,
  toPlanRevision
} from "../repositories/planning";
import {
  getAvailability,
  getCommitment,
  insertAvailability,
  insertCommitment,
  listActiveCommitmentsInRange,
  toAvailability,
  updateAvailabilityRow,
  updateCommitmentRow
} from "../repositories/routine";

const DEFAULT_SESSION_TITLES = new Set(["Sesi Baru", "Konsultasi Baru"]);

function deriveSessionTitle(content: string): string {
  const collapsed = content.replace(/\s+/g, " ").trim();
  if (collapsed.length <= 60) return collapsed;
  return `${collapsed.slice(0, 57).trimEnd()}...`;
}

function computeProposalHash(staged: StagedAssistantProposal): string {
  return `sha256:${sha256Hex(
    canonicalJson({
      action_type: staged.action_type,
      payload: staged.payload,
      expected_context_version: staged.expected_context_version
    })
  )}`;
}

function taskPlanningFieldsChanged(
  row: TaskRow,
  input: { deadline?: string | null; estimate_minutes?: number | null; priority?: Priority }
): boolean {
  return (
    (input.deadline !== undefined && input.deadline !== row.deadline) ||
    (input.estimate_minutes !== undefined && input.estimate_minutes !== row.estimate_minutes) ||
    (input.priority !== undefined && input.priority !== row.priority)
  );
}

const reschedulePayloadSchema = z.object({
  task_ids: z.array(z.string().min(1)).min(1),
  preparation_steps: z.array(planDraftInputStepSchema).default([]),
  window: planningWindowSchema,
  current_energy: energySchema.default("medium"),
  distribution: planDistributionModeSchema.optional(),
  policy: plannerPolicySchema.optional(),
  session_overrides: z.array(sessionOverrideSchema).optional(),
  reason: z.string().optional()
});

function validateAssistantSessionOverrides(
  overrides: readonly SessionOverride[],
  tasks: readonly PlannerTaskInput[],
  steps: readonly PlanDraftInputStep[]
): void {
  const taskIdSet = new Set(tasks.map((t) => t.id));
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
        `session_overrides[${index}] merujuk task_id yang tidak termasuk dalam target usulan.`,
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

export function registerAssistantRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    requireAuth: preHandlerHookHandler;
    rateLimit: RateLimit;
    ai: AiRuntime;
    limits: AgentLimits;
    clock: () => Date;
  }
): void {
  const { db, requireAuth, rateLimit, ai, limits, clock } = deps;

  app.get("/v1/assistant/sessions", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const items = listAssistantSessions(db, auth.accountId);
    return assistantSessionListResponseSchema.parse({ items });
  });

  app.post("/v1/assistant/sessions", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const input = createAssistantSessionRequestSchema.parse(request.body ?? {});

    const outcome = executeIdempotent(
      db,
      request,
      { method: "POST", path: "/v1/assistant/sessions", payload: input, required: true },
      () => {
        const createdAt = nowIso();
        const session = createAssistantSession(db, {
          id: createId("asx"),
          accountId: auth.accountId,
          title: input.title ?? "Sesi Baru",
          createdAt,
          updatedAt: createdAt
        });

        recordAudit(db, request, {
          action: "assistant.session.create",
          resourceType: "assistant_session",
          resourceId: session.id,
          statusCode: 201
        });

        return {
          statusCode: 201,
          body: assistantSessionSummarySchema.parse(session)
        };
      }
    );

    return sendOutcome(reply, outcome);
  });

  app.get("/v1/assistant/sessions/:sessionId", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const params = request.params as { sessionId: string };
    const detail = getAssistantSessionDetail(db, auth.accountId, params.sessionId);
    if (!detail) throw notFound("Sesi asisten tidak ditemukan.");
    return assistantSessionDetailSchema.parse(detail);
  });

  app.delete("/v1/assistant/sessions/:sessionId", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { sessionId: string };

    const outcome = executeIdempotent(
      db,
      request,
      {
        method: "DELETE",
        path: `/v1/assistant/sessions/${params.sessionId}`,
        payload: { session_id: params.sessionId },
        required: true
      },
      () => {
        const deleted = deleteAssistantSession(db, auth.accountId, params.sessionId);
        if (!deleted) throw notFound("Sesi asisten tidak ditemukan.");

        recordAudit(db, request, {
          action: "assistant.session.delete",
          resourceType: "assistant_session",
          resourceId: params.sessionId,
          statusCode: 204
        });

        return {
          statusCode: 204,
          body: null
        };
      }
    );

    if (outcome.statusCode === 204) {
      return reply.code(204).send();
    }
    return sendOutcome(reply, outcome);
  });

  app.get("/v1/assistant/sessions/:sessionId/export", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const params = request.params as { sessionId: string };
    const detail = getAssistantSessionDetail(db, auth.accountId, params.sessionId);
    if (!detail) throw notFound("Sesi asisten tidak ditemukan.");

    return assistantSessionExportSchema.parse({
      exported_at: nowIso(),
      session: detail.session,
      messages: detail.messages,
      proposals: detail.proposals
    });
  });

  app.post(
    "/v1/assistant/sessions/:sessionId/messages",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.assistantMessage)] },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { sessionId: string };
      const input = sendAssistantMessageRequestSchema.parse(request.body);

      if (!isValidIanaZone(input.timezone)) {
        throw invalidTimeWindow("Timezone IANA tidak valid.", { timezone: input.timezone });
      }

      const stream = (request.query as { stream?: string } | undefined)?.stream === "true";
      const writeSse = (
        event: "activity" | "thinking" | "text" | "step" | "final" | "error",
        data: unknown
      ) => {
        if (!stream || reply.raw.writableEnded || reply.raw.destroyed) return;
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      if (stream) {
        reply.hijack();
        reply.raw.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no"
        });
      }

      let outcome: Awaited<ReturnType<typeof executeIdempotentAsync>>;
      try {
        outcome = await executeIdempotentAsync(
          db,
          request,
          {
            method: "POST",
            path: `/v1/assistant/sessions/${params.sessionId}/messages`,
            payload: input,
            required: true
          },
          async () => {
            const session = getAssistantSessionRow(db, auth.accountId, params.sessionId);
            if (!session) throw notFound("Sesi asisten tidak ditemukan.");

            const runNowDate = input.now ? new Date(input.now) : clock();
            const runNowIso = runNowDate.toISOString().replace(/\.\d{3}Z$/, "Z");

            let effectiveContent = input.content;
            if (input.retry_of_message_id) {
              const allMessages = listAssistantMessagesForSession(db, auth.accountId, session.id);
              const targetMsg = allMessages.find((m) => m.id === input.retry_of_message_id);
              if (!targetMsg) {
                throw notFound("Pesan asisten yang ingin diulang tidak ditemukan.");
              }
              const lastMsg = allMessages[allMessages.length - 1];
              if (targetMsg.role !== "assistant" || lastMsg?.id !== targetMsg.id) {
                throw constraintViolation(
                  "Hanya balasan asisten terakhir dalam sesi yang dapat dibuat ulang.",
                  { retry_of_message_id: input.retry_of_message_id }
                );
              }
              const attachedProposals = listAssistantProposalsForMessage(
                db,
                auth.accountId,
                session.id,
                targetMsg.id
              );
              if (attachedProposals.some((p) => p.status === "approved")) {
                throw constraintViolation(
                  "Jawaban ini sudah punya perubahan yang disetujui; kirim pesan baru saja.",
                  { retry_of_message_id: input.retry_of_message_id }
                );
              }
              const prevUserMsg = allMessages[allMessages.length - 2];
              if (!prevUserMsg || prevUserMsg.role !== "user") {
                throw constraintViolation(
                  "Pesan pengguna sebelum balasan asisten tersebut tidak ditemukan.",
                  { retry_of_message_id: input.retry_of_message_id }
                );
              }

              effectiveContent = prevUserMsg.content;
              withTransaction(db, () => {
                deleteAssistantMessagesByIds(db, auth.accountId, session.id, [
                  prevUserMsg.id,
                  targetMsg.id
                ]);
              });
            }

            // Step 1: Deterministic intent router — runs BEFORE any model or tool call.
            const classification = classifyIntent(effectiveContent);
            if (classification.intent === "out_of_scope") {
              const refusalText = `${classification.out_of_scope.explanation} ${classification.out_of_scope.nearest_action}`;
              const persisted = withTransaction(db, () => {
                const timestamp = nowIso();
                const userMsg = insertAssistantMessage(db, {
                  id: createId("ams"),
                  sessionId: session.id,
                  accountId: auth.accountId,
                  role: "user",
                  content: effectiveContent,
                  providerStatus: "not_used",
                  toolsUsed: [],
                  createdAt: timestamp
                });
                const assistantMsg = insertAssistantMessage(db, {
                  id: createId("ams"),
                  sessionId: session.id,
                  accountId: auth.accountId,
                  role: "assistant",
                  content: refusalText,
                  providerStatus: "not_used",
                  toolsUsed: [],
                  createdAt: new Date(Date.parse(timestamp) + 1).toISOString()
                });

                if (DEFAULT_SESSION_TITLES.has(session.title)) {
                  updateAssistantSessionTitle(
                    db,
                    auth.accountId,
                    session.id,
                    deriveSessionTitle(effectiveContent),
                    timestamp
                  );
                } else {
                  touchAssistantSession(db, auth.accountId, session.id, timestamp);
                }

                recordAudit(db, request, {
                  action: "assistant.message.out_of_scope",
                  resourceType: "assistant_session",
                  resourceId: session.id,
                  statusCode: 200,
                  details: {
                    intent: "out_of_scope",
                    category: classification.out_of_scope.category,
                    tools_used: [],
                    provider_status: "not_used",
                    ...(input.retry_of_message_id
                      ? { retry_of_message_id: input.retry_of_message_id }
                      : {})
                  }
                });

                const summary = getAssistantSessionSummary(db, auth.accountId, session.id);
                if (!summary) throw notFound("Sesi asisten tidak ditemukan.");
                return { summary, userMsg, assistantMsg };
              });

              const body = sendAssistantMessageResponseSchema.parse({
                session: persisted.summary,
                user_message: toAssistantMessage(persisted.userMsg),
                assistant_message: toAssistantMessage(persisted.assistantMsg),
                proposals: [],
                provider_status: "not_used",
                provider_error: null,
                tools_used: []
              });
              return { statusCode: 200, body };
            }

            // Step 2: Load bounded session history before adding the new turn.
            const history = listRecentAssistantMessages(db, auth.accountId, session.id, 16);

            // Step 3: Provider path if configured, otherwise deterministic local consultation fallback.
            let providerStatus: CaptureProviderStatus = "not_configured";
            let providerError: { code: string; message: string } | null = null;
            let assistantContent = "";
            let stagedProposals: StagedAssistantProposal[] = [];
            let toolsUsed: string[] = [];
            let blockedTools: string[] = [];
            let selectedProvider: string | null = null;
            let selectedModel: string | null = null;
            let estimatedCostUsd = 0;
            let stepsExecuted = 0;
            let thinkingChars = 0;
            let stopReason: string | null = null;

            const selection = getAiSelection(db, auth.accountId);
            if (selection) {
              const model = ai.getModel(selection.provider, selection.model);
              const hasCredential = await ai.hasConfiguredCredential(selection.provider);
              if (model && hasCredential) {
                selectedProvider = selection.provider;
                selectedModel = selection.model;

                const abortController = new AbortController();
                const onClose = () => {
                  if (!reply.raw.writableEnded) {
                    abortController.abort();
                  }
                };
                reply.raw.on("close", onClose);

                try {
                  const agentResult = await runAssistantAgent({
                    db,
                    ai,
                    accountId: auth.accountId,
                    model,
                    sessionId: createAiSessionId(),
                    history,
                    content: effectiveContent,
                    timezone: input.timezone,
                    nowIso: runNowIso,
                    limits,
                    signal: abortController.signal,
                    onActivity: (activity: CaptureActivity) => {
                      writeSse("activity", activity);
                    },
                    onStream: (streamEvent: AssistantStreamEvent) => {
                      writeSse(streamEvent.event, streamEvent.data);
                    }
                  });

                  toolsUsed = agentResult.toolsUsed;
                  blockedTools = agentResult.blockedTools;
                  estimatedCostUsd = agentResult.estimatedCostUsd;
                  stepsExecuted = agentResult.stepsExecuted;
                  thinkingChars = agentResult.thinkingChars;
                  stopReason = agentResult.stopReason ?? null;

                  if (!agentResult.ok) {
                    if (agentResult.reason === "limit_exhausted") {
                      recordAudit(db, request, {
                        action: "assistant.limit_exhausted",
                        resourceType: "assistant_session",
                        resourceId: session.id,
                        statusCode: 429,
                        errorCode: "RATE_LIMITED",
                        details: {
                          provider: selectedProvider,
                          model: selectedModel,
                          tools_used: toolsUsed,
                          blocked_tools: blockedTools,
                          steps_executed: agentResult.stepsExecuted,
                          estimated_cost_usd: estimatedCostUsd,
                          thinking_chars: thinkingChars,
                          reason: agentResult.errorMessage
                        }
                      });
                      throw rateLimited(
                        "Batas eksekusi asisten untuk giliran ini tercapai. Coba lagi atau pecah permintaan menjadi lebih ringkas."
                      );
                    }
                    providerStatus = "unavailable";
                    providerError = {
                      code: agentResult.errorCode,
                      message: agentResult.errorMessage.slice(0, 300)
                    };
                    const fallback = buildDeterministicAssistantFallback({
                      db,
                      accountId: auth.accountId,
                      content: effectiveContent,
                      timezone: input.timezone,
                      nowIso: runNowIso,
                      modeNote: "provider AI tidak tersedia, memakai mode lokal"
                    });
                    assistantContent = fallback.content;
                    stagedProposals = fallback.stagedProposals;
                  } else {
                    providerStatus = agentResult.warning ? "partial" : "used";
                    providerError = agentResult.warning
                      ? {
                          code: agentResult.warning.code,
                          message: agentResult.warning.message.slice(0, 300)
                        }
                      : null;
                    assistantContent = agentResult.content;
                    stagedProposals = agentResult.stagedProposals;
                  }
                } finally {
                  reply.raw.off("close", onClose);
                }
              }
            }

            if (providerStatus === "not_configured") {
              const fallback = buildDeterministicAssistantFallback({
                db,
                accountId: auth.accountId,
                content: effectiveContent,
                timezone: input.timezone,
                nowIso: runNowIso,
                modeNote: "mode lokal tanpa AI cloud"
              });
              assistantContent = fallback.content;
              stagedProposals = fallback.stagedProposals;
            }

            // Step 4: Persist messages + hashed pending proposals atomically.
            const persisted = withTransaction(db, () => {
              const userCreatedAt = nowIso();
              const assistantCreatedAt = new Date(Date.parse(userCreatedAt) + 1).toISOString();

              const userMsg = insertAssistantMessage(db, {
                id: createId("ams"),
                sessionId: session.id,
                accountId: auth.accountId,
                role: "user",
                content: effectiveContent,
                providerStatus: "not_used",
                toolsUsed: [],
                createdAt: userCreatedAt
              });

              const assistantMsg = insertAssistantMessage(db, {
                id: createId("ams"),
                sessionId: session.id,
                accountId: auth.accountId,
                role: "assistant",
                content: assistantContent,
                providerStatus,
                toolsUsed,
                createdAt: assistantCreatedAt
              });

              const proposalRows = stagedProposals.map((staged) =>
                insertAssistantProposal(db, {
                  id: createId("apr"),
                  sessionId: session.id,
                  messageId: assistantMsg.id,
                  accountId: auth.accountId,
                  actionType: staged.action_type,
                  title: staged.title,
                  summary: staged.summary,
                  payloadJson: JSON.stringify(staged.payload),
                  diff: staged.diff,
                  proposalHash: computeProposalHash(staged),
                  expectedContextVersion: staged.expected_context_version,
                  status: "pending",
                  createdAt: assistantCreatedAt
                })
              );

              if (DEFAULT_SESSION_TITLES.has(session.title)) {
                updateAssistantSessionTitle(
                  db,
                  auth.accountId,
                  session.id,
                  deriveSessionTitle(effectiveContent),
                  assistantCreatedAt
                );
              } else {
                touchAssistantSession(db, auth.accountId, session.id, assistantCreatedAt);
              }

              recordAudit(db, request, {
                action: input.retry_of_message_id ? "assistant.message.retry" : "assistant.message",
                resourceType: "assistant_session",
                resourceId: session.id,
                statusCode: 200,
                details: {
                  provider_status: providerStatus,
                  provider_error: providerError,
                  provider: selectedProvider,
                  model: selectedModel,
                  tools_used: toolsUsed,
                  blocked_tools: blockedTools,
                  proposals_created: proposalRows.length,
                  steps_executed: stepsExecuted,
                  stop_reason: stopReason,
                  estimated_cost_usd: estimatedCostUsd,
                  thinking_chars: thinkingChars,
                  ...(input.retry_of_message_id
                    ? { retry_of_message_id: input.retry_of_message_id }
                    : {})
                }
              });

              const summary = getAssistantSessionSummary(db, auth.accountId, session.id);
              if (!summary) throw notFound("Sesi asisten tidak ditemukan.");

              return { summary, userMsg, assistantMsg, proposalRows };
            });

            const body = sendAssistantMessageResponseSchema.parse({
              session: persisted.summary,
              user_message: toAssistantMessage(persisted.userMsg),
              assistant_message: toAssistantMessage(persisted.assistantMsg),
              proposals: persisted.proposalRows.map(toAssistantProposal),
              provider_status: providerStatus,
              provider_error: providerError,
              tools_used: toolsUsed
            });

            return { statusCode: 200, body };
          }
        );
      } catch (error) {
        if (!stream) throw error;
        const appError = error instanceof AppError ? error : null;
        writeSse("error", {
          code: appError?.code ?? "INTERNAL_ERROR",
          message: appError?.message ?? "Permintaan gagal diproses. Coba lagi.",
          retryable: appError?.retryable ?? true,
          requestId: request.requestId
        });
        reply.raw.end();
        return reply;
      }

      if (stream) {
        writeSse("final", outcome.body);
        reply.raw.end();
        return reply;
      }

      return sendOutcome(reply, outcome);
    }
  );

  app.post(
    "/v1/assistant/proposals/:proposalId/approve",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { proposalId: string };
      const input = approveAssistantProposalRequestSchema.parse(request.body);

      const outcome = executeIdempotent(
        db,
        request,
        {
          method: "POST",
          path: `/v1/assistant/proposals/${params.proposalId}/approve`,
          payload: input,
          required: true
        },
        () => {
          const proposalRow = getAssistantProposal(db, auth.accountId, params.proposalId);
          if (!proposalRow) throw notFound("Usulan asisten tidak ditemukan.");

          if (proposalRow.status !== "pending") {
            throw constraintViolation(
              "Usulan ini sudah diputuskan dan tidak dapat diterapkan ulang.",
              { status: proposalRow.status }
            );
          }

          if (proposalRow.proposal_hash !== input.proposal_hash) {
            throw approvalRequired(
              "Hash usulan tidak cocok. Muat ulang kartu usulan sebelum menyetujui.",
              { proposal_id: proposalRow.id }
            );
          }

          const payload = JSON.parse(proposalRow.payload_json) as Record<string, unknown>;
          const now = clock().toISOString().replace(/\.\d{3}Z$/, "Z");
          let appliedResourceId = "";
          let planningRelevant = true;

          if (proposalRow.action_type === "create_task_draft") {
            planningRelevant = false;
          } else if (proposalRow.action_type === "update_task") {
            const taskId = String(payload.task_id ?? "");
            const existingTask = getTask(db, auth.accountId, taskId);
            if (!existingTask) throw notFound("Task tidak ditemukan.");
            const { task_id: _taskId, ...rest } = payload;
            const parsedUpdate = updateTaskSchema.parse(rest);
            planningRelevant = taskPlanningFieldsChanged(existingTask, parsedUpdate);
          }

          const currentContextVersion = getPlanningContextVersion(db, auth.accountId);
          if (planningRelevant && currentContextVersion !== proposalRow.expected_context_version) {
            throw contextVersionConflict(
              "Konteks perencanaan telah berubah sejak usulan dibuat. Minta asisten menyiapkan usulan terbaru.",
              {
                expected_context_version: proposalRow.expected_context_version,
                current_context_version: currentContextVersion
              }
            );
          }

          switch (proposalRow.action_type) {
            case "update_availability": {
              const parsed = saveAvailabilitySchema.parse(payload);
              if (!isValidIanaZone(parsed.timezone)) {
                throw validationFailed("Timezone IANA tidak valid.", { field: "timezone" });
              }
              const existing = getAvailability(db, auth.accountId);
              const saved = existing
                ? updateAvailabilityRow(db, {
                    id: existing.id,
                    account_id: existing.account_id,
                    timezone: parsed.timezone,
                    sleep_start: parsed.sleep_start,
                    sleep_end: parsed.sleep_end,
                    quiet_hours_start: parsed.quiet_hours_start,
                    quiet_hours_end: parsed.quiet_hours_end,
                    weekly_windows: parsed.weekly_windows,
                    version: existing.version + 1,
                    created_at: existing.created_at,
                    updated_at: now
                  })
                : insertAvailability(db, {
                    id: createId("avl"),
                    account_id: auth.accountId,
                    timezone: parsed.timezone,
                    sleep_start: parsed.sleep_start,
                    sleep_end: parsed.sleep_end,
                    quiet_hours_start: parsed.quiet_hours_start,
                    quiet_hours_end: parsed.quiet_hours_end,
                    weekly_windows: parsed.weekly_windows,
                    version: 1,
                    created_at: now,
                    updated_at: now
                  });
              bumpPlanningContextVersion(db, auth.accountId, now);
              appliedResourceId = saved.id;
              break;
            }
            case "create_commitment": {
              const parsed = createCommitmentSchema.parse(payload);
              const row = insertCommitment(db, {
                id: createId("cmt"),
                accountId: auth.accountId,
                title: parsed.title,
                startAt: parsed.start_at,
                endAt: parsed.end_at,
                source: parsed.source ?? "manual",
                createdAt: now
              });
              bumpPlanningContextVersion(db, auth.accountId, now);
              appliedResourceId = row.id;
              break;
            }
            case "update_commitment": {
              const commitmentId = String(payload.commitment_id ?? "");
              const row = getCommitment(db, auth.accountId, commitmentId);
              if (!row) throw notFound("Commitment tidak ditemukan.");
              if (row.status === "cancelled") {
                throw constraintViolation("Commitment yang sudah dibatalkan tidak bisa diubah.", {
                  status: row.status
                });
              }
              const startAt =
                typeof payload.start_at === "string" ? payload.start_at : row.start_at;
              const endAt = typeof payload.end_at === "string" ? payload.end_at : row.end_at;
              if (!isEndAfterStart(startAt, endAt)) {
                throw validationFailed("end_at harus setelah start_at.", { field: "end_at" });
              }
              const updated = updateCommitmentRow(db, {
                id: row.id,
                accountId: row.account_id,
                title: typeof payload.title === "string" ? payload.title : row.title,
                startAt,
                endAt,
                status: "active",
                version: row.version + 1,
                updatedAt: now
              });
              bumpPlanningContextVersion(db, auth.accountId, now);
              appliedResourceId = updated.id;
              break;
            }
            case "cancel_commitment": {
              const commitmentId = String(payload.commitment_id ?? "");
              const row = getCommitment(db, auth.accountId, commitmentId);
              if (!row) throw notFound("Commitment tidak ditemukan.");
              if (row.status === "cancelled") {
                throw constraintViolation("Commitment sudah dibatalkan.", { status: row.status });
              }
              const updated = updateCommitmentRow(db, {
                id: row.id,
                accountId: row.account_id,
                title: row.title,
                startAt: row.start_at,
                endAt: row.end_at,
                status: "cancelled",
                version: row.version + 1,
                updatedAt: now
              });
              bumpPlanningContextVersion(db, auth.accountId, now);
              appliedResourceId = updated.id;
              break;
            }
            case "create_task_draft": {
              const parsed = createTaskDraftSchema.parse(payload);
              const defaultAreaId = getOrCreateDefaultAreaId(db, auth.accountId);
              const readiness = deriveDraftReadiness({
                estimate_minutes: parsed.estimate_minutes ?? null
              });
              const row = insertTaskDraft(db, {
                id: createId("tdr"),
                account_id: auth.accountId,
                title: parsed.title,
                area_id: defaultAreaId,
                tags: parsed.tags ?? [],
                deadline: parsed.deadline ?? null,
                estimate_minutes: parsed.estimate_minutes ?? null,
                progress: parsed.progress ?? 0,
                priority: (parsed.priority ?? "medium") as Priority,
                energy_requirement: (parsed.energy_requirement ?? "medium") as Energy,
                commitment_id: parsed.commitment_id ?? null,
                notes: parsed.notes ?? "",
                missing_fields: readiness.missing_fields,
                assumed_fields: readiness.assumed_fields,
                source: parsed.source ?? "capture",
                status: readiness.status,
                staged_task_id: null,
                version: 1,
                created_at: now,
                updated_at: now
              });
              appliedResourceId = row.id;
              break;
            }
            case "update_task": {
              const taskId = String(payload.task_id ?? "");
              const row = getTask(db, auth.accountId, taskId);
              if (!row) throw notFound("Task tidak ditemukan.");
              if (row.status === "archived" || row.status === "completed") {
                throw constraintViolation(
                  "Kegiatan ini sudah tidak bisa diubah pada statusnya sekarang.",
                  { status: row.status }
                );
              }
              const { task_id: _taskId, ...rest } = payload;
              const parsed = updateTaskSchema.parse(rest);
              const defaultAreaId = row.area_id || getOrCreateDefaultAreaId(db, auth.accountId);
              const updated = updateTask(db, {
                id: row.id,
                account_id: row.account_id,
                origin_draft_id: row.origin_draft_id,
                area_id: defaultAreaId,
                tags: parsed.tags === undefined ? parseStringArray(row.tags) : parsed.tags,
                commitment_id: row.commitment_id,
                title: parsed.title ?? row.title,
                deadline: parsed.deadline === undefined ? row.deadline : parsed.deadline,
                estimate_minutes:
                  parsed.estimate_minutes === undefined
                    ? row.estimate_minutes
                    : parsed.estimate_minutes,
                progress: row.progress,
                priority: (parsed.priority ?? row.priority) as Priority,
                energy_requirement: row.energy_requirement as Energy,
                notes: parsed.notes ?? row.notes,
                source: row.source as "manual" | "capture" | "import",
                status: row.status as TaskStatus,
                version: row.version + 1,
                created_at: row.created_at,
                updated_at: now
              });
              if (planningRelevant) {
                bumpPlanningContextVersion(db, auth.accountId, now);
              }
              appliedResourceId = updated.id;
              break;
            }
            case "archive_task": {
              const taskId = String(payload.task_id ?? "");
              const row = getTask(db, auth.accountId, taskId);
              if (!row) throw notFound("Task tidak ditemukan.");
              if (row.status === "archived") {
                throw constraintViolation("Task sudah diarsipkan.", { status: row.status });
              }
              const updated = updateTask(db, {
                id: row.id,
                account_id: row.account_id,
                origin_draft_id: row.origin_draft_id,
                area_id: row.area_id,
                tags: parseStringArray(row.tags),
                commitment_id: row.commitment_id,
                title: row.title,
                deadline: row.deadline,
                estimate_minutes: row.estimate_minutes,
                progress: row.progress,
                priority: row.priority as Priority,
                energy_requirement: row.energy_requirement as Energy,
                notes: row.notes,
                source: row.source as "manual" | "capture" | "import",
                status: "archived",
                version: row.version + 1,
                created_at: row.created_at,
                updated_at: now
              });
              cancelActiveRemindersForTask(db, auth.accountId, row.id, now);
              bumpPlanningContextVersion(db, auth.accountId, now);
              appliedResourceId = updated.id;
              break;
            }
            case "reschedule_plan": {
              const parsed = reschedulePayloadSchema.parse(payload);
              const targetTasks: PlannerTaskInput[] = [];
              for (const taskId of Array.from(new Set(parsed.task_ids))) {
                const taskRow = getTask(db, auth.accountId, taskId);
                if (!taskRow) {
                  throw notFound(`Kegiatan '${taskId}' tidak ditemukan.`);
                }
                if (taskRow.status === "archived" || taskRow.status === "completed") {
                  throw constraintViolation(
                    "Kegiatan ini sudah tidak bisa dijadwalkan ulang pada statusnya sekarang.",
                    { task_id: taskRow.id, status: taskRow.status }
                  );
                }
                targetTasks.push({
                  id: taskRow.id,
                  title: taskRow.title,
                  deadline: taskRow.deadline,
                  estimate_minutes: taskRow.estimate_minutes,
                  progress: taskRow.progress,
                  priority: taskRow.priority as Priority,
                  energy_requirement: taskRow.energy_requirement as Energy
                });
              }

              const policy = parsed.policy ?? DEFAULT_PLANNER_POLICY;
              const availabilityRow = getAvailability(db, auth.accountId);
              const availability = availabilityRow ? toAvailability(availabilityRow) : null;
              const commitmentRange = commitmentRangeWithOverrides(
                parsed.window,
                parsed.session_overrides
              );
              const commitments = listActiveCommitmentsInRange(
                db,
                auth.accountId,
                commitmentRange.start_at,
                commitmentRange.end_at
              );
              const prevRevRow = getActivePlanRevision(db, auth.accountId);
              const prevRev = prevRevRow ? toPlanRevision(prevRevRow) : null;
              const prevSessions = prevRev?.sessions ?? [];
              const targetTaskIdSet = new Set(targetTasks.map((t) => t.id));
              const preservedTaskIds = (prevRev?.task_ids ?? []).filter((taskId) => {
                if (targetTaskIdSet.has(taskId)) return false;
                const task = getTask(db, auth.accountId, taskId);
                return task !== null && task.status !== "archived" && task.status !== "completed";
              });
              const preservedTaskIdSet = new Set(preservedTaskIds);
              const preservedSteps = (prevRev?.preparation_steps ?? []).filter((step) =>
                preservedTaskIdSet.has(step.task_id)
              );
              const preservedSessions = prevSessions.filter((session) =>
                preservedTaskIdSet.has(session.task_id)
              );
              const targetSteps = parsed.preparation_steps as PlanDraftInputStep[];
              const currentEnergy: Energy = parsed.current_energy ?? "medium";

              const recomputed = computeDeterministicPlan({
                tasks: targetTasks,
                preparation_steps: targetSteps,
                window: parsed.window,
                current_energy: currentEnergy,
                distribution: (parsed.distribution ?? "auto") as PlanDistributionMode,
                pinned_sessions: parsed.session_overrides,
                commitments,
                availability,
                expected_context_version: currentContextVersion,
                policy,
                now,
                draft_ttl_minutes: PLAN_DRAFT_TTL_MINUTES,
                previous_sessions: prevSessions,
                preserved_sessions: preservedSessions
              });

              const blocking = recomputed.conflicts.filter((c) => c.severity === "blocking");
              if (blocking.length > 0 || recomputed.sessions.length === 0) {
                throw constraintViolation(
                  "Usulan jadwal ulang kini memiliki konflik baru. Minta asisten menyusun ulang usulan.",
                  { conflicts: blocking.map((c) => c.code) }
                );
              }

              const finalTaskIds = [...targetTasks.map((t) => t.id), ...preservedTaskIds];
              const finalSteps = [...targetSteps, ...preservedSteps];
              const finalSessions = [...recomputed.sessions, ...preservedSessions].sort(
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
                { ...recomputed.window }
              );

              const draftId = createId("pln");
              const approvalId = createId("apr");
              const revisionId = createId("rev");
              const baseReasons = parsed.reason
                ? [`Replan asisten: ${parsed.reason}`, ...recomputed.reasons]
                : recomputed.reasons;
              const finalReasons =
                preservedSessions.length > 0
                  ? [
                      ...baseReasons,
                      "Jadwal task lain dari revisi aktif dipertahankan agar rencana lama tidak hilang."
                    ]
                  : baseReasons;
              const finalDiff = {
                before: recomputed.diff.before,
                after: [
                  ...recomputed.diff.after,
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

              insertPlanDraft(db, {
                id: draftId,
                account_id: auth.accountId,
                status: "applied",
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
                assumptions_json: JSON.stringify(recomputed.assumptions),
                conflicts_json: JSON.stringify(recomputed.conflicts),
                alternatives_json: JSON.stringify(recomputed.alternatives),
                diff_json: JSON.stringify(finalDiff),
                expires_at: recomputed.expires_at,
                created_at: now,
                updated_at: now
              });

              insertApproval(db, {
                id: approvalId,
                account_id: auth.accountId,
                draft_id: draftId,
                plan_hash: finalPlanHash,
                expected_context_version: currentContextVersion,
                scope: "assistant_reschedule",
                status: "consumed",
                token_hash: sha256Hex(proposalRow.proposal_hash),
                expires_at: recomputed.expires_at,
                decided_at: now,
                consumed_at: now,
                created_at: now
              });

              supersedeActivePlanRevision(db, auth.accountId, now);
              const revisionNumber = nextPlanRevisionNumber(db, auth.accountId);
              insertPlanRevision(db, {
                id: revisionId,
                account_id: auth.accountId,
                revision_number: revisionNumber,
                source_draft_id: draftId,
                approval_id: approvalId,
                plan_hash: finalPlanHash,
                context_version: currentContextVersion,
                status: "active",
                window_start_at: finalWindow.start_at,
                window_end_at: finalWindow.end_at,
                window_timezone: finalWindow.timezone,
                task_ids_json: JSON.stringify(finalTaskIds),
                preparation_steps_json: JSON.stringify(finalSteps),
                sessions_json: JSON.stringify(finalSessions),
                reasons_json: JSON.stringify(finalReasons),
                assumptions_json: JSON.stringify(recomputed.assumptions),
                created_at: now,
                superseded_at: null
              });

              const scheduledTaskIds = Array.from(
                new Set(finalSessions.map((s) => s.task_id))
              );
              markTasksScheduled(db, auth.accountId, scheduledTaskIds, now);

              const scheduledStepIds = Array.from(
                new Set(
                  finalSessions
                    .map((s) => s.preparation_step_id)
                    .filter((id): id is string => id !== null)
                )
              );
              markPreparationStepsScheduled(db, auth.accountId, scheduledStepIds, now);

              cancelActiveRemindersForAccount(db, auth.accountId, now);

              const quietHours = availabilityRow
                ? {
                    timezone: availabilityRow.timezone,
                    quiet_hours_start: availabilityRow.quiet_hours_start,
                    quiet_hours_end: availabilityRow.quiet_hours_end
                  }
                : null;
              const derivedReminders = deriveRemindersFromRevision({
                revision: {
                  id: revisionId,
                  status: "active",
                  sessions: finalSessions,
                  window: finalWindow
                },
                quietHours,
                now,
                leadMinutes: DEFAULT_REMINDER_LEAD_MINUTES
              });
              for (const rem of derivedReminders) {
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
                });
              }

              appliedResourceId = revisionId;
              break;
            }
          }

          const updatedProposal = updateAssistantProposalStatus(db, {
            id: proposalRow.id,
            accountId: auth.accountId,
            status: "approved",
            appliedResourceId,
            decidedAt: now
          });
          touchAssistantSession(db, auth.accountId, proposalRow.session_id, now);

          recordAudit(db, request, {
            action: "assistant.proposal.approve",
            resourceType: "assistant_proposal",
            resourceId: proposalRow.id,
            statusCode: 200,
            details: {
              action_type: proposalRow.action_type,
              applied_resource_id: appliedResourceId
            }
          });

          const nextContextVersion = getPlanningContextVersion(db, auth.accountId);
          return {
            statusCode: 200,
            body: approveAssistantProposalResponseSchema.parse({
              proposal: toAssistantProposal(updatedProposal),
              applied_resource_id: appliedResourceId,
              context_version: nextContextVersion
            })
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );

  app.post(
    "/v1/assistant/proposals/:proposalId/reject",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { proposalId: string };

      const outcome = executeIdempotent(
        db,
        request,
        {
          method: "POST",
          path: `/v1/assistant/proposals/${params.proposalId}/reject`,
          payload: {},
          required: true
        },
        () => {
          const proposalRow = getAssistantProposal(db, auth.accountId, params.proposalId);
          if (!proposalRow) throw notFound("Usulan asisten tidak ditemukan.");
          if (proposalRow.status !== "pending") {
            throw constraintViolation("Usulan ini sudah diputuskan.", {
              status: proposalRow.status
            });
          }

          const now = nowIso();
          const updatedProposal = updateAssistantProposalStatus(db, {
            id: proposalRow.id,
            accountId: auth.accountId,
            status: "rejected",
            appliedResourceId: null,
            decidedAt: now
          });
          touchAssistantSession(db, auth.accountId, proposalRow.session_id, now);

          recordAudit(db, request, {
            action: "assistant.proposal.reject",
            resourceType: "assistant_proposal",
            resourceId: proposalRow.id,
            statusCode: 200,
            details: { action_type: proposalRow.action_type }
          });

          return {
            statusCode: 200,
            body: rejectAssistantProposalResponseSchema.parse({
              proposal: toAssistantProposal(updatedProposal)
            })
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );

  app.post(
    "/v1/assistant/proposals/:proposalId/revise",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { proposalId: string };
      const input = reviseAssistantProposalRequestSchema.parse(request.body);

      const outcome = executeIdempotent(
        db,
        request,
        {
          method: "POST",
          path: `/v1/assistant/proposals/${params.proposalId}/revise`,
          payload: input,
          required: true
        },
        () => {
          const proposalRow = getAssistantProposal(db, auth.accountId, params.proposalId);
          if (!proposalRow) throw notFound("Usulan asisten tidak ditemukan.");

          if (proposalRow.status !== "pending") {
            throw constraintViolation(
              "Hanya usulan berstatus menunggu persetujuan yang dapat direvisi.",
              { status: proposalRow.status }
            );
          }

          if (proposalRow.action_type !== "reschedule_plan") {
            throw constraintViolation(
              "Hanya usulan perubahan jadwal yang dapat direvisi langsung.",
              { action_type: proposalRow.action_type }
            );
          }

          if (proposalRow.proposal_hash !== input.proposal_hash) {
            throw constraintViolation(
              "Hash usulan tidak cocok. Muat ulang kartu usulan sebelum merevisi.",
              { proposal_id: proposalRow.id }
            );
          }

          const rawPayload = JSON.parse(proposalRow.payload_json) as Record<string, unknown>;
          const parsedPayload = reschedulePayloadSchema.parse(rawPayload);

          const targetTasks: PlannerTaskInput[] = [];
          for (const taskId of Array.from(new Set(parsedPayload.task_ids))) {
            const taskRow = getTask(db, auth.accountId, taskId);
            if (!taskRow) {
              throw notFound(`Kegiatan '${taskId}' tidak ditemukan.`);
            }
            if (taskRow.status === "archived" || taskRow.status === "completed") {
              throw constraintViolation(
                "Kegiatan ini sudah tidak bisa dijadwalkan ulang pada statusnya sekarang.",
                { task_id: taskRow.id, status: taskRow.status }
              );
            }
            targetTasks.push({
              id: taskRow.id,
              title: taskRow.title,
              deadline: taskRow.deadline,
              estimate_minutes: taskRow.estimate_minutes,
              progress: taskRow.progress,
              priority: taskRow.priority as Priority,
              energy_requirement: taskRow.energy_requirement as Energy
            });
          }

          const preparationSteps = parsedPayload.preparation_steps as PlanDraftInputStep[];
          validateAssistantSessionOverrides(
            input.session_overrides,
            targetTasks,
            preparationSteps
          );

          const now = clock().toISOString().replace(/\.\d{3}Z$/, "Z");
          const computed = computeRescheduleProposal({
            db,
            accountId: auth.accountId,
            timezone: parsedPayload.window.timezone,
            nowIso: now,
            tasks: targetTasks,
            preparationSteps,
            windowStartAt: parsedPayload.window.start_at,
            windowEndAt: parsedPayload.window.end_at,
            distribution: (parsedPayload.distribution ?? "auto") as PlanDistributionMode,
            policy: parsedPayload.policy ?? DEFAULT_PLANNER_POLICY,
            pinnedSessions: input.session_overrides,
            reason: parsedPayload.reason
          });

          if (!computed.ok) {
            throw validationFailed(computed.error, {
              field: "session_overrides",
              conflicts: computed.conflicts ?? [],
              alternatives: computed.alternatives ?? []
            });
          }

          updateAssistantProposalStatus(db, {
            id: proposalRow.id,
            accountId: auth.accountId,
            status: "expired",
            appliedResourceId: null,
            decidedAt: now
          });

          const newProposalRow = insertAssistantProposal(db, {
            id: createId("apr"),
            sessionId: proposalRow.session_id,
            messageId: proposalRow.message_id,
            accountId: auth.accountId,
            actionType: computed.proposal.action_type,
            title: computed.proposal.title,
            summary: computed.proposal.summary,
            payloadJson: JSON.stringify(computed.proposal.payload),
            diff: computed.proposal.diff,
            proposalHash: computeProposalHash(computed.proposal),
            expectedContextVersion: computed.proposal.expected_context_version,
            status: "pending",
            createdAt: now
          });

          touchAssistantSession(db, auth.accountId, proposalRow.session_id, now);

          recordAudit(db, request, {
            action: "assistant.proposal.revise",
            resourceType: "assistant_proposal",
            resourceId: newProposalRow.id,
            statusCode: 200,
            details: {
              replaced_proposal_id: proposalRow.id,
              session_overrides_count: input.session_overrides.length
            }
          });

          return {
            statusCode: 200,
            body: reviseAssistantProposalResponseSchema.parse({
              proposal: toAssistantProposal(newProposalRow)
            })
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );
}
