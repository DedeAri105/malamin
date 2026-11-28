import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from "fastify";
import { invalidRequest, rateLimited } from "@malamin/core";
import { isAllowedLocalHost } from "../lib/network";

export function enforceLocalRequest(
  request: FastifyRequest,
  allowedHosts: Set<string>
): void {
  if (!isAllowedLocalHost(request.headers.host, allowedHosts)) {
    throw invalidRequest("Host tidak diizinkan untuk server lokal.");
  }

  const origin = request.headers.origin;
  if (origin === undefined) return;
  if (typeof origin !== "string" || origin === "null") {
    throw invalidRequest("Origin tidak diizinkan.");
  }

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw invalidRequest("Origin tidak valid.");
  }
  if (!isAllowedLocalHost(parsed.host, allowedHosts)) {
    throw invalidRequest("Origin tidak diizinkan untuk server lokal.");
  }
}


type RateLimitRule = {
  max: number;
  windowMs: number;
};

export type RateLimit = ((rule: RateLimitRule) => preHandlerHookHandler) & {
  /**
   * Clears the counters for the caller's IP after an authenticated success, so a legitimate
   * user reopening the app is never throttled by their own earlier successful sign-ins.
   */
  resetForRequest: (request: FastifyRequest) => void;
};

type Bucket = {
  count: number;
  resetAt: number;
};

export const AUTH_RATE_LIMITS = {
  register: { max: 5, windowMs: 15 * 60 * 1000 },
  session: { max: 10, windowMs: 15 * 60 * 1000 },
  devicePair: { max: 10, windowMs: 15 * 60 * 1000 }
} satisfies Record<string, RateLimitRule>;

export function createRateLimiter(): RateLimit {
  const buckets = new Map<string, Bucket>();

  const limit = (rule: RateLimitRule): preHandlerHookHandler =>
    async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const now = Date.now();

      const key = `${request.routeOptions.url ?? request.url}|${request.ip}`;
      const bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        buckets.set(key, { count: 1, resetAt: now + rule.windowMs });
        return;
      }

      if (bucket.count >= rule.max) {
        reply.header("Retry-After", String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
        throw rateLimited();
      }
      bucket.count += 1;
    };

  const resetForRequest = (request: FastifyRequest): void => {
    const suffix = `|${request.ip}`;
    for (const key of [...buckets.keys()]) {
      if (key.endsWith(suffix)) buckets.delete(key);
    }
  };

  return Object.assign(limit, { resetForRequest });
}
