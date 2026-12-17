import type { Database } from "bun:sqlite";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  preHandlerHookHandler
} from "fastify";
import {
  aiParameterOverridesSchema,
  AppError,
  createId,
  isValidIanaZone,
  notFound,
  sanitizeCaptureTitle,
  validationFailed,
  type AiParameterOverrides,
  type AssistantProposalDiffItem,
  type CaptureClarificationQuestion,
  type CaptureProviderStatus,
  type Energy,
  type Priority
} from "@malamin/core";
import { buildWorkspaceSnapshot } from "../services/workspace-context";
import { sanitizeAgentMessages } from "../ai/agent-helpers";
import type { AiRuntime } from "../ai/catalog";
import {
  DEFAULT_SCHEDULE_HORIZON_DAYS,
  getScheduleHorizonRange,
  type DigestProfile,
  type DigestWeeklyWindow
} from "../ai/context-digest";
import {
  createMemoryTurnStore,
  resumeUnifiedTurn,
  runUnifiedTurn,
  type UnifiedAppliedChange,
  type UnifiedProposal,
  type UnifiedQuestion,
  type UnifiedReceipt,
  type UnifiedTurnResult,
  type UnifiedWorkspaceSnapshot
} from "../ai/unified-harness";
import { AI_RATE_LIMITS, type AgentLimits } from "../config";
import { withTransaction } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import {
  executeIdempotent,
  executeIdempotentAsync,
  type IdempotentOutcome
} from "../http/idempotency";
import { sendOutcome } from "../http/respond";
import type { RateLimit } from "../http/security-controls";
import {
  createSseEmitter,
  SSE_CONTENT_TYPE,
  SSE_HEADERS,
  startSseHeartbeat,
  type SseEmitter
} from "../http/sse";
import { getAiSelection, type AiSelectionRow } from "../repositories/ai";
import {
  createAgentCaptureSession,
  getAgentCaptureSession,
  parseAgentCaptureAnswers,
  parseAgentCaptureMessages,
  parseAgentCapturePendingQuestions,
  parseAgentCaptureProposalIds,
  updateAgentCaptureSession,
  type AgentCaptureSessionRow
} from "../repositories/agent-capture";
import {
  createAssistantSession,
  getAssistantProposal,
  insertAssistantMessage,
  insertAssistantProposal,
  updateAssistantSessionHarnessState,
  updateAssistantProposalStatus
} from "../repositories/assistant";
import { getPlanningContextVersion } from "../repositories/planning";
import {
  getAvailability,
  listActiveCommitmentsInRange,
  toCommitment
} from "../repositories/routine";
import { applyUnifiedProposalIds } from "../services/unified-apply";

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

type UnifiedCaptureState = {
  unified: true;
  assistant_session_id: string;
  assistant_message_id: string;
  proposal_ids: string[];
  applied_proposal_ids: string[];
  proposals: UnifiedProposal[];
  receipts: UnifiedReceipt[];
  applied_changes: UnifiedAppliedChange[];
  text: string;
};

type AgentCaptureProposal = {
  title: string;
  tags: string[];
  deadline: string | null;
  start_at: string | null;
  end_at: string | null;
  estimate_minutes: number | null;
  priority: Priority;
  energy_requirement?: Energy;
  notes: string;
  assumptions: string[];
  steps: Array<{
    title: string;
    description: string | null;
    estimated_minutes: number;
    order: number;
  }>;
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
  unified?: UnifiedCaptureState;
};

function parseStoredProposal(row: AgentCaptureSessionRow): StoredProposal | null {
  if (!row.proposal_json) return null;
  try {
    return JSON.parse(row.proposal_json) as StoredProposal;
  } catch {
    return null;
  }
}

function isUnifiedStoredProposal(
  proposal: StoredProposal | null
): proposal is StoredProposal & { unified: UnifiedCaptureState } {
  return proposal?.unified?.unified === true;
}

