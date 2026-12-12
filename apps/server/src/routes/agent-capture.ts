import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  AppError,
  buildBlockingClarificationQuestions,
  captureResponseSchema,
  classifyIntent,
  createId,
  isValidIanaZone,
  notFound,
  sanitizeCaptureTitle,
  tagsSchema,
  validationFailed,
  type AiIntent,
  type CaptureClarificationQuestion,
  type CaptureProviderStatus,
  type Energy,
  type Priority
} from "@malamin/core";
import { runCaptureAgent, type ProposedCaptureDraft } from "../ai/capture-agent";
import { createAiSessionId, type AiRuntime } from "../ai/catalog";
import { AI_RATE_LIMITS, type AgentLimits } from "../config";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { executeIdempotent, executeIdempotentAsync } from "../http/idempotency";
import { sendOutcome } from "../http/respond";
import type { RateLimit } from "../http/security-controls";
import { getAiSelection } from "../repositories/ai";
import {
  createAgentCaptureSession,
  getAgentCaptureSession,
  parseAgentCaptureAnswers,
  updateAgentCaptureSession,
  type AgentCaptureSessionRow
} from "../repositories/agent-capture";
import { createAssistantSession, insertAssistantMessage } from "../repositories/assistant";
import { commitAgentCaptureProposal, type AgentCaptureProposal } from "../services/capture-commit";

const createAgentCaptureSchema = {
  parse(value: unknown) {
    const body = (value ?? {}) as { text?: unknown; timezone?: unknown };
    if (typeof body.text !== "string" || body.text.trim().length === 0 || body.text.length > 4000) {
      throw validationFailed("Teks capture wajib diisi (maksimal 4000 karakter).", { field: "text" });
    }
    if (typeof body.timezone !== "string" || body.timezone.length === 0) {
      throw validationFailed("Timezone wajib diisi.", { field: "timezone" });
    }
    return { text: body.text.trim(), timezone: body.timezone };
  }
};

const answerAgentCaptureSchema = {
  parse(value: unknown) {
    const body = (value ?? {}) as { answers?: unknown };
    const answers: Record<string, string> = {};
    if (body.answers && typeof body.answers === "object" && !Array.isArray(body.answers)) {
      for (const [key, raw] of Object.entries(body.answers as Record<string, unknown>)) {
        if (typeof raw === "string") answers[key] = raw.slice(0, 1000);
      }
    }
    return { answers };
  }
};

const confirmAgentCaptureSchema = {
  parse(value: unknown) {
    const body = (value ?? {}) as { approved?: unknown };
    return { approved: body.approved === true };
  }
};

const reviseAgentCaptureSchema = {
  parse(value: unknown) {
    const body = (value ?? {}) as { instruction?: unknown };
    if (typeof body.instruction !== "string" || body.instruction.trim().length === 0) {
      throw validationFailed("Instruksi revisi wajib diisi.", { field: "instruction" });
    }
    if (body.instruction.length > 2000) {
      throw validationFailed("Instruksi revisi maksimal 2000 karakter.", { field: "instruction" });
    }
    return { instruction: body.instruction.trim() };
  }
};

type StoredProposal = AgentCaptureProposal & {
  clarification_questions: Array<string | { question: string; options?: string[] }>;
  provider: {
    status: CaptureProviderStatus;
    error: { code: string; message: string } | null;
    provider: string | null;
    model: string | null;
    tools_used: string[];
    blocked_tools: string[];
    estimated_cost_usd: number;
    thinking_chars: number;
  };
};

function parseStoredProposal(row: AgentCaptureSessionRow): StoredProposal | null {
  if (!row.proposal_json) return null;
  try {
    return JSON.parse(row.proposal_json) as StoredProposal;
  } catch {
    return null;
  }
}

function questionsFromDraft(draft: ProposedCaptureDraft): CaptureClarificationQuestion[] {
  return buildBlockingClarificationQuestions({
    deadline: draft.deadline ?? null,
    estimate_minutes: draft.estimate_minutes ?? null,
    timeWindowNeedsClarification: false,
    aiQuestions: draft.clarification_questions
  });
}

