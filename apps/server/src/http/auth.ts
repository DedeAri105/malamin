import type { Database } from "bun:sqlite";
import type { FastifyRequest, preHandlerHookHandler } from "fastify";
import { authRequired, sessionExpired } from "@malamin/core";
import { findSessionByTokenHash, getUserById, touchSession } from "../repositories/accounts";
import { sha256Hex } from "./security";
import { isCrossSiteRequest, readSessionCookie } from "./session-cookie";

const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
const BEARER_PATTERN = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/;

export function createRequireAuth(db: Database): preHandlerHookHandler {
  return async (request: FastifyRequest): Promise<void> => {
    const header = request.headers.authorization;
    const bearer = typeof header === "string" ? BEARER_PATTERN.exec(header) : null;

    let token: string | null = null;
    let fromCookie = false;
    if (bearer) {
      token = bearer[1] as string;
    } else {
      const cookieToken = readSessionCookie(request);
      if (cookieToken) {
        token = cookieToken;
        fromCookie = true;
      }
    }
    if (!token) throw authRequired();

    if (
      fromCookie &&
      request.method !== "GET" &&
      request.method !== "HEAD" &&
      request.method !== "OPTIONS" &&
      isCrossSiteRequest(request)
    ) {
      throw authRequired("Permintaan lintas situs ditolak. Muat ulang aplikasi.");
    }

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