function toCaptureQuestions(questions: readonly UnifiedQuestion[]): CaptureClarificationQuestion[] {
  return questions.slice(0, 3).map((question) => ({
    id: question.id,
    code: "CLARIFY_DETAILS" as const,
    field: "notes" as const,
    question: question.prompt.slice(0, 300),
    ...(question.options && question.options.length > 0
      ? { options: question.options.slice(0, 5) }
      : {})
  }));
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function recordOrNull(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function eventRange(payload: Record<string, unknown>): {
  start_at: string | null;
  end_at: string | null;
} {
  for (const key of ["after", "candidate", "anchor_event"]) {
    const record = recordOrNull(payload[key]);
    if (!record) continue;
    const start = stringOrNull(record.start_at);
    const end = stringOrNull(record.end_at);
    if (start && end) return { start_at: start, end_at: end };
  }
  const blocks = Array.isArray(payload.blocks)
    ? payload.blocks.map((block) => recordOrNull(block))
    : [];
  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  return {
    start_at: first ? stringOrNull(first.start_at) : null,
    end_at: last ? stringOrNull(last.end_at) : null
  };
}

function minutesBetween(startAt: string | null, endAt: string | null): number | null {
  if (!startAt || !endAt) return null;
  const minutes = Math.round((Date.parse(endAt) - Date.parse(startAt)) / 60_000);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
}

function strategySteps(payload: Record<string, unknown>): StoredProposal["steps"] {
  const blocks = Array.isArray(payload.blocks) ? payload.blocks : [];
  return blocks.slice(0, 20).flatMap((raw, index) => {
    const block = recordOrNull(raw);
    const title = block ? stringOrNull(block.title) : null;
    if (!block || !title) return [];
    const start = stringOrNull(block.start_at);
    const end = stringOrNull(block.end_at);
    return [
      {
        title,
        description: stringOrNull(block.reason),
        estimated_minutes: minutesBetween(start, end) ?? 0,
        order: typeof block.order === "number" ? block.order : index + 1
      }
    ];
  });
}

function providerFromUnifiedResult(
  result: UnifiedTurnResult,
  selection: { provider: string; model: string }
): StoredProposal["provider"] {
  return {
    status:
      result.status === "failed"
        ? result.reason === "internal_error"
          ? "partial"
          : "unavailable"
        : "used",
    error:
      result.status === "failed"
        ? { code: result.errorCode, message: result.errorMessage.slice(0, 300) }
        : null,
    provider: selection.provider,
    model: selection.model,
    tools_used: result.diagnostics.tools_used,
    blocked_tools: result.diagnostics.blocked_tools,
    estimated_cost_usd: result.diagnostics.estimated_cost_usd,
    thinking_chars: 0
  };
}

function toLegacyUnifiedProposal(
  proposal: UnifiedProposal,
  result: UnifiedTurnResult,
  selection: { provider: string; model: string }
): StoredProposal {
  const range = eventRange(proposal.payload);
  const steps = proposal.kind === "strategy_plan" ? strategySteps(proposal.payload) : [];
  return {
    title: sanitizeCaptureTitle(proposal.title),
    tags: [],
    deadline: range.start_at,
    start_at: range.start_at,
    end_at: range.end_at,
    estimate_minutes:
      steps.length > 0
        ? steps.reduce((sum, step) => sum + step.estimated_minutes, 0)
        : minutesBetween(range.start_at, range.end_at),
    priority: "medium",
    notes: proposal.summary,
    assumptions: [],
    steps,
    clarification_questions: [],
    provider: providerFromUnifiedResult(result, selection)
  };
}

function emptyUnifiedProposal(
  result: UnifiedTurnResult,
  selection: { provider: string; model: string },
  summary: string
): StoredProposal {
  return {
    title: sanitizeCaptureTitle(summary.slice(0, 80) || "Catatan MalamIn"),
    tags: [],
    deadline: null,
    start_at: null,
    end_at: null,
    estimate_minutes: null,
    priority: "medium",
    notes: summary.slice(0, 500),
    assumptions: [],
    steps: [],
    clarification_questions: [],
    provider: providerFromUnifiedResult(result, selection)
  };
}

function parseStoredOverrides(json: string | undefined): AiParameterOverrides {
  if (!json) return {};
  try {
    return aiParameterOverridesSchema.parse(JSON.parse(json));
  } catch {
    return {};
  }
}

/**
 * Maps the stored AI selection row to the shape the unified harness resolves
 * stream parameters from, so Manual mode/overrides actually reach the model
 * call instead of silently falling back to Auto defaults.
 */
export function harnessSelectionFromRow(row: AiSelectionRow) {
  return {
    provider: row.provider,
    model: row.model,
    mode: row.mode,
    overrides: parseStoredOverrides(row.overrides_json)
  };
}

function parseWeeklyWindows(json: string): DigestWeeklyWindow[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) => {
      if (entry === null || typeof entry !== "object") return [];
      const { day, start, end } = entry as { day?: unknown; start?: unknown; end?: unknown };
      if (typeof day !== "number" || !Number.isInteger(day) || day < 0 || day > 6) return [];
      if (typeof start !== "string" || typeof end !== "string" || !start || !end) return [];
      return [{ day, start, end }];
    });
  } catch {
    return [];
  }
}

