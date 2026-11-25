import type { Database } from "bun:sqlite";
import type { FastifyRequest, preHandlerHookHandler } from "fastify";
import { authRequired, sessionExpired } from "@malamin/core";
import { findSessionByTokenHash, getUserById, touchSession } from "../repositories/accounts";
import { sha256Hex } from "./security";

const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
const BEARER_PATTERN = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/;

export function createRequireAuth(db: Database): preHandlerHookHandler {
  return async (request: FastifyRequest): Promise<void> => {
    const header = request.headers.authorization;
    if (typeof header !== "string") throw authRequired();

    const match = BEARER_PATTERN.exec(header);
    if (!match) throw authRequired();

    const token = match[1] as string;
    const session = findSessionByTokenHash(db, sha256Hex(token));
    if (!session) throw authRequired();

    const now = Date.now();
    if (session.revoked_at !== null || Date.parse(session.expires_at) <= now) {
      throw sessionExpired();
    }

    const user = getUserById(db, session.account_id);
    if (!user) throw sessionExpired();

    request.auth = { accountId: user.id, sessionId: session.id };

    if (now - Date.parse(session.last_used_at) >= TOUCH_INTERVAL_MS) {
      touchSession(db, session.id, new Date(now).toISOString());
    }
  };
}
