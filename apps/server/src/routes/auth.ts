import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  authRequired,
  authStatusResponseSchema,
  constraintViolation,
  createId,
  isValidIanaZone,
  loginSchema,
  registerSchema,
  sessionResponseSchema,
  validationFailed
} from "@malamin/core";
import { nowIso, withTransaction } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { deviceMetadata, hashPin, verifyPin } from "../http/security";
import { clearSessionCookie, setSessionCookie } from "../http/session-cookie";
import { AUTH_RATE_LIMITS, type RateLimit } from "../http/security-controls";
import { buildSession, sessionResponse } from "../lib/sessions";
import {
  countUsers,
  getUserByDisplayName,
  getUserById,
  insertSession,
  insertUser,
  revokeSession,
  toAccount
} from "../repositories/accounts";
import { insertDefaultArea } from "../repositories/areas";

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    requireAuth: preHandlerHookHandler;
    rateLimit: RateLimit;
    secureCookies: boolean;
  }
): void {
  const { db, requireAuth, rateLimit, secureCookies } = deps;

  app.get("/v1/auth/status", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return reply.send(
      authStatusResponseSchema.parse({ account_exists: countUsers(db) > 0 })
    );
  });

  app.post(
    "/v1/auth/register",
    { preHandler: rateLimit(AUTH_RATE_LIMITS.register) },
    async (request, reply) => {
      const input = registerSchema.parse(request.body);
      if (!isValidIanaZone(input.timezone)) {
        throw validationFailed("Timezone IANA tidak valid.", { field: "timezone" });
      }

      const pinHash = await hashPin(input.pin);
      const createdAt = nowIso();
      const metadata = deviceMetadata(request);

      const result = withTransaction(db, () => {
        if (countUsers(db) > 0) {
          throw constraintViolation("Akun lokal sudah ada. Masuk menggunakan PIN.", {
            reason: "account_exists"
          });
        }

        const user = {
          id: createId("usr"),
          display_name: input.display_name,
          pin_hash: pinHash,
          timezone: input.timezone,
          onboarding_completed: 0,
          version: 1,
          created_at: createdAt,
          updated_at: createdAt
        };
        insertUser(db, user);

        insertDefaultArea(db, {
          id: createId("area"),
          accountId: user.id,
          createdAt
        });

        const session = buildSession(user.id, metadata.deviceName, metadata.platform, createdAt);
        insertSession(db, session.row);

        const account = toAccount(user);
        recordAudit(db, request, {
          action: "auth.register",
          resourceType: "account",
          resourceId: user.id,
          statusCode: 201
        });

        return sessionResponse(session.token, session.row, account);
      });

      reply.header("Cache-Control", "no-store");
      setSessionCookie(reply, result.token, result.expires_at, secureCookies);
      return reply.code(201).send(sessionResponseSchema.parse(result));
    }
  );

  app.post(
    "/v1/auth/sessions",
    { preHandler: rateLimit(AUTH_RATE_LIMITS.session) },
    async (request, reply) => {
      const input = loginSchema.parse(request.body);
      const user = getUserByDisplayName(db, input.display_name);
      const valid = user !== null && (await verifyPin(input.pin, user.pin_hash));
      if (!valid || !user) {
        throw authRequired("Nama atau PIN salah.");
      }

      const createdAt = nowIso();
      const metadata = deviceMetadata(request);

      const result = withTransaction(db, () => {
        const fresh = getUserById(db, user.id);
        if (!fresh) throw authRequired("Nama atau PIN salah.");

        const session = buildSession(fresh.id, metadata.deviceName, metadata.platform, createdAt);
        insertSession(db, session.row);

        const account = toAccount(fresh);
        recordAudit(db, request, {
          action: "auth.session.create",
          resourceType: "session",
          resourceId: session.row.id,
          statusCode: 201
        });

        return sessionResponse(session.token, session.row, account);
      });

      reply.header("Cache-Control", "no-store");
      rateLimit.resetForRequest(request);
      setSessionCookie(reply, result.token, result.expires_at, secureCookies);
      return reply.code(201).send(sessionResponseSchema.parse(result));
    }
  );

  app.delete(
    "/v1/auth/sessions/current",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const revokedAt = nowIso();

      withTransaction(db, () => {
        revokeSession(db, auth.sessionId, revokedAt);
        recordAudit(db, request, {
          action: "auth.session.revoke",
          resourceType: "session",
          resourceId: auth.sessionId,
          statusCode: 204
        });
      });

      clearSessionCookie(reply, secureCookies);
      return reply.code(204).send();
    }
  );
}
