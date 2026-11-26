import type { Database } from "bun:sqlite";
import type { FastifyRequest } from "fastify";
import { createId } from "@malamin/core";
import { redactRecord } from "../ai/redaction";
import { nowIso } from "../db";
import { insertAuditEvent } from "../repositories/platform";

export function recordAudit(
  db: Database,
  request: FastifyRequest,
  input: {
    action: string;
    resourceType: string;
    resourceId?: string | null;
    statusCode: number;
    errorCode?: string | null;
    details?: Record<string, unknown>;
    extraSecrets?: readonly string[];
  }
): string {
  const id = createId("aud");
  const redactedDetails = redactRecord(input.details ?? {}, input.extraSecrets ?? []);
  insertAuditEvent(db, {
    id,
    request_id: request.requestId,
    account_id: request.auth?.accountId ?? null,
    action: input.action,
    resource_type: input.resourceType,
    resource_id: input.resourceId ?? null,
    method: request.method,
    path: request.url.split("?")[0] ?? request.url,
    status_code: input.statusCode,
    error_code: input.errorCode ?? null,
    details: JSON.stringify(redactedDetails),
    duration_ms: Math.max(0, Date.now() - request.startedAt),
    created_at: nowIso()
  });
  return id;
}
