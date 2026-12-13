import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  aiModelsQuerySchema,
  aiModelsResponseSchema,
  aiConnectionTestRequestSchema,
  aiConnectionTestResponseSchema,
  aiParameterOverridesSchema,
  aiProviderCredentialStatusSchema,
  aiProvidersResponseSchema,
  aiSelectionSchema,
  aiStatusResponseSchema,
  deleteAiCredentialResponseSchema,
  invalidRequest,
  notFound,
  putAiCredentialRequestSchema,
  validationFailed,
  type AiParameterOverrides
} from "@malamin/core";
import { createAiSessionId, MALAMIN_AI_IDENTITY, type AiRuntime } from "../ai/catalog";
import { classifyProviderError } from "../ai/agent-helpers";
import { resolveStreamParameters } from "../ai/parameter-resolver";
import { AI_RATE_LIMITS, DEFAULT_AGENT_LIMITS, type AgentLimits } from "../config";
import { nowIso } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { executeIdempotent, executeIdempotentAsync } from "../http/idempotency";
import { sendOutcome } from "../http/respond";
import type { RateLimit } from "../http/security-controls";
import { getAiSelection, upsertAiSelection } from "../repositories/ai";

function parseStoredOverrides(json: string | undefined): AiParameterOverrides {
  if (!json) return {};
  try {
    return aiParameterOverridesSchema.parse(JSON.parse(json));
  } catch {
    return {};
  }
}

