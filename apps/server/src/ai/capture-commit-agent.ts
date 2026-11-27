import type { Database } from "bun:sqlite";
import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { CaptureResponse } from "@malamin/core";
import { AppError } from "@malamin/core";
import { MALAMIN_AI_IDENTITY, type AiRuntime } from "./catalog";
import { makeToolResult } from "./agent-helpers";
import type { AgentLimits } from "../config";
import type { AgentCaptureProposal } from "../services/capture-commit";
import { commitAgentCaptureProposal } from "../services/capture-commit";
import type { recordAudit } from "../http/audit";

export async function runCaptureCommitAgent(input: {
  db: Database;
  ai: AiRuntime;
  model: Model<Api>;
  sessionId: string;
  limits: AgentLimits;
  request: Parameters<typeof recordAudit>[1];
  accountId: string;
  proposal: AgentCaptureProposal;
  providerStatus: "used" | "partial";
  providerError: { code: string; message: string } | null;
  provider: string | null;
  modelName: string | null;
  toolsUsed: string[];
  blockedTools: string[];
  estimatedCostUsd: number;
  thinkingChars: number;
}): Promise<{ ok: true; response: CaptureResponse } | { ok: false; message: string; code?: string }> {
  let committed: CaptureResponse | null = null;
  const commitState: { failure: { code: string; message: string } | null } = { failure: null };

  const commitTool: AgentTool = {
    name: "commit_capture_plan",
    label: "Simpan kegiatan",
    description:
      "Simpan rencana capture yang sudah disetujui pengguna ke Kalender dan daftar kegiatan. Panggil hanya setelah pengguna menyetujui.",
    parameters: {
      type: "object",
      properties: {
        approved: {
          type: "boolean",
          description: "Set true karena pengguna sudah menyetujui rencana ini."
        }
      },
      required: ["approved"],
      additionalProperties: false
    },
    async execute() {
      if (committed) {
        return makeToolResult({ status: "already_committed" }, input.limits.maxToolOutputChars);
      }
      let response: CaptureResponse;
      try {
        response = commitAgentCaptureProposal({
          db: input.db,
          request: input.request,
          accountId: input.accountId,
          proposal: input.proposal,
          providerStatus: input.providerStatus,
          providerError: input.providerError,
          provider: input.provider,
          model: input.modelName,
          toolsUsed: input.toolsUsed,
          blockedTools: input.blockedTools,
          estimatedCostUsd: input.estimatedCostUsd,
          thinkingChars: input.thinkingChars
        });
      } catch (error) {
        commitState.failure = {
          code: error instanceof AppError ? error.code : "STORAGE_FAILURE",
          message: error instanceof Error ? error.message : "Gagal menyimpan kegiatan."
        };
        return makeToolResult(
          { status: "rejected", code: commitState.failure.code, message: commitState.failure.message },
          input.limits.maxToolOutputChars
        );
      }
      committed = response;
      return makeToolResult(
        {
          status: "committed",
          draft_id: committed.draft?.id ?? null,
          title: committed.draft?.title ?? null,
          commitment_id: committed.applied_commitment?.id ?? null
        },
        input.limits.maxToolOutputChars
      );
    }
  };

  const agent = new Agent({
    initialState: {
      systemPrompt:
        "Kamu adalah agen MalamIn. Pengguna sudah menyetujui rencana capture. Tugasmu hanya memanggil tool commit_capture_plan dengan approved=true. Jangan mengubah isi rencana, jangan menjelaskan, dan jangan menjawab dengan teks saja.",
      model: input.model,
      thinkingLevel: input.model.reasoning ? "low" : "off",
      tools: [commitTool]
    },
    toolExecution: "sequential",
    finishTurn: () => (committed || commitState.failure ? { action: "end" } : undefined),
    streamFn: (model, context, options) =>
      input.ai.models.streamSimple(model, context, {
        ...options,
        sessionId: input.sessionId,
        identity: MALAMIN_AI_IDENTITY,
        maxTokens: input.limits.maxOutputTokens
      })
  });

  const timeout = setTimeout(() => agent.abort(), input.limits.timeoutMs);
  const maxAttempts = 3;
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      await agent.prompt(
        attempt === 1
          ? `Pengguna menyetujui rencana capture berikut:\n${JSON.stringify(input.proposal)}\n\nPanggil commit_capture_plan dengan approved=true.`
          : "Tool commit_capture_plan belum dipanggil. Jangan menjawab dengan teks. Panggil commit_capture_plan dengan approved=true sekarang."
      );
      if (committed || commitState.failure) break;
    }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Agent gagal menyimpan kegiatan."
    };
  } finally {
    clearTimeout(timeout);
  }

  if (commitState.failure) {
    return { ok: false, message: commitState.failure.message, code: commitState.failure.code };
  }
  if (!committed) {
    return {
      ok: false,
      message: `Agent tidak memanggil commit_capture_plan setelah ${maxAttempts} percobaan.`
    };
  }
  return { ok: true, response: committed };
}