function serializeAnswers(answers: Record<string, string>): string {
  const entries = Object.entries(answers).filter(([, value]) => value.trim().length > 0);
  if (entries.length === 0) return "Tidak ada jawaban tambahan.";
  return entries.map(([questionId, value]) => `- ${questionId}: ${value.trim()}`).join("\n");
}

function toProposal(
  draft: ProposedCaptureDraft,
  run: {
    proposedSteps: Array<{
      title: string;
      description: string;
      estimated_minutes: number;
      order: number;
      energy_requirement: Energy;
    }> | null;
    toolsUsed: string[];
    blockedTools: string[];
    estimatedCostUsd: number;
    thinkingChars: number;
    warning?: { code: string; message: string };
  },
  selection: { provider: string; model: string }
): StoredProposal {
  return {
    title: sanitizeCaptureTitle(draft.title),
    tags: tagsSchema.parse(draft.tags ?? []),
    deadline: draft.deadline ?? null,
    start_at: draft.start_at ?? null,
    end_at: draft.end_at ?? null,
    estimate_minutes: draft.estimate_minutes ?? null,
    priority: (draft.priority ?? "medium") as Priority,
    notes: draft.notes ?? "",
    assumptions: draft.assumptions,
    steps: (run.proposedSteps ?? []).map((step, index) => ({
      title: step.title,
      description: step.description || null,
      estimated_minutes: step.estimated_minutes,
      order: step.order || index + 1
    })),
    clarification_questions: draft.clarification_questions,
    provider: {
      status: run.warning ? "partial" : "used",
      error: run.warning ?? null,
      provider: selection.provider,
      model: selection.model,
      tools_used: run.toolsUsed,
      blocked_tools: run.blockedTools,
      estimated_cost_usd: run.estimatedCostUsd,
      thinking_chars: run.thinkingChars
    }
  };
}

function responseBody(row: AgentCaptureSessionRow, proposal: StoredProposal | null) {
  const questions =
    row.status === "waiting_for_user" && proposal
      ? questionsFromDraft({
          title: proposal.title,
          deadline: proposal.deadline,
          estimate_minutes: proposal.estimate_minutes,
          assumptions: proposal.assumptions,
          clarification_questions: proposal.clarification_questions
        })
      : [];
  return {
    session_id: row.id,
    status: row.status,
    questions,
    proposal: row.status === "waiting_for_confirmation" ? proposal : null,
    result: row.result_json ? JSON.parse(row.result_json) : null,
    error: row.error_json ? JSON.parse(row.error_json) : null
  };
}

