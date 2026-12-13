import type { Database } from "bun:sqlite";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from "fastify";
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
  constraintViolation,
  contextVersionConflict,
  createAssistantSessionRequestSchema,
  createId,
  energySchema,
  invalidTimeWindow,
  isValidIanaZone,
  notFound,
  planDistributionModeSchema,
  planDraftInputStepSchema,
  plannerPolicySchema,
  planningWindowSchema,
  rejectAssistantProposalResponseSchema,
  reviseAssistantProposalRequestSchema,
  reviseAssistantProposalResponseSchema,
  sendAssistantMessageRequestSchema,
  sendAssistantMessageResponseSchema,
  sessionOverrideSchema,
  undoAssistantProposalResponseSchema,
  validationFailed,
  z,
  type Energy,
  type PlanDistributionMode,
  type PlanDraftInputStep,
  type PlannerTaskInput,
  type Priority,
  type SessionOverride
} from "@malamin/core";
import {
  buildDeterministicAssistantFallback,
  computeRescheduleProposal,
  type StagedAssistantProposal
} from "../ai/assistant-agent";
import {
  resumeUnifiedTurn,
  runUnifiedTurn,
  type UnifiedTurnResult,
  type UnifiedQuestion,
} from "../ai/unified-harness";
import type { AiRuntime } from "../ai/catalog";
import { AI_RATE_LIMITS, DEFAULT_PLANNER_POLICY, type AgentLimits } from "../config";
import { nowIso } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { executeIdempotent, executeIdempotentAsync, type IdempotentOutcome } from "../http/idempotency";
import { sendOutcome } from "../http/respond";
import { createSseEmitter, writeSseRaw, type SseEventName } from "../http/sse";
import { sha256Hex } from "../http/security";
import type { RateLimit } from "../http/security-controls";
import { getAiSelection } from "../repositories/ai";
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
  toAssistantMessage,
  toAssistantProposal,
  touchAssistantSession,
  updateAssistantProposalPayloadAndStatus,
  updateAssistantProposalStatus,
  updateAssistantSessionTitle,
  parseAssistantSessionMessages,
  parseAssistantSessionPendingQuestions,
  type AssistantProposalRow,
  updateAssistantSessionHarnessState,
} from "../repositories/assistant";
import { getTask } from "../repositories/drafts";
import { getPlanningContextVersion } from "../repositories/planning";
import {
  applyProposalActionInTx,
  parseUndoSnapshot,
  undoProposalActionInTx
} from "./assistant-apply";
import { applyUnifiedProposalIds } from "../services/unified-apply";
import { buildUnifiedTurnContext, unifiedAppliedChangeProposal } from "./agent-capture";

const DEFAULT_SESSION_TITLES = new Set(["Sesi Baru", "Konsultasi Baru"]);

function deriveSessionTitle(content: string): string {
  const collapsed = content.replace(/\s+/g, " ").trim();
  if (collapsed.length <= 60) return collapsed;
  return `${collapsed.slice(0, 57).trimEnd()}...`;
}

function historyForRetry(
  messages: readonly AgentMessage[],
  retry: boolean
): AgentMessage[] {
  if (!retry) return [...messages];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "user") return messages.slice(0, index);
  }
  return [...messages];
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

function stagedBatchHasScheduleConflict(proposals: readonly StagedAssistantProposal[]): boolean {
  const ranges = proposals.flatMap((proposal) => {
    if (proposal.action_type === "reschedule_plan") {
      const scheduleDiff = proposal.payload.schedule_diff;
      if (!scheduleDiff || typeof scheduleDiff !== "object" || !("changes" in scheduleDiff)) {
        return [];
      }
      const changes = scheduleDiff.changes;
      if (!Array.isArray(changes)) return [];
      return changes.flatMap((change) => {
        if (!change || typeof change !== "object" || !("after" in change)) return [];
        const after = change.after;
        if (!after || typeof after !== "object") return [];
        if (!("start_at" in after) || !("end_at" in after)) return [];
        return typeof after.start_at === "string" && typeof after.end_at === "string"
          ? [{ start: after.start_at, end: after.end_at }]
          : [];
      });
    }
    if (
      proposal.action_type !== "schedule_direct_block" &&
      proposal.action_type !== "create_commitment"
    ) {
      return [];
    }
    const start = proposal.payload.start_at;
    const end = proposal.payload.end_at;
    return typeof start === "string" && typeof end === "string" ? [{ start, end }] : [];
  });
  for (let left = 0; left < ranges.length; left += 1) {
    for (let right = left + 1; right < ranges.length; right += 1) {
      if (
        Date.parse(ranges[left]!.start) < Date.parse(ranges[right]!.end) &&
        Date.parse(ranges[right]!.start) < Date.parse(ranges[left]!.end)
      ) {
        return true;
      }
    }
  }
  return false;
}

