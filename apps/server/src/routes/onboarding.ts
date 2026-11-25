import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import { accountSchema, notFound } from "@malamin/core";
import { nowIso } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { requireIfMatch, resourceEtag } from "../http/etag";
import { executeIdempotent } from "../http/idempotency";
import { sendOutcome } from "../http/respond";
import { getUserById, setOnboardingCompleted, toAccount } from "../repositories/accounts";

export function registerOnboardingRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler }
): void {
  const { db, requireAuth } = deps;

  for (const [action, completed] of [
    ["complete", true],
    ["restart", false]
  ] as const) {
    app.post(
      `/v1/onboarding/${action}`,
      { preHandler: requireAuth },
      async (request, reply) => {
        const auth = authOf(request);
        const path = `/v1/onboarding/${action}`;

        const outcome = executeIdempotent(
          db,
          request,
          { method: "POST", path, payload: {}, required: true },
          () => {
            const existing = getUserById(db, auth.accountId);
            if (!existing) throw notFound("Akun tidak ditemukan.");
            requireIfMatch(request, existing.version);
            const row = setOnboardingCompleted(db, auth.accountId, completed, nowIso());
            if (!row) throw notFound("Akun tidak ditemukan.");

            recordAudit(db, request, {
              action: `onboarding.${action}`,
              resourceType: "account",
              resourceId: auth.accountId,
              statusCode: 200
            });

            return {
              statusCode: 200,
              body: accountSchema.parse(toAccount(row)),
              headers: { ETag: resourceEtag(row.version) }
            };
          }
        );

        return sendOutcome(reply, outcome);
      }
    );
  }
}