export function registerAgentCaptureRoutes(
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

  const resolveRuntime = async (accountId: string) => {
    const selection = getAiSelection(db, accountId);
    if (!selection) {
      throw new AppError(
        412,
        "PROVIDER_NOT_CONFIGURED",
        "Capture AI memerlukan provider yang dipilih. Atur provider di Pengaturan → AI."
      );
    }
    const configured = await ai.hasConfiguredCredential(selection.provider);
    if (!configured) {
      throw new AppError(
        412,
        "PROVIDER_NOT_CONFIGURED",
        "Kunci API provider belum tersimpan. Atur kunci di Pengaturan → AI."
      );
    }
    const model = ai.getModel(selection.provider, selection.model);
    if (!model) {
      throw new AppError(412, "PROVIDER_NOT_CONFIGURED", "Model AI yang dipilih tidak tersedia.");
    }
    return { selection, model };
  };

  const requireUpdatedSession = (row: AgentCaptureSessionRow | null): AgentCaptureSessionRow => {
    if (!row) {
      throw new AppError(
        409,
        "CONSTRAINT_VIOLATION",
        "Sesi capture berubah atau sedang diproses. Muat ulang sebelum mencoba lagi."
      );
    }
    return row;
  };

  const runAgentTurn = async (input: {
    accountId: string;
    text: string;
    timezone: string;
    intent: Exclude<AiIntent, "out_of_scope">;
    model: Parameters<typeof runCaptureAgent>[0]["model"];
  }) => {
    const nowIso = clock().toISOString().replace(/\.\d{3}Z$/, "Z");
    return runCaptureAgent({
      db,
      ai,
      accountId: input.accountId,
      intent: input.intent,
      model: input.model,
      sessionId: createAiSessionId(),
      text: input.text,
      timezone: input.timezone,
      nowIso,
      limits
    });
  };

  app.post(
    "/v1/agent/capture-sessions",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.capture)] },
    async (request, reply) => {
      const auth = authOf(request);
      const input = createAgentCaptureSchema.parse(request.body);
      if (!isValidIanaZone(input.timezone)) {
        throw validationFailed("Timezone IANA tidak valid.", { field: "timezone" });
      }

      const outcome = await executeIdempotentAsync(
        db,
        request,
        {
          method: "POST",
          path: "/v1/agent/capture-sessions",
          payload: input,
          required: true
        },
        async () => {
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

          const { selection, model } = await resolveRuntime(auth.accountId);
          const run = await runAgentTurn({
            accountId: auth.accountId,
            text: input.text,
            timezone: input.timezone,
            intent: classification.intent,
            model
          });
          if (!run.ok || !run.proposedDraft) {
            throw new AppError(
              503,
              "PROVIDER_UNAVAILABLE",
              !run.ok ? run.errorMessage : "AI belum menghasilkan rancangan kegiatan."
            );
          }
          const proposal = toProposal(run.proposedDraft, run, selection);
          const questions = questionsFromDraft(run.proposedDraft);
          return {
            commit: () => {
              const row = createAgentCaptureSession(db, {
                accountId: auth.accountId,
                status: questions.length > 0 ? "waiting_for_user" : "waiting_for_confirmation",
                originalText: input.text,
                timezone: input.timezone,
                proposal,
                createdAt: clock().toISOString()
              });
              return { statusCode: 200, body: responseBody(row, proposal) };
            }
          };
        }
      );
      return sendOutcome(reply, outcome);
    }
  );

  app.post(
    "/v1/agent/capture-sessions/:sessionId/answers",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.capture)] },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { sessionId: string };
      const input = answerAgentCaptureSchema.parse(request.body);
      const outcome = await executeIdempotentAsync(
        db,
        request,
        {
          method: "POST",
          path: `/v1/agent/capture-sessions/${params.sessionId}/answers`,
          payload: input,
          required: true
        },
        async () => {
          const row = getAgentCaptureSession(db, auth.accountId, params.sessionId);
          if (!row) throw notFound("Sesi capture AI tidak ditemukan.");
          if (row.status !== "waiting_for_user") {
            throw new AppError(409, "CONSTRAINT_VIOLATION", "Sesi ini tidak sedang menunggu jawaban.");
          }
          if (row.round >= limits.maxClarificationRounds) {
            throw new AppError(409, "CONSTRAINT_VIOLATION", "Batas klarifikasi tercapai. Mulai capture baru.");
          }
          const previous = parseStoredProposal(row);
          const mergedAnswers = { ...parseAgentCaptureAnswers(row), ...input.answers };
          const { selection, model } = await resolveRuntime(auth.accountId);
          const run = await runAgentTurn({
            accountId: auth.accountId,
            text: `${row.original_text}\n\nJawaban pengguna untuk pertanyaan sebelumnya:\n${serializeAnswers(
              mergedAnswers
            )}\n\nLanjutkan dan susun rancangan final. Jangan mengulang pertanyaan yang sudah dijawab.`,
            timezone: row.timezone,
            intent: "capture_task",
            model
          });
          if (!run.ok || !run.proposedDraft) {
            return {
              commit: () => {
                const failed = requireUpdatedSession(
                  updateAgentCaptureSession(db, {
                    accountId: auth.accountId,
                    sessionId: row.id,
                    status: "failed",
                    answers: mergedAnswers,
                    round: row.round + 1,
                    error: {
                      code: (!run.ok && run.errorCode) || "provider_error",
                      message: !run.ok ? run.errorMessage : "AI belum menghasilkan rancangan kegiatan."
                    },
                    expectedStatus: "waiting_for_user",
                    expectedRound: row.round,
                    expectedCommitToken: null,
                    updatedAt: clock().toISOString()
                  })
                );
                return { statusCode: 200, body: responseBody(failed, previous) };
              }
            };
          }
          const proposal = toProposal(run.proposedDraft, run, selection);
          const questions = questionsFromDraft(run.proposedDraft);
          return {
            commit: () => {
              const updated = requireUpdatedSession(
                updateAgentCaptureSession(db, {
                  accountId: auth.accountId,
                  sessionId: row.id,
                  status: questions.length > 0 ? "waiting_for_user" : "waiting_for_confirmation",
                  answers: mergedAnswers,
                  round: row.round + 1,
                  proposal,
                  expectedStatus: "waiting_for_user",
                  expectedRound: row.round,
                  expectedCommitToken: null,
                  updatedAt: clock().toISOString()
                })
              );
              return { statusCode: 200, body: responseBody(updated, proposal) };
            }
          };
        }
      );
      return sendOutcome(reply, outcome);
    }
  );

  app.post(
    "/v1/agent/capture-sessions/:sessionId/confirm",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.capture)] },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { sessionId: string };
      const input = confirmAgentCaptureSchema.parse(request.body);
      let claimToken: string | null = null;
      try {
        const outcome = await executeIdempotentAsync(
          db,
          request,
          {
            method: "POST",
            path: `/v1/agent/capture-sessions/${params.sessionId}/confirm`,
            payload: input,
            required: true
          },
          async () => {
            const row = getAgentCaptureSession(db, auth.accountId, params.sessionId);
            if (!row) throw notFound("Sesi capture AI tidak ditemukan.");
            if (row.status !== "waiting_for_confirmation") {
              throw new AppError(409, "CONSTRAINT_VIOLATION", "Rencana ini tidak menunggu persetujuan.");
            }
            const proposal = parseStoredProposal(row);
            if (!proposal) {
              throw validationFailed("Rencana capture tidak tersedia.", { field: "proposal" });
            }
            if (!input.approved) {
              return {
                commit: () => {
                  const rejected = requireUpdatedSession(
                    updateAgentCaptureSession(db, {
                      accountId: auth.accountId,
                      sessionId: row.id,
                      status: "cancelled",
                      expectedStatus: "waiting_for_confirmation",
                      expectedRound: row.round,
                      expectedCommitToken: null,
                      updatedAt: clock().toISOString()
                    })
                  );
                  return { statusCode: 200, body: responseBody(rejected, null) };
                }
              };
            }

            const token = createId("agc");
            requireUpdatedSession(
              updateAgentCaptureSession(db, {
                accountId: auth.accountId,
                sessionId: row.id,
                status: "waiting_for_confirmation",
                commitToken: token,
                error: null,
                expectedStatus: "waiting_for_confirmation",
                expectedRound: row.round,
                expectedCommitToken: null,
                updatedAt: clock().toISOString()
              })
            );
            claimToken = token;

            const committedResponse = commitAgentCaptureProposal({
              db,
              request,
              accountId: auth.accountId,
              proposal,
              providerStatus: proposal.provider.status,
              providerError: proposal.provider.error,
              provider: proposal.provider.provider,
              model: proposal.provider.model,
              toolsUsed: proposal.provider.tools_used,
              blockedTools: proposal.provider.blocked_tools,
              estimatedCostUsd: proposal.provider.estimated_cost_usd,
              thinkingChars: proposal.provider.thinking_chars
            });
            return {
              commit: () => {
                const completed = requireUpdatedSession(
                  updateAgentCaptureSession(db, {
                    accountId: auth.accountId,
                    sessionId: row.id,
                    status: "completed",
                    result: committedResponse,
                    error: null,
                    commitToken: null,
                    expectedStatus: "waiting_for_confirmation",
                    expectedRound: row.round,
                    expectedCommitToken: token,
                    updatedAt: clock().toISOString()
                  })
                );
                return { statusCode: 200, body: responseBody(completed, null) };
              }
            };
          }
        );
        return sendOutcome(reply, outcome);
      } catch (error) {
        if (claimToken) {
          updateAgentCaptureSession(db, {
            accountId: auth.accountId,
            sessionId: params.sessionId,
            status: "waiting_for_confirmation",
            commitToken: null,
            error: {
              code: error instanceof AppError ? error.code : "provider_error",
              message: `${error instanceof Error ? error.message : "Penyimpanan belum selesai."} Coba setujui lagi setelah masalah selesai.`
            },
            expectedStatus: "waiting_for_confirmation",
            expectedCommitToken: claimToken,
            updatedAt: clock().toISOString()
          });
        }
        throw error;
      }
    }
  );
  app.post(
    "/v1/agent/capture-sessions/:sessionId/revise",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.capture)] },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { sessionId: string };
      const input = reviseAgentCaptureSchema.parse(request.body);
      const outcome = await executeIdempotentAsync(
        db,
        request,
        {
          method: "POST",
          path: `/v1/agent/capture-sessions/${params.sessionId}/revise`,
          payload: input,
          required: true
        },
        async () => {
          const row = getAgentCaptureSession(db, auth.accountId, params.sessionId);
          if (!row) throw notFound("Sesi capture AI tidak ditemukan.");
          if (row.status !== "waiting_for_confirmation") {
            throw new AppError(409, "CONSTRAINT_VIOLATION", "Rencana ini tidak menunggu persetujuan.");
          }
          const { selection, model } = await resolveRuntime(auth.accountId);
          const run = await runAgentTurn({
            accountId: auth.accountId,
            text: `${row.original_text}\n\nRevisi pengguna:\n${input.instruction}\n\nSusun ulang rancangan sesuai revisi. Pertahankan informasi yang tidak diubah.`,
            timezone: row.timezone,
            intent: "capture_task",
            model
          });
          if (!run.ok || !run.proposedDraft) {
            throw new AppError(
              503,
              "PROVIDER_UNAVAILABLE",
              !run.ok ? run.errorMessage : "AI belum menghasilkan rancangan kegiatan."
            );
          }
          const proposal = toProposal(run.proposedDraft, run, selection);
          const questions = questionsFromDraft(run.proposedDraft);
          return {
            commit: () => {
              const updated = requireUpdatedSession(
                updateAgentCaptureSession(db, {
                  accountId: auth.accountId,
                  sessionId: row.id,
                  status: questions.length > 0 ? "waiting_for_user" : "waiting_for_confirmation",
                  round: row.round + 1,
                  proposal,
                  expectedStatus: "waiting_for_confirmation",
                  expectedRound: row.round,
                  expectedCommitToken: null,
                  updatedAt: clock().toISOString()
                })
              );
              return { statusCode: 200, body: responseBody(updated, proposal) };
            }
          };
        }
      );
      return sendOutcome(reply, outcome);
    }
  );

  app.post(
    "/v1/agent/capture-sessions/:sessionId/escalate",
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { sessionId: string };
      const outcome = executeIdempotent(
        db,
        request,
        {
          method: "POST",
          path: `/v1/agent/capture-sessions/${params.sessionId}/escalate`,
          payload: {},
          required: true
        },
        () => {
          const row = getAgentCaptureSession(db, auth.accountId, params.sessionId);
          if (!row) throw notFound("Sesi capture AI tidak ditemukan.");
          const proposal = parseStoredProposal(row);
          const createdAt = clock().toISOString();
          const session = createAssistantSession(db, {
            id: createId("asx"),
            accountId: auth.accountId,
            title: proposal ? `Lanjut: ${proposal.title}` : "Lanjut dari Quick Prompt",
            createdAt,
            updatedAt: createdAt
          });
          insertAssistantMessage(db, {
            id: createId("ams"),
            sessionId: session.id,
            accountId: auth.accountId,
            role: "user",
            content: row.original_text,
            providerStatus: "not_used",
            toolsUsed: [],
            createdAt
          });
          if (proposal) {
            insertAssistantMessage(db, {
              id: createId("ams"),
              sessionId: session.id,
              accountId: auth.accountId,
              role: "assistant",
              content: `Rancangan terakhir: ${proposal.title}. Status sesi: ${row.status}.`,
              providerStatus: "not_used",
              toolsUsed: [],
              createdAt: new Date(Date.parse(createdAt) + 1).toISOString()
            });
          }
          recordAudit(db, request, {
            action: "capture.escalate",
            resourceType: "assistant_session",
            resourceId: session.id,
            statusCode: 201
          });
          return {
            statusCode: 201,
            body: { assistant_session_id: session.id, title: session.title }
          };
        }
      );
      return sendOutcome(reply, outcome);
    }
  );
}