const reschedulePayloadSchema = z.object({
  task_ids: z.array(z.string().min(1)).min(1),
  preparation_steps: z.array(planDraftInputStepSchema).default([]),
  window: planningWindowSchema,
  current_energy: energySchema.default("medium"),
  distribution: planDistributionModeSchema.optional(),
  policy: plannerPolicySchema.optional(),
  session_overrides: z.array(sessionOverrideSchema).optional(),
  session_ids: z.array(z.string().min(1)).optional(),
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

  const stageUnifiedAssistantTurn = (input: {
    request: FastifyRequest;
    accountId: string;
    sessionId: string;
    messageId: string;
    result: UnifiedTurnResult;
    contextVersion: number;
    now: string;
  }): { proposals: AssistantProposalRow[]; receipt: unknown } => {
    const proposalIds = input.result.proposals.map(
      (proposal) =>
        insertAssistantProposal(db, {
          id: createId("apr"),
          sessionId: input.sessionId,
          messageId: input.messageId,
          accountId: input.accountId,
          actionType: proposal.action_type,
          title: proposal.title,
          summary: proposal.summary,
          payloadJson: JSON.stringify(proposal.payload),
          diff: proposal.diff,
          proposalHash: proposal.proposal_hash,
          expectedContextVersion: input.contextVersion,
          status: "pending",
          createdAt: input.now
        }).id
    );
    const appliedProposalIds = input.result.applied_changes.map((change) => {
      const staged = unifiedAppliedChangeProposal(change);
      return insertAssistantProposal(db, {
        id: createId("apr"),
        sessionId: input.sessionId,
        messageId: input.messageId,
        accountId: input.accountId,
        actionType: staged.actionType,
        title: staged.title,
        summary: staged.summary,
        payloadJson: JSON.stringify(staged.payload),
        diff: [],
        proposalHash: `sha256:${createId("unh")}`,
        expectedContextVersion: input.contextVersion,
        status: "pending",
        createdAt: input.now
      }).id;
    });
    const receipt =
      appliedProposalIds.length > 0
        ? applyUnifiedProposalIds(db, {
            accountId: input.accountId,
            proposalIds: appliedProposalIds,
            request: input.request,
            now: input.now
          }).receipt
        : null;
    updateAssistantSessionHarnessState(db, {
      accountId: input.accountId,
      sessionId: input.sessionId,
      ...(input.result.status !== "failed" ? { messages: input.result.messages } : {}),
      pendingToolCallId:
        input.result.status === "awaiting_user" ? input.result.pending_tool_call_id : null,
      pendingToolName: input.result.status === "awaiting_user" ? "ask_user" : null,
      pendingQuestions:
        input.result.status === "awaiting_user" ? input.result.questions : null,
      updatedAt: input.now
    });
    return {
      proposals: [...proposalIds, ...appliedProposalIds].flatMap((id) => {
        const row = getAssistantProposal(db, input.accountId, id);
        return row ? [row] : [];
      }),
      receipt
    };
  };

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
      const writeSse = (event: SseEventName, data: unknown) => {
        if (!stream) return;
        writeSseRaw(reply.raw, event, data);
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

      let outcome: IdempotentOutcome;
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
            let retryMessageIds: string[] = [];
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
              retryMessageIds = [prevUserMsg.id, targetMsg.id];
            }

            // One brain: whenever a provider is configured, every Chat session
            // (fresh, escalated, or resumed) runs through the unified harness.
            const selection = getAiSelection(db, auth.accountId);
            const model = selection ? ai.getModel(selection.provider, selection.model) : null;
            if (selection && model && (await ai.hasConfiguredCredential(selection.provider))) {
              const context = buildUnifiedTurnContext(db, auth.accountId, runNowIso);
              const emit = stream ? createSseEmitter(reply.raw) : undefined;
              const abortController = new AbortController();
              const onClose = () => {
                if (!reply.raw.writableEnded) abortController.abort();
              };
              reply.raw.on("close", onClose);
              const sessionMessages = parseAssistantSessionMessages(session) as AgentMessage[];
              const turn = await (session.pending_tool_call_id
                ? resumeUnifiedTurn({
                    ai,
                    model,
                    mode: "chat",
                    answer: effectiveContent,
                    timezone: input.timezone,
                    nowIso: runNowIso,
                    workspace: context.workspace,
                    limits,
                    sessionId: session.id,
                    contextVersion: context.contextVersion,
                    snapshot: {
                      messages: sessionMessages,
                      pending_tool_call_id: session.pending_tool_call_id,
                      pending_tool_name: session.pending_tool_name ?? "ask_user",
                      pending_questions: parseAssistantSessionPendingQuestions(
                        session
                      ) as UnifiedQuestion[]
                    },
                    signal: abortController.signal,
                    ...(context.profile ? { profile: context.profile } : {}),
                    ...(emit ? { emit } : {})
                  })
                : runUnifiedTurn({
                    ai,
                    model,
                    mode: "chat",
                    content: effectiveContent,
                    timezone: input.timezone,
                    nowIso: runNowIso,
                    workspace: context.workspace,
                    limits,
                    sessionId: session.id,
                    contextVersion: context.contextVersion,
                    history: historyForRetry(
                      sessionMessages,
                      input.retry_of_message_id !== undefined
                    ),
                    signal: abortController.signal,
                    ...(context.profile ? { profile: context.profile } : {}),
                    ...(emit ? { emit } : {})
                  })
              ).finally(() => reply.raw.off("close", onClose));
              if (turn.status === "failed" && turn.reason === "cancelled") {
                throw new AppError(409, "CONSTRAINT_VIOLATION", "Permintaan dibatalkan oleh klien.");
              }
              return {
                commit: () => {
                  if (retryMessageIds.length > 0) {
                    deleteAssistantMessagesByIds(db, auth.accountId, session.id, retryMessageIds);
                  }
                  const userCreatedAt = clock().toISOString();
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
                  const assistantText =
                    turn.status === "completed"
                      ? turn.text
                      : turn.status === "awaiting_user"
                        ? `Aku perlu jawabanmu: ${turn.questions.map((question) => question.prompt).join(" ")}`
                        : turn.errorMessage;
                  const assistantMsg = insertAssistantMessage(db, {
                    id: createId("ams"),
                    sessionId: session.id,
                    accountId: auth.accountId,
                    role: "assistant",
                    content: assistantText,
                    providerStatus: turn.status === "failed" ? "unavailable" : "used",
                    toolsUsed: turn.diagnostics.tools_used,
                    createdAt: assistantCreatedAt
                  });
                  const staged = stageUnifiedAssistantTurn({
                    request,
                    accountId: auth.accountId,
                    sessionId: session.id,
                    messageId: assistantMsg.id,
                    result: turn,
                    contextVersion: context.contextVersion,
                    now: assistantCreatedAt
                  });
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
                    action: input.retry_of_message_id
                      ? "assistant.message.retry"
                      : "assistant.message",
                    resourceType: "assistant_session",
                    resourceId: session.id,
                    statusCode: 200,
                    details: {
                      intent: "unified",
                      provider_status: turn.status === "failed" ? "unavailable" : "used",
                      provider: selection.provider,
                      model: selection.model,
                      tools_used: turn.diagnostics.tools_used,
                      blocked_tools: turn.diagnostics.blocked_tools,
                      proposals_created: staged.proposals.length,
                      steps_executed: turn.diagnostics.steps_executed,
                      estimated_cost_usd: turn.diagnostics.estimated_cost_usd,
                      receipt: staged.receipt
                    }
                  });
                  const summary = getAssistantSessionSummary(db, auth.accountId, session.id);
                  if (!summary) throw notFound("Sesi asisten tidak ditemukan.");
                  const body = sendAssistantMessageResponseSchema.parse({
                    session: summary,
                    user_message: toAssistantMessage(userMsg),
                    assistant_message: toAssistantMessage(assistantMsg),
                    proposals: staged.proposals.map(toAssistantProposal),
                    provider_status: turn.status === "failed" ? "unavailable" : "used",
                    provider_error:
                      turn.status === "failed"
                        ? { code: turn.errorCode, message: turn.errorMessage.slice(0, 300) }
                        : null,
                    tools_used: turn.diagnostics.tools_used
                  });
                  return { statusCode: 200, body };
                }
              };
            }

            // Provider not configured: the deterministic local router handles
            // out-of-scope requests before the pattern-based fallback.
            const classification = classifyIntent(effectiveContent);
            if (classification.intent === "out_of_scope") {
              const refusalText = `${classification.out_of_scope.explanation} ${classification.out_of_scope.nearest_action}`;
              return {
                commit: () => {
                  if (retryMessageIds.length > 0) {
                    deleteAssistantMessagesByIds(db, auth.accountId, session.id, retryMessageIds);
                  }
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
                  const body = sendAssistantMessageResponseSchema.parse({
                    session: summary,
                    user_message: toAssistantMessage(userMsg),
                    assistant_message: toAssistantMessage(assistantMsg),
                    proposals: [],
                    provider_status: "not_used",
                    provider_error: null,
                    tools_used: []
                  });
                  return { statusCode: 200, body };
                }
              };
            }

            const fallback = buildDeterministicAssistantFallback({
              db,
              accountId: auth.accountId,
              content: effectiveContent,
              timezone: input.timezone,
              nowIso: runNowIso,
              modeNote: "mode lokal tanpa AI cloud",
              executionMode: input.execution_mode
            });
            return {
              commit: () => {
                if (retryMessageIds.length > 0) {
                  deleteAssistantMessagesByIds(db, auth.accountId, session.id, retryMessageIds);
                }
                const userCreatedAt = clock().toISOString();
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
                  content: fallback.content,
                  providerStatus: "not_configured",
                  toolsUsed: [],
                  inputTokens: null,
                  contextWindow: null,
                  createdAt: assistantCreatedAt
                });

                const autoApplyBatch =
                  input.execution_mode === "smart_auto" &&
                  fallback.stagedProposals.length > 0 &&
                  fallback.stagedProposals.every(
                    (proposal) => proposal.autoApplyEligible === true
                  ) &&
                  !stagedBatchHasScheduleConflict(fallback.stagedProposals);
                const proposalRows = fallback.stagedProposals.map((staged, index) => {
                  const inserted = insertAssistantProposal(db, {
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
                  });
                  if (!autoApplyBatch) return inserted;

                  const payload = JSON.parse(inserted.payload_json) as Record<string, unknown>;
                  const applied = applyProposalActionInTx({
                    db,
                    accountId: auth.accountId,
                    proposalRow: inserted,
                    payload,
                    now: assistantCreatedAt,
                    expectedContextVersion:
                      index === 0
                        ? staged.expected_context_version
                        : getPlanningContextVersion(db, auth.accountId)
                  });
                  const appliedContextVersion = getPlanningContextVersion(db, auth.accountId);
                  const updated = updateAssistantProposalPayloadAndStatus(db, {
                    id: inserted.id,
                    accountId: auth.accountId,
                    status: "approved",
                    payloadJson: JSON.stringify({
                      ...payload,
                      auto_applied: true,
                      applied_context_version: appliedContextVersion,
                      undo_snapshot: applied.undoSnapshot
                    }),
                    appliedResourceId: applied.appliedResourceId,
                    decidedAt: assistantCreatedAt
                  });
                  recordAudit(db, request, {
                    action: "assistant.proposal.auto_apply",
                    resourceType: "assistant_proposal",
                    resourceId: inserted.id,
                    statusCode: 200,
                    details: {
                      action_type: inserted.action_type,
                      applied_resource_id: applied.appliedResourceId,
                      context_version: appliedContextVersion
                    }
                  });
                  return updated;
                });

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
                  action: input.retry_of_message_id
                    ? "assistant.message.retry"
                    : "assistant.message",
                  resourceType: "assistant_session",
                  resourceId: session.id,
                  statusCode: 200,
                  details: {
                    provider_status: "not_configured",
                    provider_error: null,
                    provider: null,
                    model: null,
                    tools_used: [],
                    blocked_tools: [],
                    proposals_created: proposalRows.length,
                    steps_executed: 0,
                    stop_reason: null,
                    estimated_cost_usd: 0,
                    thinking_chars: 0,
                    ...(input.retry_of_message_id
                      ? { retry_of_message_id: input.retry_of_message_id }
                      : {})
                  }
                });

                const summary = getAssistantSessionSummary(db, auth.accountId, session.id);
                if (!summary) throw notFound("Sesi asisten tidak ditemukan.");
                const body = sendAssistantMessageResponseSchema.parse({
                  session: summary,
                  user_message: toAssistantMessage(userMsg),
                  assistant_message: toAssistantMessage(assistantMsg),
                  proposals: proposalRows.map(toAssistantProposal),
                  provider_status: "not_configured",
                  provider_error: null,
                  tools_used: []
                });
                return { statusCode: 200, body };
              }
            };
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
          const result = applyProposalActionInTx({
            db,
            accountId: auth.accountId,
            proposalRow,
            payload,
            now,
            allowApprovedConflicts: true
          });
          const contextVersion = getPlanningContextVersion(db, auth.accountId);
          const updated = updateAssistantProposalPayloadAndStatus(db, {
            id: proposalRow.id,
            accountId: auth.accountId,
            status: "approved",
            payloadJson: JSON.stringify({
              ...payload,
              auto_applied: false,
              applied_context_version: contextVersion,
              undo_snapshot: result.undoSnapshot
            }),
            appliedResourceId: result.appliedResourceId,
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
              applied_resource_id: result.appliedResourceId,
              context_version: contextVersion
            }
          });
          const applied = { proposal: updated, appliedResourceId: result.appliedResourceId, contextVersion };

          return {
            statusCode: 200,
            body: approveAssistantProposalResponseSchema.parse({
              proposal: toAssistantProposal(applied.proposal),
              applied_resource_id: applied.appliedResourceId,
              context_version: applied.contextVersion
            })
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );

  app.post(
    "/v1/assistant/proposals/:proposalId/undo",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { proposalId: string };
      const outcome = executeIdempotent(
        db,
        request,
        {
          method: "POST",
          path: `/v1/assistant/proposals/${params.proposalId}/undo`,
          payload: {},
          required: true
        },
        () => {
          const proposalRow = getAssistantProposal(db, auth.accountId, params.proposalId);
          if (!proposalRow) throw notFound("Usulan asisten tidak ditemukan.");
          if (proposalRow.status !== "approved") {
            throw constraintViolation("Hanya perubahan yang masih diterapkan yang bisa di-Undo.", {
              status: proposalRow.status
            });
          }
          const payload = JSON.parse(proposalRow.payload_json) as Record<string, unknown>;
          const snapshot = parseUndoSnapshot(payload);
          if (!snapshot) {
            throw constraintViolation("Perubahan ini tidak menyediakan snapshot Undo.");
          }
          const appliedContextVersion = payload.applied_context_version;
          const currentContextVersion = getPlanningContextVersion(db, auth.accountId);
          if (
            typeof appliedContextVersion !== "number" ||
            appliedContextVersion !== currentContextVersion
          ) {
            throw contextVersionConflict(
              "Data sudah berubah setelah perubahan ini diterapkan. Muat ulang jadwal sebelum membatalkan.",
              {
                expected_context_version: appliedContextVersion,
                current_context_version: currentContextVersion
              }
            );
          }

          const now = clock().toISOString().replace(/\.\d{3}Z$/, "Z");
          undoProposalActionInTx({ db, accountId: auth.accountId, snapshot, now });
          const contextVersion = getPlanningContextVersion(db, auth.accountId);
          const proposal = updateAssistantProposalStatus(db, {
            id: proposalRow.id,
            accountId: auth.accountId,
            status: "reverted",
            appliedResourceId: proposalRow.applied_resource_id,
            decidedAt: now
          });
          touchAssistantSession(db, auth.accountId, proposalRow.session_id, now);
          recordAudit(db, request, {
            action: "assistant.proposal.undo",
            resourceType: "assistant_proposal",
            resourceId: proposalRow.id,
            statusCode: 200,
            details: { action_type: proposalRow.action_type, context_version: contextVersion }
          });
          const updated = { proposal, contextVersion };

          return {
            statusCode: 200,
            body: undoAssistantProposalResponseSchema.parse({
              proposal: toAssistantProposal(updated.proposal),
              context_version: updated.contextVersion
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
            movedSessionIds: parsedPayload.session_ids,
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
