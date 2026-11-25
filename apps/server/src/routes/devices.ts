import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  authRequired,
  deviceSessionListSchema,
  notFound,
  pairDeviceSchema,
  sessionResponseSchema
} from "@malamin/core";
import { nowIso, withTransaction } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { deviceMetadata, verifyPin } from "../http/security";
import { AUTH_RATE_LIMITS, type RateLimit } from "../http/security-controls";
import { buildSession, sessionResponse } from "../lib/sessions";
import {
  getSessionForAccount,
  getUserByDisplayName,
  insertSession,
  listSessions,
  revokeSession,
  toAccount
} from "../repositories/accounts";

export function registerDeviceRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler; rateLimit: RateLimit }
): void {
  const { db, requireAuth, rateLimit } = deps;

  app.get("/v1/devices", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const items = listSessions(db, auth.accountId).map((row) => ({
      id: row.id,
      device_name: row.device_name,
      platform: row.platform,
      is_current: row.id === auth.sessionId,
      created_at: row.created_at,
      last_used_at: row.last_used_at,
      expires_at: row.expires_at,
      revoked_at: row.revoked_at
    }));

    return deviceSessionListSchema.parse({ items });
  });

  app.post(
    "/v1/devices/pair",
    { preHandler: rateLimit(AUTH_RATE_LIMITS.devicePair) },
    async (request, reply) => {
      const input = pairDeviceSchema.parse(request.body);
      const user = getUserByDisplayName(db, input.display_name);
      const valid = user !== null && (await verifyPin(input.pin, user.pin_hash));
      if (!valid || !user) throw authRequired("Nama atau PIN salah.");

      const createdAt = nowIso();
      const metadata = deviceMetadata(request);
      const deviceName = input.device_name || metadata.deviceName;

      const result = withTransaction(db, () => {
        const session = buildSession(user.id, deviceName, metadata.platform, createdAt);
        insertSession(db, session.row);
        recordAudit(db, request, {
          action: "device.pair",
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

  app.delete("/v1/devices/:deviceSessionId", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { deviceSessionId: string };
    const row = getSessionForAccount(db, auth.accountId, params.deviceSessionId);
    if (!row) throw notFound("Device session tidak ditemukan.");

    if (row.revoked_at === null) {
      withTransaction(db, () => {
        revokeSession(db, row.id, nowIso());
        recordAudit(db, request, {
          action: "device.revoke",
          resourceType: "session",
          resourceId: row.id,
          statusCode: 204
        });
      });
    }

    return reply.code(204).send();
  });
}
