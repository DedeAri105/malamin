import type { Database } from "bun:sqlite";
import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from "fastify";
import {
  AppError,
  authRequired,
  createPairingTokenResponseSchema,
  exchangePairingTokenRequestSchema,
  sessionResponseSchema
} from "@malamin/core";
import { nowIso, withTransaction } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { deviceMetadata } from "../http/security";
import { AUTH_RATE_LIMITS, type RateLimit } from "../http/security-controls";
import { buildSession, sessionResponse } from "../lib/sessions";
import { getUserById, insertSession, toAccount } from "../repositories/accounts";
import { consumePairingToken, createPairingToken, deleteExpiredPairingTokens } from "../repositories/pairing";

/** Pairing tokens are short-lived because they are typed/transferred by hand. */
export const PAIRING_TOKEN_TTL_MS = 5 * 60 * 1000;

function pairingPublicOrigin(request: FastifyRequest): string {
  const rawProto = request.headers["x-forwarded-proto"];
  const forwardedProto = (Array.isArray(rawProto) ? rawProto[0] : rawProto)
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const protocol =
    forwardedProto === "https" || forwardedProto === "http"
      ? forwardedProto
      : request.protocol;
  return `${protocol}://${request.host}`;
}

export function registerPairingRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler; rateLimit: RateLimit }
): void {
  const { db, requireAuth, rateLimit } = deps;

  app.post(
    "/v1/auth/pairing-tokens",
    { preHandler: [requireAuth, rateLimit(AUTH_RATE_LIMITS.devicePair)] },
    async (request, reply) => {
      const auth = authOf(request);
      const createdAt = nowIso();
      deleteExpiredPairingTokens(db, createdAt);
      const { token, expiresAt } = createPairingToken(db, {
        accountId: auth.accountId,
        ttlMs: PAIRING_TOKEN_TTL_MS,
        now: createdAt
      });

      recordAudit(db, request, {
        action: "auth.pairing.token.create",
        resourceType: "pairing_token",
        resourceId: auth.accountId,
        statusCode: 200,
        details: { expires_at: expiresAt }
      });

      reply.header("Cache-Control", "no-store");
      return createPairingTokenResponseSchema.parse({
        token,
        expires_at: expiresAt,
        pairing_url_hint: `${pairingPublicOrigin(request)}/v1/auth/pair`
      });
    }
  );

  app.post(
    "/v1/auth/pair",
    { preHandler: rateLimit(AUTH_RATE_LIMITS.devicePair) },
    async (request, reply) => {
      const input = exchangePairingTokenRequestSchema.parse(request.body);
      const createdAt = nowIso();
      const metadata = deviceMetadata(request);
      const deviceName = input.device_name ?? metadata.deviceName;

      const result = withTransaction(db, () => {
        const consumed = consumePairingToken(db, { token: input.token, now: createdAt });
        if (!consumed.ok) {
          if (consumed.reason === "expired") {
            throw new AppError(
              410,
              "NOT_FOUND",
              "Token pairing sudah kedaluwarsa. Buat token baru dari perangkat yang sudah masuk."
            );
          }
          throw authRequired("Token pairing tidak valid atau sudah dipakai.");
        }

        const user = getUserById(db, consumed.accountId);
        if (!user) throw authRequired("Akun untuk token pairing tidak ditemukan.");

        const session = buildSession(user.id, deviceName, metadata.platform, createdAt);
        insertSession(db, session.row);

        recordAudit(db, request, {
          action: "auth.pairing.exchange",
          resourceType: "session",
          resourceId: session.row.id,
          statusCode: 201
        });

        return sessionResponse(session.token, session.row, toAccount(user));
      });

      reply.header("Cache-Control", "no-store");
      return reply.code(201).send(sessionResponseSchema.parse(result));
    }
  );
}
