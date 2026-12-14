import type { Database } from "bun:sqlite";
import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  authRequired,
  authStatusResponseSchema,
  changePinRequestSchema,
  constraintViolation,
  createId,
  isValidIanaZone,
  loginSchema,
  registerSchema,
  resetAccountRequestSchema,
  resetAccountResponseSchema,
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
  deleteAllAccountData,
  getUserByDisplayName,
  getUserById,
  insertSession,
  insertUser,
  revokeSession,
  toAccount,
  updateUserPinHash
} from "../repositories/accounts";
import { insertDefaultArea } from "../repositories/areas";

/**
 * Directories that can hold this app's BYOK credential files. Mirrors the
 * defaults in app.ts (`MALAMIN_CREDENTIALS_DIR`, otherwise a
 * `.malamin-credentials` folder next to the database file); an explicitly
 * configured directory from the caller wins. Contents are never read here.
 */
function credentialDirectories(db: Database, configuredDir?: string): string[] {
  const dirs = new Set<string>();
  if (configuredDir) dirs.add(configuredDir);
  const envDir = process.env.MALAMIN_CREDENTIALS_DIR;
  if (envDir) dirs.add(envDir);
  // bun:sqlite exposes the database filename at runtime but its types do not.
  const dbWithFilename = db as Database & { filename?: string };
  const filename = dbWithFilename.filename;
  if (filename && filename !== ":memory:") {
    dirs.add(join(dirname(filename), ".malamin-credentials"));
  }
  return [...dirs];
}

/**
 * Account reset removes the one local account, so every file in the dedicated
 * credential directory (`<provider>.cred.json`, in-flight `.tmp` writes, and
 * any verification metadata files) must go. File contents are never read.
 */
function deleteAllCredentialFiles(db: Database, configuredDir?: string): void {
  for (const dir of credentialDirectories(db, configuredDir)) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      unlinkSync(join(dir, entry.name));
    }
  }
}

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    requireAuth: preHandlerHookHandler;
    rateLimit: RateLimit;
    secureCookies: boolean;
    credentialsDir?: string;
  }
): void {
  const { db, requireAuth, rateLimit, secureCookies, credentialsDir } = deps;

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

  app.post(
    "/v1/auth/change-pin",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const input = changePinRequestSchema.parse(request.body);

      const user = getUserById(db, auth.accountId);
      if (!user || !(await verifyPin(input.current_pin, user.pin_hash))) {
        throw authRequired("PIN saat ini salah.");
      }

      const pinHash = await hashPin(input.new_pin);
      const updatedAt = nowIso();

      withTransaction(db, () => {
        const fresh = getUserById(db, auth.accountId);
        if (!fresh) throw authRequired("PIN saat ini salah.");
        updateUserPinHash(db, fresh.id, pinHash, updatedAt);
        recordAudit(db, request, {
          action: "auth.pin.change",
          resourceType: "account",
          resourceId: fresh.id,
          statusCode: 204
        });
      });

      reply.header("Cache-Control", "no-store");
      return reply.code(204).send();
    }
  );

  app.post(
    "/v1/auth/reset-account",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const input = resetAccountRequestSchema.parse(request.body);

      const user = getUserById(db, auth.accountId);
      if (!user || !(await verifyPin(input.pin, user.pin_hash))) {
        throw authRequired("PIN salah.");
      }

      // FK enforcement must be toggled outside the transaction (the pragma is
      // a no-op inside one); the block below is fully synchronous, so no other
      // request can interleave on this connection while it is off.
      db.exec("PRAGMA foreign_keys = OFF");
      try {
        withTransaction(db, () => {
          const fresh = getUserById(db, auth.accountId);
          if (!fresh) throw authRequired("PIN salah.");
          deleteAllAccountData(db, fresh.id);
        });
      } finally {
        db.exec("PRAGMA foreign_keys = ON");
      }

      deleteAllCredentialFiles(db, credentialsDir);

      reply.header("Cache-Control", "no-store");
      clearSessionCookie(reply, secureCookies);
      return reply.send(resetAccountResponseSchema.parse({ reset: true }));
    }
  );
}