export function registerAiRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    requireAuth: preHandlerHookHandler;
    rateLimit: RateLimit;
    ai: AiRuntime;
    limits?: AgentLimits;
  }
): void {
  const { db, requireAuth, rateLimit, ai } = deps;
  const agentLimits = deps.limits ?? DEFAULT_AGENT_LIMITS;

  app.get("/v1/ai/status", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    reply.header("Cache-Control", "no-store");
    const providers = await ai.listConfiguredCredentials();
    const selectionRow = getAiSelection(db, auth.accountId);
    const selection = selectionRow
      ? { provider: selectionRow.provider, model: selectionRow.model }
      : null;
    const mode = selectionRow?.mode ?? "auto";
    const overrides = parseStoredOverrides(selectionRow?.overrides_json);
    const parsed = aiStatusResponseSchema.parse({
      providers,
      selection: selection ? { ...selection, mode, overrides } : null
    });
    const selectedModel = selectionRow
      ? ai.getModel(selectionRow.provider, selectionRow.model)
      : undefined;
    const model = {
      reasoning: Boolean(selectedModel?.reasoning),
      contextWindow: selectedModel?.contextWindow
    };
    const limits = { maxOutputTokens: agentLimits.maxOutputTokens };
    const resolvedDefaults = {
      quick: resolveStreamParameters({ model, mode: "quick", limits, selection: { mode, overrides } }),
      chat: resolveStreamParameters({ model, mode: "chat", limits, selection: { mode, overrides } })
    };

    return {
      ...parsed,
      selection: parsed.selection ? { ...parsed.selection, reasoning: model.reasoning } : null,
      mode,
      overrides,
      resolved_defaults: resolvedDefaults
    };
  });

  app.get("/v1/ai/providers", { preHandler: requireAuth }, async () => {
    return aiProvidersResponseSchema.parse({
      providers: ai.listProviders()
    });
  });

  app.get("/v1/ai/models", { preHandler: requireAuth }, async (request) => {
    const query = aiModelsQuerySchema.parse(request.query ?? {});
    const models = ai.listModels(query.provider);
    return aiModelsResponseSchema.parse({
      provider: query.provider,
      models
    });
  });

  app.post(
    "/v1/ai/test-connection",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.capture)] },
    async (request, reply) => {
      const auth = authOf(request);
      const input = aiConnectionTestRequestSchema.parse(request.body);
      if (!ai.hasProvider(input.provider)) {
        throw notFound("Provider AI ini tidak ada di katalog aplikasi. Pilih provider lain di Pengaturan.");
      }
      const model = ai.getModel(input.provider, input.model);
      if (!model) {
        throw notFound("Model AI ini tidak tersedia untuk provider yang dipilih.");
      }
      if (!(await ai.hasConfiguredCredential(input.provider))) {
        throw invalidRequest("Kunci provider belum disimpan. Simpan kunci sebelum menguji koneksi.");
      }

      const outcome = await executeIdempotentAsync(
        db,
        request,
        {
          method: "POST",
          path: "/v1/ai/test-connection",
          payload: input,
          required: true
        },
        async () => {
          const checkedAt = nowIso();
          let status: "connected" | "rate_limited" | "auth" | "model_access_disabled" | "model_unavailable" | "timeout" | "provider_error" = "connected";
          let message = "Koneksi berhasil. Model merespons permintaan uji.";

          try {
            const response = await ai.models.completeSimple(
              model,
              {
                messages: [
                  {
                    role: "user",
                    content: "Reply with OK.",
                    timestamp: Date.now()
                  }
                ]
              },
              {
                maxTokens: 1,
                sessionId: createAiSessionId(),
                identity: MALAMIN_AI_IDENTITY,
                signal: AbortSignal.timeout(15_000)
              }
            );
            if (response.errorMessage || response.stopReason === "error") {
              status = classifyProviderError(response.errorMessage ?? "Provider returned an error");
              message = status === "auth"
                ? "Provider menolak kredensial yang disimpan."
                : status === "rate_limited"
                  ? "Provider membatasi kuota permintaan."
                  : "Model tidak dapat memproses permintaan uji.";
            } else if (response.stopReason === "aborted") {
              status = "timeout";
              message = "Provider tidak merespons tepat waktu.";
            }
          } catch (err) {
            status = classifyProviderError(err instanceof Error ? err.message : String(err));
            message = status === "auth"
              ? "Provider menolak kredensial yang disimpan."
              : status === "rate_limited"
                ? "Provider membatasi kuota permintaan."
                : status === "timeout"
                  ? "Provider tidak merespons tepat waktu."
                  : "Model tidak dapat memproses permintaan uji.";
          }

          const body = aiConnectionTestResponseSchema.parse({
            provider: input.provider,
            model: input.model,
            status,
            message,
            checked_at: checkedAt
          });

          return {
            commit: () => {
              recordAudit(db, request, {
                action: "ai.connection.test",
                resourceType: "ai_provider",
                resourceId: input.provider,
                statusCode: 200,
                details: { provider: input.provider, model: input.model, status }
              });

              return {
                statusCode: 200,
                body,
                headers: { "Cache-Control": "no-store" }
              };
            }
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );

  app.put(
    "/v1/ai/credentials/:provider",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.credentialWrite)] },
    async (request, reply) => {
      const params = request.params as { provider: string };
      const providerId = params.provider.trim();
      if (!ai.hasProvider(providerId)) {
        throw notFound("Provider AI ini tidak ada di katalog aplikasi. Pilih provider lain di Pengaturan.");
      }

      const input = putAiCredentialRequestSchema.parse(request.body);
      const outcome = await executeIdempotentAsync(
        db,
        request,
        {
          method: "PUT",
          path: `/v1/ai/credentials/${providerId}`,
          payload: input,
          required: true
        },
        async () => {
          await ai.credentials.modify(providerId, async () => ({
            type: "api_key",
            key: input.api_key
          }));
          ai.invalidateConfiguredCredential(providerId);

          const statusBody = aiProviderCredentialStatusSchema.parse({
            provider: providerId,
            type: "api_key",
            configured: true
          });

          return {
            commit: () => {
              recordAudit(db, request, {
                action: "ai.credential.set",
                resourceType: "ai_credential",
                resourceId: providerId,
                statusCode: 200,
                details: { provider: providerId, type: "api_key", configured: true },
                extraSecrets: [input.api_key]
              });

              return {
                statusCode: 200,
                body: statusBody,
                headers: { "Cache-Control": "no-store" }
              };
            }
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );

  app.delete(
    "/v1/ai/credentials/:provider",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.credentialWrite)] },
    async (request, reply) => {
      const params = request.params as { provider: string };
      const providerId = params.provider.trim();
      if (!ai.hasProvider(providerId)) {
        throw notFound("Provider AI ini tidak ada di katalog aplikasi. Pilih provider lain di Pengaturan.");
      }

      const outcome = await executeIdempotentAsync(
        db,
        request,
        {
          method: "DELETE",
          path: `/v1/ai/credentials/${providerId}`,
          payload: { provider: providerId },
          required: true
        },
        async () => {
          await ai.credentials.delete(providerId);
          ai.invalidateConfiguredCredential(providerId);

          const body = deleteAiCredentialResponseSchema.parse({
            provider: providerId,
            configured: false
          });

          return {
            commit: () => {
              recordAudit(db, request, {
                action: "ai.credential.delete",
                resourceType: "ai_credential",
                resourceId: providerId,
                statusCode: 200,
                details: { provider: providerId, configured: false }
              });

              return {
                statusCode: 200,
                body,
                headers: { "Cache-Control": "no-store" }
              };
            }
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );

  app.put(
    "/v1/ai/selection",
    { preHandler: [requireAuth, rateLimit(AI_RATE_LIMITS.selectionWrite)] },
    async (request, reply) => {
      const auth = authOf(request);
      const input = aiSelectionSchema.parse(request.body);

      const outcome = executeIdempotent(
        db,
        request,
        {
          method: "PUT",
          path: "/v1/ai/selection",
          payload: input,
          required: true
        },
        () => {
          if (!ai.hasProvider(input.provider)) {
            throw validationFailed("Provider AI ini tidak ada di katalog aplikasi. Pilih provider lain di Pengaturan.", {
              field: "provider"
            });
          }
          const model = ai.getModel(input.provider, input.model);
          if (!model) {
            throw validationFailed(
              `Model '${input.model}' tidak tersedia untuk provider '${input.provider}'.`,
              { field: "model", provider: input.provider }
            );
          }

          const stored = upsertAiSelection(db, {
            account_id: auth.accountId,
            provider: input.provider,
            model: input.model,
            mode: input.mode,
            overrides_json: input.overrides === undefined ? undefined : JSON.stringify(input.overrides),
            updated_at: nowIso()
          });
          const overrides = parseStoredOverrides(stored.overrides_json);

          recordAudit(db, request, {
            action: "ai.selection.set",
            resourceType: "ai_selection",
            resourceId: auth.accountId,
            statusCode: 200,
            details: { provider: input.provider, model: input.model, mode: stored.mode }
          });

          return {
            statusCode: 200,
            body: aiSelectionSchema.parse({
              provider: stored.provider,
              model: stored.model,
              mode: stored.mode,
              ...(Object.keys(overrides).length > 0 ? { overrides } : {})
            })
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );
}
