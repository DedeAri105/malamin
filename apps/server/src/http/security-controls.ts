import type { FastifyReply, FastifyRequest } from "fastify";
import { invalidRequest, rateLimited } from "@malamin/core";
import { isAllowedHost, isAllowedOrigin } from "../lib/network";

export type RequestAllowlist = {
  allowedHosts: Set<string>;
  allowedOrigins: Set<string>;
};

export function enforceAllowedRequest(request: FastifyRequest, allowlist: RequestAllowlist): void {
  if (!isAllowedHost(request.headers.host, allowlist.allowedHosts)) {
    throw invalidRequest("Host tidak diizinkan untuk server ini.");
  }

  const origin = request.headers.origin;
  if (origin === undefined) return;
  if (
    typeof origin !== "string" ||
    !isAllowedOrigin(origin, allowlist.allowedHosts, allowlist.allowedOrigins)
  ) {
    throw invalidRequest("Origin tidak diizinkan.");
  }
}

type RateLimitRule = {
  max: number;
  windowMs: number;
};

export type RateLimitHandler = (
  request: FastifyRequest,
  reply: FastifyReply
) => Promise<void>;

export type RateLimit = ((rule: RateLimitRule) => RateLimitHandler) & {
  /**
   * Clears the counter for the caller's IP on the current route after an
   * authenticated success, so a legitimate user reopening the app is never
   * throttled by their own earlier successful sign-ins. Other routes keep
   * their counters: a login must not lift the AI, capture, or assistant limits.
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

const bucketKey = (request: FastifyRequest): string =>
  `${request.routeOptions.url ?? request.url}|${request.ip}`;

export function createRateLimiter(): RateLimit {
  const buckets = new Map<string, Bucket>();

  // Expired buckets are otherwise never touched again and leak memory for every
  // distinct route/IP pair. Sweep lazily once the map grows, keeping each request O(1).
  const pruneExpired = (now: number): void => {
    if (buckets.size < 1024) return;
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  };

  const limit = (rule: RateLimitRule): RateLimitHandler =>
    async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const now = Date.now();
      pruneExpired(now);

      const key = bucketKey(request);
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
    buckets.delete(bucketKey(request));
  };

  return Object.assign(limit, { resetForRequest });
}
