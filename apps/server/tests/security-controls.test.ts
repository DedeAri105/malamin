import type { FastifyReply, FastifyRequest } from "fastify";
import { describe, expect, it } from "vitest";
import { createRateLimiter } from "../src/http/security-controls";

function request(routeUrl: string, ip: string): FastifyRequest {
  return { routeOptions: { url: routeUrl }, url: routeUrl, ip } as unknown as FastifyRequest;
}

function reply(): FastifyReply {
  const fake = {
    header() {
      return fake;
    }
  };
  return fake as unknown as FastifyReply;
}

describe("rate limit reset", () => {
  it("clears only the current route bucket for the caller's IP", async () => {
    const limiter = createRateLimiter();
    const loginLimit = limiter({ max: 1, windowMs: 60_000 });
    const captureLimit = limiter({ max: 1, windowMs: 60_000 });
    const login = request("/v1/auth/sessions", "10.0.0.1");
    const capture = request("/v1/agent/capture-sessions", "10.0.0.1");

    await loginLimit(login, reply());
    await captureLimit(capture, reply());

    limiter.resetForRequest(login);

    await expect(loginLimit(login, reply())).resolves.toBeUndefined();
    await expect(captureLimit(capture, reply())).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("keeps buckets for the same route on other IPs", async () => {
    const limiter = createRateLimiter();
    const loginLimit = limiter({ max: 1, windowMs: 60_000 });
    const first = request("/v1/auth/sessions", "10.0.0.1");
    const second = request("/v1/auth/sessions", "10.0.0.2");

    await loginLimit(first, reply());
    await loginLimit(second, reply());
    limiter.resetForRequest(first);

    await expect(loginLimit(first, reply())).resolves.toBeUndefined();
    await expect(loginLimit(second, reply())).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
});