/**
 * Builds the workspace/profile snapshot the unified harness needs from the
 * account's calendar, active plan, and availability. Shared with the Chat route.
 */
export function buildUnifiedTurnContext(
  db: Database,
  accountId: string,
  nowIso: string
): { profile?: DigestProfile; workspace: UnifiedWorkspaceSnapshot; contextVersion: number } {
  const snapshot = buildWorkspaceSnapshot(db, accountId, nowIso);
  const availability = getAvailability(db, accountId);
  const horizon = getScheduleHorizonRange(
    nowIso,
    snapshot.today.timezone,
    DEFAULT_SCHEDULE_HORIZON_DAYS
  );
  const activeCommitments = listActiveCommitmentsInRange(
    db,
    accountId,
    horizon.startIso,
    horizon.endIso
  ).map(toCommitment);
  const weeklyWindows = availability ? parseWeeklyWindows(availability.weekly_windows) : [];
  return {
    ...(availability
      ? {
          profile: {
            sleep_start: availability.sleep_start,
            sleep_end: availability.sleep_end,
            ...(availability.focus_start ? { focus_start: availability.focus_start } : {}),
            ...(availability.focus_end ? { focus_end: availability.focus_end } : {}),
            ...(availability.preferred_session_minutes
              ? { preferred_session_minutes: availability.preferred_session_minutes }
              : {}),
            ...(availability.preferred_break_minutes
              ? { preferred_break_minutes: availability.preferred_break_minutes }
              : {}),
            ...(weeklyWindows.length > 0 ? { weekly_windows: weeklyWindows } : {})
          }
        }
      : {}),
    workspace: {
      // Keep commitments in `events` as well so the existing event-edit tools
      // (upsert_event/manage_schedule with event_id) can still resolve them;
      // the harness deduplicates the two views for digest and tool output.
      events: activeCommitments.map((commitment) => ({
        id: commitment.id,
        title: commitment.title,
        start_at: commitment.start_at,
        end_at: commitment.end_at,
        kind: commitment.block_kind === "flexible" ? "flexible" : "fixed"
      })),
      sessions: (snapshot.active_plan_revision?.sessions ?? []).map((session) => ({
        id: session.id,
        title: session.title,
        start_at: session.start_at,
        end_at: session.end_at
      })),
      commitments: activeCommitments.map((commitment) => ({
        id: commitment.id,
        title: commitment.title,
        start_at: commitment.start_at,
        end_at: commitment.end_at,
        block_kind: commitment.block_kind === "flexible" ? "flexible" : "fixed"
      }))
    },
    contextVersion: getPlanningContextVersion(db, accountId)
  };
}

function answerLines(answers: Record<string, string>): string {
  const entries = Object.entries(answers).filter(([, value]) => value.trim().length > 0);
  if (entries.length === 0) return "Pengguna tidak mengisi jawaban tambahan.";
  return entries.map(([questionId, value]) => `- ${questionId}: ${value.trim()}`).join("\n");
}

/**
 * Maps one harness auto-applied change to the proposal payload convention
 * understood by `applyUnifiedProposalIds` (see services/unified-apply.ts).
 */
export function unifiedAppliedChangeProposal(change: UnifiedAppliedChange): {
  actionType: "schedule_direct_block" | "update_commitment" | "cancel_commitment" | "archive_task";
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  diff: AssistantProposalDiffItem[];
} {
  const payload =
    change.action === "added" && change.after
      ? {
          candidate: {
            title: change.after.title,
            start_at: change.after.start_at,
            end_at: change.after.end_at,
            kind: change.after.kind,
            ...(change.after.notes ? { reason: change.after.notes } : {})
          }
        }
      : change.action === "updated" && change.after
        ? {
            event_id: change.before?.id ?? change.event_id,
            before: change.before,
            after: change.after
          }
        : {
            target: "event",
            target_id: change.event_id,
            action: change.action === "removed" ? "cancel" : "archive",
            before: change.before,
            after: change.after
          };
  return {
    actionType:
      change.action === "added"
        ? "schedule_direct_block"
        : change.action === "updated"
          ? "update_commitment"
          : change.action === "removed"
            ? "cancel_commitment"
            : "archive_task",
    title: change.after?.title ?? change.before?.title ?? "Perubahan jadwal",
    summary:
      change.action === "added"
        ? "Menambahkan blok jadwal."
        : change.action === "updated"
          ? "Memperbarui blok jadwal."
          : "Membatalkan blok jadwal.",
    payload,
    diff: change.after
      ? [
          {
            field: "waktu",
            label: "Waktu",
            before: change.before
              ? `${change.before.start_at} – ${change.before.end_at}`
              : null,
            after: `${change.after.start_at} – ${change.after.end_at}`
          },
          {
            field: "block_kind",
            label: "Jenis blok",
            before: change.before ? (change.before.kind === "fixed" ? "Tetap" : "Fleksibel") : null,
            after: change.after.kind === "fixed" ? "Tetap" : "Fleksibel"
          }
        ]
      : []
  };
}

