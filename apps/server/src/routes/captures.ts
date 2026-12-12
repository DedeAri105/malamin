import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  AppError,
  buildBlockingClarificationQuestions,
  captureResponseSchema,
  captureUndoRequestSchema,
  captureUndoResponseSchema,
  classifyIntent,
  commitmentSchema,
  constraintViolation,
  contextVersionConflict,
  createCaptureRequestSchema,
  createId,
  deriveDraftReadiness,
  extractDeterministicCapture,
  invalidTimeWindow,
  isEndAfterStart,
  isValidIanaZone,
  notFound,
  parseClarificationAnswerForField,
  planExpired,
  resolveTimeWindow,
  tagsSchema,
  taskDraftSchema,
  validationFailed,
  type AiIntent,
  type AssistantStreamEvent,
  type CaptureActivity,
  type CaptureClarificationQuestion,
  type CapturePreparationProposal,
  type Commitment,
  type CaptureProviderStatus,
  type Energy,
  type Priority
} from "@malamin/core";
import { runCaptureAgent, type ProposedCaptureDraft, type ProposedCaptureStep } from "../ai/capture-agent";
import { createAiSessionId, type AiRuntime } from "../ai/catalog";
import { AI_RATE_LIMITS, type AgentLimits } from "../config";
import { nowIso, withTransaction } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { resourceEtag } from "../http/etag";
import { executeIdempotent, executeIdempotentAsync, type IdempotentOutcome, type PreparedAsyncMutation } from "../http/idempotency";
import { sendOutcome } from "../http/respond";
import { sha256Hex } from "../http/security";
import type { RateLimit } from "../http/security-controls";
import {
  getAiSelection,
  getCaptureClarification,
  insertCaptureClarification,
  updateCaptureClarification
} from "../repositories/ai";
import { getOrCreateDefaultAreaId } from "../repositories/areas";
import { getTaskDraft, insertTaskDraft, toTaskDraft } from "../repositories/drafts";
import { bumpPlanningContextVersion, getPlanningContextVersion } from "../repositories/planning";
import {
  getAvailability,
  getCommitment,
  insertCommitment,
  listActiveCommitmentsInRange,
  toAvailability,
  toCommitment,
  updateCommitmentRow
} from "../repositories/routine";

const DAY_MS = 24 * 60 * 60 * 1000;

type PendingCaptureState = {
  title: string;
  tags: string[];
  deadline: string | null;
  start_at: string | null;
  end_at: string | null;
  estimate_minutes: number | null;
  priority: Priority;
  energy_requirement: Energy;
  notes: string;
  assumptions: string[];
  provider_status: CaptureProviderStatus;
  provider_error: { code: string; message: string } | null;
  selected_provider: string | null;
  selected_model: string | null;
  tools_used: string[];
  blocked_tools: string[];
  estimated_cost_usd: number;
  thinking_chars?: number;
  proposed_steps: ProposedCaptureStep[] | null;
};

