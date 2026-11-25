import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from "fastify";
import { invalidRequest, rateLimited } from "@malamin/core";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function hostnameOf(host: string): string | null {
  const trimmed = host.trim().toLowerCase();
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    if (end === -1) return null;
    return trimmed.slice(0, end + 1);
  }
  const colon = trimmed.lastIndexOf(":");
  return colon === -1 ? trimmed : trimmed.slice(0, colon);
}

function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  const hostname = hostnameOf(host);
  return hostname !== null && LOOPBACK_HOSTS.has(hostname);
}

export function enforceLocalRequest(request: FastifyRequest): void {
  if (!isLoopbackHost(request.headers.host)) {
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
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw invalidRequest("Origin tidak diizinkan untuk server lokal.");
  }
}

type RateLimitRule = {
  max: number;
  windowMs: number;
};

export type RateLimit = (rule: RateLimitRule) => preHandlerHookHandler;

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

  return (rule) =>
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
}