function responseBody(row: AgentCaptureSessionRow, proposal: StoredProposal | null) {
  const pending = parseAgentCapturePendingQuestions(row) as UnifiedQuestion[];
  return {
    session_id: row.id,
    status: row.status,
    questions: row.status === "waiting_for_user" ? toCaptureQuestions(pending) : [],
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

  type ManagedSseEmitter = SseEmitter & { close: () => void };

  const openSse = (
    request: FastifyRequest,
    reply: FastifyReply
  ): ManagedSseEmitter | null => {
    const stream = (request.query as { stream?: string } | undefined)?.stream === "true";
    if (!stream) return null;
    reply.hijack();
    reply.raw.writeHead(200, { "Content-Type": SSE_CONTENT_TYPE, ...SSE_HEADERS });
    const emitter = createSseEmitter(reply.raw);
    let stopHeartbeat: () => void = () => {};
    function cleanup(): void {
      stopHeartbeat();
      reply.raw.off("close", onClose);
      reply.raw.off("error", onClose);
    }
    function onClose(): void {
      cleanup();
    }
    reply.raw.once("close", onClose);
    reply.raw.once("error", onClose);
    stopHeartbeat = startSseHeartbeat(reply.raw);
    emitter.event("activity", {
      stage: "reading_input",
      label: "Menghubungi asisten AI..."
    });
    return Object.assign(emitter, { close: cleanup });
  };

  const finishSse = (
    sse: ManagedSseEmitter | null,
    reply: FastifyReply,
    outcome: IdempotentOutcome
  ): FastifyReply | null => {
    if (!sse) return null;
    sse.close();
    sse.event("final", outcome.body);
    reply.raw.end();
    return reply;
  };

  const failSse = (
    sse: ManagedSseEmitter | null,
    reply: FastifyReply,
    request: FastifyRequest,
    error: unknown
  ): FastifyReply | null => {
    if (!sse) return null;
    sse.close();
    const appError = error instanceof AppError ? error : null;
    sse.event("error", {
      code: appError?.code ?? "INTERNAL_ERROR",
      message: appError?.message ?? "Permintaan gagal diproses. Coba lagi.",
      retryable: appError?.retryable ?? true,
      requestId: request.requestId
    });
    reply.raw.end();
    return reply;
  };

  const stageUnifiedTurn = (input: {
    request: FastifyRequest;
    accountId: string;
    captureSessionId: string;
    originalText: string;
    result: UnifiedTurnResult;
    previous: UnifiedCaptureState | null;
    selection: { provider: string; model: string };
    contextVersion: number;
    now: string;
    answers?: Record<string, string>;
    round?: number;
    expected?: {
      status?: AgentCaptureSessionRow["status"];
      round?: number;
      commitToken?: string | null;
    };
  }): { proposal: StoredProposal; row: AgentCaptureSessionRow } => {
    const assistantSessionId =
      input.previous?.assistant_session_id ??
      createAssistantSession(db, {
        id: createId("asx"),
        accountId: input.accountId,
        title: `Quick Prompt: ${sanitizeCaptureTitle(input.originalText).slice(0, 60)}`,
        createdAt: input.now,
        updatedAt: input.now
      }).id;
    const primaryProposal = input.result.proposals[input.result.proposals.length - 1];
    const answerText = input.result.status === "completed" ? input.result.text : "";
    const assistantMessage = insertAssistantMessage(db, {
      id: createId("ams"),
      sessionId: assistantSessionId,
      accountId: input.accountId,
      role: "assistant",
      content:
        answerText ||
        primaryProposal?.summary ||
        (input.result.status === "awaiting_user"
          ? "MalamIn menunggu jawabanmu."
          : input.result.status === "failed"
            ? input.result.errorMessage
            : "Perubahan sudah diterapkan."),
      providerStatus:
        input.result.status === "failed"
          ? input.result.reason === "internal_error"
            ? "partial"
            : "unavailable"
          : "used",
      toolsUsed: input.result.diagnostics.tools_used,
      createdAt: input.now
    });

    const proposalIds = input.result.proposals.map(
      (proposal) =>
        insertAssistantProposal(db, {
          id: createId("apr"),
          sessionId: assistantSessionId,
          messageId: assistantMessage.id,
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
        sessionId: assistantSessionId,
        messageId: assistantMessage.id,
        accountId: input.accountId,
        actionType: staged.actionType,
        title: staged.title,
        summary: staged.summary,
        payloadJson: JSON.stringify(staged.payload),
        diff: staged.diff,
        proposalHash: `sha256:${createId("unh")}`,
        expectedContextVersion: input.contextVersion,
        status: "pending",
        createdAt: input.now
      }).id;
    });

    const applyReceipt =
      appliedProposalIds.length > 0
        ? applyUnifiedProposalIds(db, {
            accountId: input.accountId,
            proposalIds: appliedProposalIds,
            request: input.request,
            now: input.now
          })
        : null;

    if (input.result.status !== "failed") {
      updateAssistantSessionHarnessState(db, {
        accountId: input.accountId,
        sessionId: assistantSessionId,
        messages: sanitizeAgentMessages(input.result.messages),
        updatedAt: input.now
      });
    }

    for (const previousId of input.previous?.proposal_ids ?? []) {
      if (proposalIds.includes(previousId)) continue;
      updateAssistantProposalStatus(db, {
        id: previousId,
        accountId: input.accountId,
        status: "expired",
        appliedResourceId: null,
        decidedAt: input.now
      });
    }

    const unified: UnifiedCaptureState = {
      unified: true,
      assistant_session_id: assistantSessionId,
      assistant_message_id: assistantMessage.id,
      proposal_ids: proposalIds,
      applied_proposal_ids: appliedProposalIds,
      proposals: input.result.proposals,
      receipts: input.result.receipts,
      applied_changes: input.result.applied_changes,
      text: answerText
    };
    const legacyView: StoredProposal = primaryProposal
      ? { ...toLegacyUnifiedProposal(primaryProposal, input.result, input.selection), unified }
      : {
          ...emptyUnifiedProposal(
            input.result,
            input.selection,
            answerText || "Membutuhkan jawaban"
          ),
          unified
        };
    const status: AgentCaptureSessionRow["status"] =
      input.result.status === "awaiting_user"
        ? "waiting_for_user"
        : input.result.status === "failed"
          ? "failed"
          : proposalIds.length > 0
            ? "waiting_for_confirmation"
            : "completed";
    const row = requireUpdatedSession(
      updateAgentCaptureSession(db, {
        accountId: input.accountId,
        sessionId: input.captureSessionId,
        status,
        ...(input.answers !== undefined ? { answers: input.answers } : {}),
        ...(input.round !== undefined ? { round: input.round } : {}),
        ...(input.expected?.status !== undefined
          ? { expectedStatus: input.expected.status }
          : {}),
        ...(input.expected?.round !== undefined
          ? { expectedRound: input.expected.round }
          : {}),
        ...(input.expected?.commitToken !== undefined
          ? { expectedCommitToken: input.expected.commitToken }
          : {}),
        proposal: legacyView,
        ...(input.result.status !== "failed"
          ? { messages: sanitizeAgentMessages(input.result.messages) }
          : {}),
        pendingToolCallId:
          input.result.status === "awaiting_user" ? input.result.pending_tool_call_id : null,
        pendingToolName: input.result.status === "awaiting_user" ? "ask_user" : null,
        pendingQuestions:
          input.result.status === "awaiting_user" ? input.result.questions : null,
        proposalIds,
        receipt: applyReceipt?.receipt ?? {
          receipts: input.result.receipts,
          applied_changes: input.result.applied_changes
        },
        ...(input.result.status === "completed"
          ? {
              result: {
                text: answerText,
                receipts: input.result.receipts,
                applied_changes: input.result.applied_changes,
                ...(applyReceipt ? { receipt: applyReceipt.receipt } : {})
              }
            }
          : {}),
        error:
          input.result.status === "failed"
            ? { code: input.result.errorCode, message: input.result.errorMessage }
            : null,
        updatedAt: input.now
      })
    );
    return { proposal: legacyView, row };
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

      const sse = openSse(request, reply);
      let outcome: IdempotentOutcome;
      try {
        outcome = await executeIdempotentAsync(
          db,
          request,
          {
            method: "POST",
            path: "/v1/agent/capture-sessions",
            payload: input,
            required: true
          },
          async () => {
            const nowIso = clock().toISOString().replace(/\.\d{3}Z$/, "Z");
            const runtime = await resolveRuntime(auth.accountId);

            const context = buildUnifiedTurnContext(db, auth.accountId, nowIso);
            const created = createAgentCaptureSession(db, {
              accountId: auth.accountId,
              status: "waiting_for_user",
              originalText: input.text,
              timezone: input.timezone,
              createdAt: nowIso
            });
            let result: UnifiedTurnResult;
            try {
              result = await runUnifiedTurn({
                ai,
                model: runtime.model,
                mode: "quick",
                content: input.text,
                timezone: input.timezone,
                nowIso,
                workspace: context.workspace,
                limits,
                sessionId: created.id,
                contextVersion: context.contextVersion,
                selection: harnessSelectionFromRow(runtime.selection),
                store: createMemoryTurnStore(),
                log: request.log,
                ...(context.profile ? { profile: context.profile } : {}),
                ...(sse ? { emit: sse } : {})
              });
            } catch (error) {
              updateAgentCaptureSession(db, {
                accountId: auth.accountId,
                sessionId: created.id,
                status: "failed",
                error: {
                  code: "provider_error",
                  message:
                    error instanceof Error
                      ? error.message.slice(0, 300)
                      : "Provider AI gagal memproses permintaan."
                },
                updatedAt: clock().toISOString()
              });
              throw error;
            }
            return {
              commit: () => {
                const staged = stageUnifiedTurn({
                  request,
                  accountId: auth.accountId,
                  captureSessionId: created.id,
                  originalText: input.text,
                  result,
                  previous: null,
                  selection: runtime.selection,
                  contextVersion: context.contextVersion,
                  now: clock().toISOString().replace(/\.\d{3}Z$/, "Z")
                });
                recordAudit(db, request, {
                  action: "capture.unified",
                  resourceType: "capture",
                  resourceId: staged.row.id,
                  statusCode: 200,
                  details: {
                    intent: "unified",
                    provider: runtime.selection.provider,
                    model: runtime.selection.model,
                    tools_used: result.diagnostics.tools_used,
                    blocked_tools: result.diagnostics.blocked_tools,
                    proposal_ids: staged.proposal.unified?.proposal_ids ?? [],
                    receipts: result.receipts.length,
                    provider_status: staged.proposal.provider.status
                  }
                });
                return { statusCode: 200, body: responseBody(staged.row, staged.proposal) };
              }
            };
          }
        );
      } catch (error) {
        const handled = failSse(sse, reply, request, error);
        if (handled) return handled;
        throw error;
      } finally {
        sse?.close();
      }
      return finishSse(sse, reply, outcome) ?? sendOutcome(reply, outcome);
    }
  );

  app.post(
    "/v1/agent/capture-sessions/:sessionId/answers",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.capture)] },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { sessionId: string };
      const input = answerAgentCaptureSchema.parse(request.body);
      const sse = openSse(request, reply);
      let outcome: IdempotentOutcome;
      try {
        outcome = await executeIdempotentAsync(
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
            const previousProposal = parseStoredProposal(row);
            const previous = isUnifiedStoredProposal(previousProposal)
              ? previousProposal.unified
              : null;
            const mergedAnswers = { ...parseAgentCaptureAnswers(row), ...input.answers };

            if (!row.pending_tool_call_id) {
              throw new AppError(
                409,
                "CONSTRAINT_VIOLATION",
                "Sesi ini tidak punya pertanyaan yang menunggu jawaban. Mulai capture baru."
              );
            }
            const nowIso = clock().toISOString().replace(/\.\d{3}Z$/, "Z");
            const { selection, model } = await resolveRuntime(auth.accountId);
            const context = buildUnifiedTurnContext(db, auth.accountId, nowIso);
            const result = await resumeUnifiedTurn({
              ai,
              model,
              mode: "quick",
              answer: answerLines(input.answers),
              timezone: row.timezone,
              nowIso,
              workspace: context.workspace,
              limits,
              sessionId: row.id,
              contextVersion: context.contextVersion,
              selection: harnessSelectionFromRow(selection),
              snapshot: {
                messages: parseAgentCaptureMessages(row) as AgentMessage[],
                pending_tool_call_id: row.pending_tool_call_id,
                pending_tool_name: row.pending_tool_name ?? "ask_user",
                pending_questions: parseAgentCapturePendingQuestions(row) as UnifiedQuestion[]
              },
              log: request.log,
              ...(context.profile ? { profile: context.profile } : {}),
              ...(sse ? { emit: sse } : {})
            });
            return {
              commit: () => {
                const staged = stageUnifiedTurn({
                  request,
                  accountId: auth.accountId,
                  captureSessionId: row.id,
                  originalText: row.original_text,
                  result,
                  previous,
                  selection,
                  contextVersion: context.contextVersion,
                  now: clock().toISOString().replace(/\.\d{3}Z$/, "Z"),
                  answers: mergedAnswers,
                  round: row.round + 1,
                  expected: { status: "waiting_for_user", round: row.round }
                });
                return { statusCode: 200, body: responseBody(staged.row, staged.proposal) };
              }
            };
          }
        );
      } catch (error) {
        const handled = failSse(sse, reply, request, error);
        if (handled) return handled;
        throw error;
      } finally {
        sse?.close();
      }
      return finishSse(sse, reply, outcome) ?? sendOutcome(reply, outcome);
    }
  );

  app.post(
    "/v1/agent/capture-sessions/:sessionId/confirm",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.capture)] },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { sessionId: string };
      const input = confirmAgentCaptureSchema.parse(request.body);
      const sse = openSse(request, reply);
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

            if (!isUnifiedStoredProposal(proposal)) {
              throw new AppError(
                409,
                "CONSTRAINT_VIOLATION",
                "Sesi capture lama tidak didukung lagi. Mulai capture baru."
              );
            }
            const unified = proposal.unified;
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
                      updatedAt: clock().toISOString()
                    })
                  );
                  return { statusCode: 200, body: responseBody(rejected, proposal) };
                }
              };
            }
            return {
              commit: () =>
                withTransaction(db, () => {
                  const now = clock().toISOString().replace(/\.\d{3}Z$/, "Z");
                  const applied = applyUnifiedProposalIds(db, {
                    accountId: auth.accountId,
                    proposalIds: unified.proposal_ids,
                    request,
                    now
                  });
                  const pendingRaw = applied.receipt.pending_proposals;
                  const pendingIds = Array.isArray(pendingRaw)
                    ? pendingRaw.flatMap((item) => {
                        if (item === null || typeof item !== "object" || !("proposal_id" in item)) {
                          return [];
                        }
                        return typeof item.proposal_id === "string" ? [item.proposal_id] : [];
                      })
                    : [];
                  const remainingIds = unified.proposal_ids.filter((id) =>
                    pendingIds.includes(id)
                  );
                  const completed = requireUpdatedSession(
                    updateAgentCaptureSession(db, {
                      accountId: auth.accountId,
                      sessionId: row.id,
                      status:
                        remainingIds.length > 0 ? "waiting_for_confirmation" : "completed",
                      result: {
                        receipt: applied.receipt,
                        applied_proposal_ids: applied.appliedProposalIds
                      },
                      proposalIds: remainingIds,
                      receipt: applied.receipt,
                      error: null,
                      expectedStatus: "waiting_for_confirmation",
                      expectedRound: row.round,
                      updatedAt: now
                    })
                  );
                  recordAudit(db, request, {
                    action: "capture.unified.confirm",
                    resourceType: "capture",
                    resourceId: row.id,
                    statusCode: 200,
                    details: {
                      applied_proposal_ids: applied.appliedProposalIds,
                      receipt: applied.receipt
                    }
                  });
                  return { statusCode: 200, body: responseBody(completed, proposal) };
                })
            };
          }
        );
        return finishSse(sse, reply, outcome) ?? sendOutcome(reply, outcome);
      } catch (error) {
        const handled = failSse(sse, reply, request, error);
        if (handled) return handled;
        throw error;
      } finally {
        sse?.close();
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
      const sse = openSse(request, reply);
      let outcome: IdempotentOutcome;
      try {
        outcome = await executeIdempotentAsync(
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
            if (row.round >= limits.maxClarificationRounds) {
              throw new AppError(409, "CONSTRAINT_VIOLATION", "Batas klarifikasi tercapai. Mulai capture baru.");
            }
            const previousProposal = parseStoredProposal(row);
            const previous = isUnifiedStoredProposal(previousProposal)
              ? previousProposal.unified
              : null;
            const { selection, model } = await resolveRuntime(auth.accountId);
            if (!previous) {
              throw new AppError(
                409,
                "CONSTRAINT_VIOLATION",
                "Sesi capture lama tidak didukung lagi. Mulai capture baru."
              );
            }
            const nowIso = clock().toISOString().replace(/\.\d{3}Z$/, "Z");
            const context = buildUnifiedTurnContext(db, auth.accountId, nowIso);
            const result = await runUnifiedTurn({
              ai,
              model,
              mode: "quick",
              content: input.instruction,
              timezone: row.timezone,
              nowIso,
              workspace: context.workspace,
              limits,
              sessionId: row.id,
              contextVersion: context.contextVersion,
              selection: harnessSelectionFromRow(selection),
              history: parseAgentCaptureMessages(row) as AgentMessage[],
              store: createMemoryTurnStore(),
              log: request.log,
              ...(context.profile ? { profile: context.profile } : {}),
              ...(sse ? { emit: sse } : {})
            });
            return {
              commit: () => {
                const staged = stageUnifiedTurn({
                  request,
                  accountId: auth.accountId,
                  captureSessionId: row.id,
                  originalText: row.original_text,
                  result,
                  previous,
                  selection,
                  contextVersion: context.contextVersion,
                  now: clock().toISOString().replace(/\.\d{3}Z$/, "Z"),
                  round: row.round + 1,
                  expected: { status: "waiting_for_confirmation", round: row.round }
                });
                return { statusCode: 200, body: responseBody(staged.row, staged.proposal) };
              }
            };
          }
        );
      } catch (error) {
        const handled = failSse(sse, reply, request, error);
        if (handled) return handled;
        throw error;
      } finally {
        sse?.close();
      }
      return finishSse(sse, reply, outcome) ?? sendOutcome(reply, outcome);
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
          const carriedProposalIds: string[] = [];
          updateAssistantSessionHarnessState(db, {
            accountId: auth.accountId,
            sessionId: session.id,
            messages: parseAgentCaptureMessages(row),
            pendingToolCallId: row.pending_tool_call_id,
            pendingToolName: row.pending_tool_name,
            pendingQuestions: parseAgentCapturePendingQuestions(row),
            updatedAt: createdAt
          });
          const carriedMessageId = createId("ams");
          let carried = 0;
          for (const proposalId of parseAgentCaptureProposalIds(row)) {
            const original = getAssistantProposal(db, auth.accountId, proposalId);
            if (!original || original.status !== "pending") continue;
            if (carried === 0) {
              insertAssistantMessage(db, {
                id: carriedMessageId,
                sessionId: session.id,
                accountId: auth.accountId,
                role: "assistant",
                content: "Usulan aktif dibawa dari Quick Prompt.",
                providerStatus: "not_used",
                toolsUsed: [],
                createdAt: new Date(Date.parse(createdAt) + 2).toISOString()
              });
            }
            const copy = insertAssistantProposal(db, {
              id: createId("apr"),
              sessionId: session.id,
              messageId: carriedMessageId,
              accountId: auth.accountId,
              actionType: original.action_type,
              title: original.title,
              summary: original.summary,
              payloadJson: original.payload_json,
              diff: JSON.parse(original.diff_json) as AssistantProposalDiffItem[],
              proposalHash: original.proposal_hash,
              expectedContextVersion: original.expected_context_version,
              status: "pending",
              createdAt: new Date(Date.parse(createdAt) + 3 + carried).toISOString()
            });
            carriedProposalIds.push(copy.id);
            carried += 1;
          }
          recordAudit(db, request, {
            action: "capture.escalate",
            resourceType: "assistant_session",
            resourceId: session.id,
            statusCode: 201,
            details: {
              proposal_ids: carriedProposalIds,
              pending_tool_call_id: row.pending_tool_call_id
            }
          });
          return {
            statusCode: 201,
            body: {
              assistant_session_id: session.id,
              title: session.title,
              proposal_ids: carriedProposalIds,
              pending_tool_call_id: row.pending_tool_call_id
            }
          };
        }
      );
      return sendOutcome(reply, outcome);
    }
  );
}

