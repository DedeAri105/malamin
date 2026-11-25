import type { FastifyReply, FastifyRequest } from "fastify";
import { authRequired } from "@malamin/core";

export type AuthContext = {
  accountId: string;
  sessionId: string;
};

declare module "fastify" {
  interface FastifyRequest {
    requestId: string;
    startedAt: number;
    auth: AuthContext | null;
  }
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

export function generateRequestId(): string {
  return `req_${crypto.randomUUID().replaceAll("-", "")}`;
}

export function resolveRequestId(value: unknown): string {
  if (typeof value === "string" && REQUEST_ID_PATTERN.test(value)) return value;
  return generateRequestId();
}

export function initializeRequestContext(request: FastifyRequest, reply: FastifyReply): void {
  const requestId = resolveRequestId(request.headers["x-request-id"]);
  request.requestId = requestId;
  request.startedAt = Date.now();
  request.auth = null;
  reply.header("X-Request-Id", requestId);
}

export function authOf(request: FastifyRequest): AuthContext {
  if (!request.auth) throw authRequired();
  return request.auth;
}