export function registerCaptureRoutes(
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

  function finalizeDraft(
    request: Parameters<typeof recordAudit>[1],
    accountId: string,
    intent: Exclude<AiIntent, "out_of_scope">,
    state: PendingCaptureState,
    clarificationId: string | null,
    clarificationRound = 1
  ): PreparedAsyncMutation {
    const readiness = deriveDraftReadiness({
      estimate_minutes: state.estimate_minutes
    });

    const assumedFields: string[] = [...readiness.assumed_fields];
    if (state.deadline && state.assumptions.length > 0 && !assumedFields.includes("deadline")) {
      assumedFields.push("deadline");
    }

    let proposal: CapturePreparationProposal | null = null;
    if (state.proposed_steps && state.proposed_steps.length > 0) {
      proposal = {
        source: "ai_proposal",
        status: "proposed",
        steps: state.proposed_steps.map((step, index) => ({
          title: step.title,
          description: step.description,
          estimated_minutes: step.estimated_minutes,
          order: step.order || index + 1,
          energy_requirement: step.energy_requirement ?? "medium",
          source: "ai_proposal",
          needs_confirmation: true
        }))
      };
    }

    const hasStart = state.start_at !== null;
    const hasEnd = state.end_at !== null;
    if (hasStart !== hasEnd) {
      throw validationFailed("Rentang kegiatan harus memiliki start_at dan end_at.", {
        field: hasStart ? "end_at" : "start_at"
      });
    }
    if (state.start_at && state.end_at && !isEndAfterStart(state.start_at, state.end_at)) {
      throw invalidTimeWindow("end_at harus setelah start_at.");
    }

    return {
      commit: () => {
        const createdAt = nowIso();
        const draftId = createId("tdr");
        let appliedCommitment: Commitment | null = null;
        let expectedContextVersion: number | null = null;

          if (clarificationId) {
            const persistedRound = Math.max(1, Math.min(3, clarificationRound));
            updateCaptureClarification(db, {
              id: clarificationId,
              account_id: accountId,
              round: persistedRound,
              state_json: JSON.stringify(state),
              questions_json: "[]",
              status: "resolved",
              updated_at: createdAt
            });
          }

          if (state.start_at && state.end_at) {
            const conflicts = listActiveCommitmentsInRange(
              db,
              accountId,
              state.start_at,
              state.end_at
            );
            if (conflicts.length > 0) {
              const conflict = toCommitment(conflicts[0]!);
              throw constraintViolation(
                `Rentang waktu bertabrakan dengan “${conflict.title}”. Pilih waktu lain sebelum menyimpan.`,
                {
                  commitment_id: conflict.id,
                  start_at: conflict.start_at,
                  end_at: conflict.end_at
                }
              );
            }
            const commitment = insertCommitment(db, {
              id: createId("cmt"),
              accountId,
              title: state.title,
              startAt: state.start_at,
              endAt: state.end_at,
              source: "manual",
              captureOriginId: draftId,
              createdAt
            });
            appliedCommitment = toCommitment(commitment);
            bumpPlanningContextVersion(db, accountId, createdAt);
            expectedContextVersion = getPlanningContextVersion(db, accountId);
          }

          const defaultAreaId = getOrCreateDefaultAreaId(db, accountId);
          const row = insertTaskDraft(db, {
            id: draftId,
            account_id: accountId,
            title: state.title,
            area_id: defaultAreaId,
            tags: state.tags,
            deadline: state.start_at ?? state.deadline,
            estimate_minutes: state.estimate_minutes,
            progress: 0,
            priority: state.priority,
            energy_requirement: state.energy_requirement,
            commitment_id: appliedCommitment?.id ?? null,
            notes: state.notes,
            missing_fields: readiness.missing_fields,
            assumed_fields: assumedFields,
            source: "capture",
            status: readiness.status,
            staged_task_id: null,
            version: 1,
            created_at: createdAt,
            updated_at: createdAt
          });

          recordAudit(db, request, {
            action: "capture.create",
            resourceType: "task_draft",
            resourceId: row.id,
            statusCode: 200,
            details: {
              intent,
              clarification_id: clarificationId,
              provider_status: state.provider_status,
              provider_error: state.provider_error,
              provider: state.selected_provider,
              model: state.selected_model,
              tools_used: state.tools_used,
              blocked_tools: state.blocked_tools,
              has_proposal: proposal !== null,
              commitment_id: appliedCommitment?.id ?? null,
              estimated_cost_usd: state.estimated_cost_usd,
              thinking_chars: state.thinking_chars ?? 0
            }
          });

          const body = captureResponseSchema.parse({
            disposition: "draft_created",
            intent,
            provider_status: state.provider_status,
            provider_error: state.provider_error,
            clarification_id: clarificationId,
            questions: [],
            expires_at: null,
            explanation: null,
            nearest_action: null,
            draft: taskDraftSchema.parse(toTaskDraft(row)),
            proposal,
            applied_commitment: appliedCommitment
              ? commitmentSchema.parse(appliedCommitment)
              : null,
            expected_context_version: expectedContextVersion,
            assumptions: state.assumptions,
            requires_confirmation: state.assumptions.length > 0 || readiness.missing_fields.length > 0,
            clarification_questions: [],
            tools_used: state.tools_used
          });

          return {
            statusCode: 200,
            body,
            headers: { ETag: resourceEtag(row.version) }
          };
        }
    };
  }

  app.post(
    "/v1/captures",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.capture)] },
    async (request, reply) => {
      const auth = authOf(request);
      const input = createCaptureRequestSchema.parse(request.body);

      if (!isValidIanaZone(input.timezone)) {
        throw invalidTimeWindow("Timezone IANA tidak valid.", { timezone: input.timezone });
      }

      const stream = (request.query as { stream?: string } | undefined)?.stream === "true";
      const writeSse = (
        event: "activity" | "thinking" | "text" | "step" | "final" | "error" | "ask_user" | "proposal_preview" | "receipt",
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

      let outcome: IdempotentOutcome;
      try {
        outcome = await executeIdempotentAsync(
        db,
        request,
        {
          method: "POST",
          path: "/v1/captures",
          payload: input,
          required: true
        },
        async () => {
          const runNowDate = input.now ? new Date(input.now) : clock();
          const runNowIso = runNowDate.toISOString().replace(/\.\d{3}Z$/, "Z");

          // --- Follow-up Clarification Round ---
          if (input.clarification_id) {
            const pending = getCaptureClarification(db, auth.accountId, input.clarification_id);
            if (!pending) {
              throw notFound("Sesi klarifikasi tidak ditemukan.");
            }
            if (pending.status === "resolved") {
              throw constraintViolation("Sesi klarifikasi ini sudah selesai digunakan.", {
                clarification_id: pending.id
              });
            }
            if (pending.status === "expired" || pending.expires_at <= runNowIso) {
              updateCaptureClarification(db, {
                id: pending.id,
                account_id: auth.accountId,
                round: pending.round,
                state_json: pending.state_json,
                questions_json: pending.questions_json,
                status: "expired",
                updated_at: runNowIso
              });
              throw planExpired("Sesi klarifikasi sudah kedaluwarsa. Mulai capture baru.", {
                clarification_id: pending.id
              });
            }

            const incomingTextHash = sha256Hex(input.text.trim());
            if (incomingTextHash !== pending.text_hash) {
              throw validationFailed("Teks capture tidak cocok dengan sesi klarifikasi.", {
                field: "text",
                clarification_id: pending.id
              });
            }

            const state = JSON.parse(pending.state_json) as PendingCaptureState;
            state.start_at ??= null;
            state.end_at ??= null;
            const askedQuestions = JSON.parse(
              pending.questions_json
            ) as CaptureClarificationQuestion[];
            const answers = input.answers ?? {};

            // Strictly merge ONLY answers matching asked question IDs; never fabricate unasked fields.
            const remainingQuestions: CaptureClarificationQuestion[] = [];
            for (const q of askedQuestions) {
              const rawAnswer = answers[q.id];
              if (!rawAnswer) {
                remainingQuestions.push(q);
                continue;
              }
              const parsed = parseClarificationAnswerForField({
                field: q.field,
                answer: rawAnswer,
                timezone: input.timezone,
                nowIso: runNowIso,
                existingDeadline: state.deadline
              });
              if (!parsed.resolved) {
                remainingQuestions.push(q);
                continue;
              }
              if (q.field === "deadline" && parsed.deadline !== undefined) {
                state.deadline = parsed.deadline;
              } else if (q.field === "estimate_minutes" && parsed.estimate_minutes !== undefined) {
                state.estimate_minutes = parsed.estimate_minutes;
              } else if (q.field === "time_window") {
                if (parsed.deadline !== undefined) state.deadline = parsed.deadline;
                if (parsed.start_at !== undefined) state.start_at = parsed.start_at;
                if (parsed.end_at !== undefined) state.end_at = parsed.end_at;
              } else if (q.field === "notes" && parsed.notes) {
                state.notes = state.notes ? `${state.notes}\n${parsed.notes}` : parsed.notes;
              }
              if (parsed.assumption && !state.assumptions.includes(parsed.assumption)) {
                state.assumptions.push(parsed.assumption);
              }
            }

            const persistedRound = Math.max(
              1,
              Math.min(3, Math.min(pending.round + 1, limits.maxClarificationRounds))
            );
            const cappedRemaining = remainingQuestions.slice(0, limits.maxClarificationQuestions);
            if (cappedRemaining.length > 0 && pending.round < limits.maxClarificationRounds) {
              return {
                commit: () => {
                  updateCaptureClarification(db, {
                    id: pending.id,
                    account_id: auth.accountId,
                    round: persistedRound,
                    state_json: JSON.stringify(state),
                    questions_json: JSON.stringify(cappedRemaining),
                    status: "pending",
                    updated_at: runNowIso
                  });

                  recordAudit(db, request, {
                    action: "capture.needs_clarification",
                    resourceType: "capture_clarification",
                    resourceId: pending.id,
                    statusCode: 200,
                    details: {
                      intent: pending.intent,
                      round: persistedRound,
                      question_count: cappedRemaining.length
                    }
                  });

                  const body = captureResponseSchema.parse({
                    disposition: "needs_clarification",
                    intent: pending.intent as AiIntent,
                    provider_status: state.provider_status,
                    provider_error: state.provider_error,
                    clarification_id: pending.id,
                    questions: cappedRemaining,
                    expires_at: pending.expires_at,
                    explanation: null,
                    nearest_action: null,
                    draft: null,
                    proposal: null,
                    assumptions: state.assumptions,
                    requires_confirmation: true,
                    clarification_questions: cappedRemaining.map((q) => q.question),
                    tools_used: state.tools_used
                  });
                  return { statusCode: 200, body };
                }
              };
            }

            // Finalize into TaskDraft
            return finalizeDraft(
              request,
              auth.accountId,
              pending.intent as Exclude<AiIntent, "out_of_scope">,
              state,
              pending.id,
              persistedRound
            );
          }

          // --- Round 1 ---
          // Step 1: Deterministic intent router — runs BEFORE any model or tool call.
          const classification = classifyIntent(input.text);
          if (classification.intent === "out_of_scope") {
            const body = captureResponseSchema.parse({
              disposition: "out_of_scope",
              intent: "out_of_scope",
              provider_status: "not_used",
              provider_error: null,
              clarification_id: null,
              questions: [],
              expires_at: null,
              explanation: classification.out_of_scope.explanation,
              nearest_action: classification.out_of_scope.nearest_action,
              draft: null,
              proposal: null,
              assumptions: [],
              requires_confirmation: false,
              clarification_questions: [],
              tools_used: []
            });

            return {
              commit: () => {
                recordAudit(db, request, {
                  action: "capture.out_of_scope",
                  resourceType: "capture",
                  resourceId: null,
                  statusCode: 200,
                  details: {
                    intent: "out_of_scope",
                    category: classification.out_of_scope.category,
                    tools_used: [],
                    provider_status: "not_used"
                  }
                });
                return { statusCode: 200, body };
              }
            };
          }

          // Step 2: Deterministic extraction baseline (always available, zero LLM).
          const deterministic = extractDeterministicCapture({
            text: input.text,
            timezone: input.timezone,
            now: runNowIso
          });

          const deterministicAssumptions = [...deterministic.assumptions];
          let timeWindowNeedsClarification = false;

          // Run existing deterministic time resolver when a relative time expression is present.
          if (deterministic.time_expression) {
            const availabilityRow = getAvailability(db, auth.accountId);
            const availability = availabilityRow ? toAvailability(availabilityRow) : null;
            const nowMs = Date.parse(runNowIso);
            const commitments = listActiveCommitmentsInRange(
              db,
              auth.accountId,
              new Date(nowMs - DAY_MS).toISOString(),
              new Date(nowMs + 2 * DAY_MS).toISOString()
            ).map(toCommitment);

            const timeResolution = resolveTimeWindow(
              {
                expression: deterministic.time_expression,
                timezone: input.timezone,
                now: runNowIso
              },
              {
                availability: availability
                  ? {
                      timezone: availability.timezone,
                      sleep_start: availability.sleep_start,
                      sleep_end: availability.sleep_end,
                      weekly_windows: availability.weekly_windows
                    }
                  : null,
                commitments: commitments.map((c) => ({ start_at: c.start_at, end_at: c.end_at }))
              }
            );

            for (const assumption of timeResolution.assumptions) {
              if (!deterministicAssumptions.includes(assumption)) {
                deterministicAssumptions.push(assumption);
              }
            }
            if (
              timeResolution.status === "needs_clarification" &&
              !(deterministic.deadline !== null && deterministic.estimate_minutes !== null)
            ) {
              timeWindowNeedsClarification = true;
            }
          }

          // Step 3: Provider path (only if selection exists AND provider credential is configured).
          let providerStatus: CaptureProviderStatus = "not_configured";
          let aiProposedDraft: ProposedCaptureDraft | null = null;
          let aiProposedSteps: ProposedCaptureStep[] | null = null;
          let aiAssumptions: string[] = [];
          let toolsUsed: string[] = [];
          let blockedTools: string[] = [];
          let selectedProvider: string | null = null;
          let selectedModel: string | null = null;
          let estimatedCostUsd = 0;
          let thinkingChars = 0;
          let providerError: { code: string; message: string } | null = null;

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
                const agentResult = await runCaptureAgent({
                  db,
                  ai,
                  accountId: auth.accountId,
                  intent: classification.intent,
                  model,
                  sessionId: createAiSessionId(),
                  text: input.text,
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
                thinkingChars = agentResult.thinkingChars;

                if (!agentResult.ok) {
                  if (agentResult.reason === "limit_exhausted") {
                    recordAudit(db, request, {
                      action: "capture.limit_exhausted",
                      resourceType: "capture",
                      resourceId: null,
                      statusCode: 200,
                      details: {
                        intent: classification.intent,
                        provider: selectedProvider,
                        model: selectedModel,
                        tools_used: toolsUsed,
                        blocked_tools: blockedTools,
                        steps_executed: agentResult.stepsExecuted,
                        estimated_cost_usd: estimatedCostUsd,
                        thinking_chars: thinkingChars,
                        reason: agentResult.errorMessage,
                        fallback: "deterministic"
                      }
                    });
                    providerStatus = "partial";
                    providerError = {
                      code: "rate_limited",
                      message: "AI mencapai batas pemrosesan aman. Draft dibuat dengan parser lokal dan tetap dapat diperiksa."
                    };
                  } else {
                    providerStatus = "unavailable";
                    providerError = {
                      code: agentResult.errorCode,
                      message: agentResult.errorMessage.slice(0, 300)
                    };
                  }
                } else {
                  providerStatus = agentResult.warning ? "partial" : "used";
                  providerError = agentResult.warning
                    ? {
                        code: agentResult.warning.code,
                        message: agentResult.warning.message.slice(0, 300)
                      }
                    : null;
                  aiProposedDraft = agentResult.proposedDraft;
                  aiProposedSteps = agentResult.proposedSteps;
                  aiAssumptions = agentResult.assumptions;
                }
              } finally {
                reply.raw.off("close", onClose);
              }
            }
          }

          // Step 4: Merge state & check if blocking clarification is required.
          const parsedAiTags = tagsSchema.safeParse(aiProposedDraft?.tags ?? []);
          const mergedState: PendingCaptureState = {
            title: aiProposedDraft?.title ?? deterministic.title,
            tags: parsedAiTags.success ? parsedAiTags.data : [],
            deadline:
              aiProposedDraft?.deadline !== undefined
                ? aiProposedDraft.deadline
                : deterministic.deadline,
            start_at: aiProposedDraft?.start_at ?? deterministic.start_at,
            end_at: aiProposedDraft?.end_at ?? deterministic.end_at,
            estimate_minutes:
              aiProposedDraft?.estimate_minutes !== undefined
                ? aiProposedDraft.estimate_minutes
                : deterministic.estimate_minutes,
            priority: aiProposedDraft?.priority ?? deterministic.priority,
            energy_requirement: "medium",
            notes: aiProposedDraft?.notes ?? deterministic.notes,
            assumptions: Array.from(
              new Set([
                ...deterministicAssumptions,
                ...aiAssumptions
              ])
            ),
            provider_status: providerStatus,
            provider_error: providerError,
            selected_provider: selectedProvider,
            selected_model: selectedModel,
            tools_used: toolsUsed,
            blocked_tools: blockedTools,
            estimated_cost_usd: estimatedCostUsd,
            thinking_chars: thinkingChars,
            proposed_steps: aiProposedSteps
          };

          const blockingQuestions = buildBlockingClarificationQuestions({
            deadline: mergedState.deadline,
            estimate_minutes: mergedState.estimate_minutes,
            timeWindowNeedsClarification,
            aiQuestions: aiProposedDraft?.clarification_questions,
            maxQuestions: limits.maxClarificationQuestions
          });

          if (blockingQuestions.length > 0) {
            const clarificationId = createId("clr");
            const expiresAt = new Date(
              runNowDate.getTime() + limits.clarificationTtlMinutes * 60 * 1000
            )
              .toISOString()
              .replace(/\.\d{3}Z$/, "Z");

            return {
              commit: () => {
                insertCaptureClarification(db, {
                  id: clarificationId,
                  account_id: auth.accountId,
                  text_hash: sha256Hex(input.text.trim()),
                  original_text: input.text.trim(),
                  timezone: input.timezone,
                  area_id: null,
                  intent: classification.intent,
                  round: 1,
                  state_json: JSON.stringify(mergedState),
                  questions_json: JSON.stringify(blockingQuestions),
                  status: "pending",
                  expires_at: expiresAt,
                  created_at: runNowIso,
                  updated_at: runNowIso
                });

                recordAudit(db, request, {
                  action: "capture.needs_clarification",
                  resourceType: "capture_clarification",
                  resourceId: clarificationId,
                  statusCode: 200,
                  details: {
                    intent: classification.intent,
                    round: 1,
                    question_count: blockingQuestions.length,
                    provider_status: providerStatus,
                    provider_error: providerError,
                    tools_used: toolsUsed,
                    thinking_chars: thinkingChars
                  }
                });

                const body = captureResponseSchema.parse({
                  disposition: "needs_clarification",
                  intent: classification.intent,
                  provider_status: providerStatus,
                  provider_error: providerError,
                  clarification_id: clarificationId,
                  questions: blockingQuestions,
                  expires_at: expiresAt,
                  explanation: null,
                  nearest_action: null,
                  draft: null,
                  proposal: null,
                  assumptions: mergedState.assumptions,
                  requires_confirmation: true,
                  clarification_questions: blockingQuestions.map((q) => q.question),
                  tools_used: toolsUsed
                });

                return { statusCode: 200, body };
              }
            };
          }

          return finalizeDraft(request, auth.accountId, classification.intent, mergedState, null);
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

  app.post("/v1/captures/:id/undo", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { id: string };
    const input = captureUndoRequestSchema.parse(request.body ?? {});
    const outcome = executeIdempotent(
      db,
      request,
      {
        method: "POST",
        path: `/v1/captures/${params.id}/undo`,
        payload: input,
        required: true
      },
      () => {
        const draft = getTaskDraft(db, auth.accountId, params.id);
        if (!draft) throw notFound("Draft capture tidak ditemukan.");
        if (!draft.commitment_id) {
          throw constraintViolation("Draft ini tidak memiliki blok kalender untuk di-undo.");
        }
        const currentContextVersion = getPlanningContextVersion(db, auth.accountId);
        if (currentContextVersion !== input.expected_context_version) {
          throw contextVersionConflict(
            "Konteks sudah berubah. Muat ulang kalender sebelum membatalkan blok ini.",
            {
              expected: input.expected_context_version,
              actual: currentContextVersion
            }
          );
        }

        const now = nowIso();
        const commitment = getCommitment(db, auth.accountId, draft.commitment_id);
        if (!commitment) throw notFound("Blok kalender tidak ditemukan.");
        if (commitment.capture_origin_id !== draft.id) {
          throw constraintViolation("Blok kalender ini bukan berasal dari draft capture tersebut.");
        }
        if (commitment.status !== "cancelled") {
          updateCommitmentRow(db, {
            id: commitment.id,
            accountId: commitment.account_id,
            title: commitment.title,
            startAt: commitment.start_at,
            endAt: commitment.end_at,
            status: "cancelled",
            version: commitment.version + 1,
            updatedAt: now
          });
        }
        bumpPlanningContextVersion(db, auth.accountId, now);
        recordAudit(db, request, {
          action: "capture.undo",
          resourceType: "task_draft",
          resourceId: draft.id,
          statusCode: 200,
          details: {
            commitment_id: commitment.id,
            previous_context_version: input.expected_context_version
          }
        });

        return {
          statusCode: 200,
          body: captureUndoResponseSchema.parse({
            draft_id: draft.id,
            commitment_id: commitment.id,
            context_version: getPlanningContextVersion(db, auth.accountId)
          })
        };
      }
    );
    return sendOutcome(reply, outcome);
  });
}
