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
  type AiErrorCategory,
  type AiParameterOverrides,
} from "@malamin/core";
import { createAiSessionId, CUSTOM_OPENAI_PROVIDER_ID, MALAMIN_AI_IDENTITY, type AiRuntime } from "../ai/catalog";
import {
  classifyAiErrorCategory,
  connectionStatusForCategory,
  testConnectionMaxTokens
} from "../ai/agent-helpers";
import { CREDENTIAL_BASE_URL_ENV_KEY, getCredentialBaseUrl } from "../ai/credential-store";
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

  app.get("/v1/ai/models", { preHandler: requireAuth }, async (request, reply) => {
    const query = aiModelsQuerySchema.parse(request.query ?? {});
    const rawQuery = (request.query ?? {}) as Record<string, unknown>;
    const refresh =
      rawQuery["refresh"] === "true" || rawQuery["refresh"] === "1" || rawQuery["refresh"] === true;
    if (!ai.hasProvider(query.provider)) {
      throw notFound(`Provider AI '${query.provider}' tidak ditemukan di katalog.`);
    }
    reply.header("Cache-Control", "no-store");
    if (ai.getLiveModels) {
      const live = await ai.getLiveModels(query.provider, { refresh });
      return aiModelsResponseSchema.parse({
        provider: query.provider,
        models: live.models,
        source: live.source,
        fetched_at: live.fetched_at,
        ...(live.warning ? { warning: live.warning } : {})
      });
    }
    return aiModelsResponseSchema.parse({
      provider: query.provider,
      models: ai.listModels(query.provider)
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
          const startedAt = performance.now();
          let status: "connected" | "rate_limited" | "auth" | "model_access_disabled" | "model_unavailable" | "timeout" | "provider_error" = "connected";
          let category: AiErrorCategory | undefined;
          let message = "Koneksi berhasil. Model merespons permintaan uji.";

          const applyFailure = (failure: unknown, fallbackText: string): void => {
            category = classifyAiErrorCategory(failure);
            const text =
              failure instanceof Error
                ? failure.message
                : typeof failure === "string"
                  ? failure
                  : fallbackText;
            status = connectionStatusForCategory(category, text);
            message =
              category === "auth"
                ? "Provider menolak kredensial yang disimpan."
                : category === "rate_limit"
                  ? "Provider membatasi kuota permintaan."
                  : category === "model"
                    ? "Model tidak ditemukan atau tidak dapat memproses permintaan uji."
                    : category === "network"
                      ? "Provider tidak dapat dijangkau atau tidak merespons tepat waktu."
                      : "Model tidak dapat memproses permintaan uji.";
          };

          try {
            const response = await ai.models.completeSimple(
              model,
              {
                messages: [
                  {
                    role: "user",
                    content: "Balas OK.",
                    timestamp: Date.now()
                  }
                ]
              },
              {
                maxTokens: testConnectionMaxTokens(model),
                sessionId: createAiSessionId(),
                identity: MALAMIN_AI_IDENTITY,
                signal: AbortSignal.timeout(15_000)
              }
            );
            if (response.errorMessage || response.stopReason === "error") {
              applyFailure(
                response.errorMessage ?? "Provider returned an error",
                "Provider returned an error"
              );
            } else if (response.stopReason === "aborted") {
              applyFailure(new Error("Provider timeout"), "Provider timeout");
            }
          } catch (err) {
            applyFailure(err, String(err));
          }

          const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
          const verified = status === "connected";

          if (ai.saveProviderVerification) {
            try {
              await ai.saveProviderVerification(input.provider, {
                verification_status: verified ? "verified" : "failed",
                verified_at: verified ? checkedAt : null,
                last_error_category: verified ? null : (category ?? "app_error"),
                last_latency_ms: latencyMs
              });
            } catch {
              // Verification metadata is best-effort; the diagnostic result
              // above is authoritative for this response.
            }
          }

          const body = aiConnectionTestResponseSchema.parse({
            provider: input.provider,
            model: input.model,
            status,
            ...(category !== undefined ? { category } : {}),
            latency_ms: latencyMs,
            verified,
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
                details: { provider: input.provider, model: input.model, status, category: category ?? null, latency_ms: latencyMs, verified }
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
      const isCustomOpenAi = providerId === CUSTOM_OPENAI_PROVIDER_ID;
      const normalizedBaseUrl = input.base_url?.replace(/\/+$/, "");
      if (normalizedBaseUrl !== undefined && !isCustomOpenAi && input.api_key === undefined) {
        throw validationFailed(
          "base_url hanya tersedia untuk provider Lokal/Custom OpenAI-Compatible.",
          { field: "base_url" }
        );
      }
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
          await ai.credentials.modify(providerId, async (current) => {
            const currentApiKey = current?.type === "api_key" ? current : undefined;
            const nextKey = input.api_key ?? currentApiKey?.key;
            const nextBaseUrl = isCustomOpenAi
              ? (normalizedBaseUrl ?? getCredentialBaseUrl(currentApiKey))
              : undefined;
            return {
              type: "api_key" as const,
              ...(nextKey !== undefined ? { key: nextKey } : {}),
              ...(nextBaseUrl !== undefined
                ? { env: { [CREDENTIAL_BASE_URL_ENV_KEY]: nextBaseUrl } }
                : {})
            };
          });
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
                details: {
                  provider: providerId,
                  type: "api_key",
                  configured: true,
                  base_url_configured: normalizedBaseUrl !== undefined
                },
                extraSecrets: input.api_key ? [input.api_key] : []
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
