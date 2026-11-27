import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  AppError,
  buildBlockingClarificationQuestions,
  isValidIanaZone,
  notFound,
  sanitizeCaptureTitle,
  tagsSchema,
  validationFailed,
  type CaptureClarificationQuestion,
  type CaptureProviderStatus,
  type Energy,
  type Priority
} from "@malamin/core";
import { runCaptureAgent, type ProposedCaptureDraft } from "../ai/capture-agent";
import { runCaptureCommitAgent } from "../ai/capture-commit-agent";
import { createAiSessionId, type AiRuntime } from "../ai/catalog";
import { AI_RATE_LIMITS, type AgentLimits } from "../config";
import { authOf } from "../http/context";
import type { RateLimit } from "../http/security-controls";
import { getAiSelection } from "../repositories/ai";
import {
  createAgentCaptureSession,
  getAgentCaptureSession,
  parseAgentCaptureAnswers,
  updateAgentCaptureSession,
  type AgentCaptureSessionRow
} from "../repositories/agent-capture";
import type { AgentCaptureProposal } from "../services/capture-commit";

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

  const runAgentTurn = async (input: {
    accountId: string;
    text: string;
    timezone: string;
    selection: { provider: string; model: string };
    model: Parameters<typeof runCaptureAgent>[0]["model"];
  }) => {
    const nowIso = clock().toISOString().replace(/\.\d{3}Z$/, "Z");
    return runCaptureAgent({
      db,
      ai,
      accountId: input.accountId,
      intent: "capture_task",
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
    async (request) => {
      const auth = authOf(request);
      const input = createAgentCaptureSchema.parse(request.body);
      if (!isValidIanaZone(input.timezone)) {
        throw validationFailed("Timezone IANA tidak valid.", { field: "timezone" });
      }
      const { selection, model } = await resolveRuntime(auth.accountId);
      const run = await runAgentTurn({
        accountId: auth.accountId,
        text: input.text,
        timezone: input.timezone,
        selection,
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
      const row = createAgentCaptureSession(db, {
        accountId: auth.accountId,
        status: questions.length > 0 ? "waiting_for_user" : "waiting_for_confirmation",
        originalText: input.text,
        timezone: input.timezone,
        proposal,
        createdAt: clock().toISOString()
      });
      return responseBody(row, proposal);
    }
  );

  app.post(
    "/v1/agent/capture-sessions/:sessionId/answers",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.capture)] },
    async (request) => {
      const auth = authOf(request);
      const params = request.params as { sessionId: string };
      const input = answerAgentCaptureSchema.parse(request.body);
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
        selection,
        model
      });
      if (!run.ok || !run.proposedDraft) {
        const failed = updateAgentCaptureSession(db, {
          accountId: auth.accountId,
          sessionId: row.id,
          status: "failed",
          answers: mergedAnswers,
          round: row.round + 1,
          error: {
            code: (!run.ok && run.errorCode) || "provider_error",
            message: !run.ok ? run.errorMessage : "AI belum menghasilkan rancangan kegiatan."
          },
          updatedAt: clock().toISOString()
        });
        return responseBody(failed, previous);
      }
      const proposal = toProposal(run.proposedDraft, run, selection);
      const questions = questionsFromDraft(run.proposedDraft);
      const updated = updateAgentCaptureSession(db, {
        accountId: auth.accountId,
        sessionId: row.id,
        status: questions.length > 0 ? "waiting_for_user" : "waiting_for_confirmation",
        answers: mergedAnswers,
        round: row.round + 1,
        proposal,
        updatedAt: clock().toISOString()
      });
      return responseBody(updated, proposal);
    }
  );

  app.post(
    "/v1/agent/capture-sessions/:sessionId/confirm",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.capture)] },
    async (request) => {
      const auth = authOf(request);
      const params = request.params as { sessionId: string };
      const input = confirmAgentCaptureSchema.parse(request.body);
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
        const rejected = updateAgentCaptureSession(db, {
          accountId: auth.accountId,
          sessionId: row.id,
          status: "cancelled",
          updatedAt: clock().toISOString()
        });
        return responseBody(rejected, null);
      }
      const { selection, model } = await resolveRuntime(auth.accountId);
      const committed = await runCaptureCommitAgent({
        db,
        ai,
        model,
        sessionId: createAiSessionId(),
        limits,
        request,
        accountId: auth.accountId,
        proposal,
        providerStatus: proposal.provider.status === "partial" ? "partial" : "used",
        providerError: proposal.provider.error,
        provider: proposal.provider.provider,
        modelName: proposal.provider.model,
        toolsUsed: proposal.provider.tools_used,
        blockedTools: proposal.provider.blocked_tools,
        estimatedCostUsd: proposal.provider.estimated_cost_usd,
        thinkingChars: proposal.provider.thinking_chars
      });
      if (!committed.ok) {
        const failed = updateAgentCaptureSession(db, {
          accountId: auth.accountId,
          sessionId: row.id,
          status: "failed",
          error: { code: committed.code ?? "provider_error", message: committed.message },
          updatedAt: clock().toISOString()
        });
        return responseBody(failed, proposal);
      }
      const completed = updateAgentCaptureSession(db, {
        accountId: auth.accountId,
        sessionId: row.id,
        status: "completed",
        result: committed.response,
        updatedAt: clock().toISOString()
      });
      return responseBody(completed, null);
    }
  );
}
