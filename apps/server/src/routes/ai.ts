import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  aiModelsQuerySchema,
  aiModelsResponseSchema,
  aiProviderCredentialStatusSchema,
  aiProvidersResponseSchema,
  aiSelectionSchema,
  aiStatusResponseSchema,
  deleteAiCredentialResponseSchema,
  notFound,
  putAiCredentialRequestSchema,
  validationFailed
} from "@malamin/core";
import type { AiRuntime } from "../ai/catalog";
import { AI_RATE_LIMITS } from "../config";
import { nowIso } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { executeIdempotent, executeIdempotentAsync } from "../http/idempotency";
import { sendOutcome } from "../http/respond";
import type { RateLimit } from "../http/security-controls";
import { getAiSelection, upsertAiSelection } from "../repositories/ai";

export function registerAiRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    requireAuth: preHandlerHookHandler;
    rateLimit: RateLimit;
    ai: AiRuntime;
  }
): void {
  const { db, requireAuth, rateLimit, ai } = deps;

  app.get("/v1/ai/status", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    reply.header("Cache-Control", "no-store");
    const providers = await ai.listConfiguredCredentials();
    const selectionRow = getAiSelection(db, auth.accountId);
    const selection = selectionRow
      ? { provider: selectionRow.provider, model: selectionRow.model }
      : null;

    return aiStatusResponseSchema.parse({ providers, selection });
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

          const statusBody = aiProviderCredentialStatusSchema.parse({
            provider: providerId,
            type: "api_key",
            configured: true
          });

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

          const body = deleteAiCredentialResponseSchema.parse({
            provider: providerId,
            configured: false
          });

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

          upsertAiSelection(db, {
            account_id: auth.accountId,
            provider: input.provider,
            model: input.model,
            updated_at: nowIso()
          });

          recordAudit(db, request, {
            action: "ai.selection.set",
            resourceType: "ai_selection",
            resourceId: auth.accountId,
            statusCode: 200,
            details: { provider: input.provider, model: input.model }
          });

          return {
            statusCode: 200,
            body: aiSelectionSchema.parse({
              provider: input.provider,
              model: input.model
            })
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );
}
