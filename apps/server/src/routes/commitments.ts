import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  clampPageLimit,
  commitmentListQuerySchema,
  commitmentSchema,
  constraintViolation,
  createCommitmentSchema,
  createId,
  DEFAULT_PAGE_LIMIT,
  isEndAfterStart,
  notFound,
  updateCommitmentSchema,
  validationFailed
} from "@malamin/core";
import { nowIso } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { requireIfMatch, resourceEtag } from "../http/etag";
import { executeIdempotent } from "../http/idempotency";
import { toPage } from "../http/pagination";
import { sendOutcome } from "../http/respond";
import { bumpPlanningContextVersion } from "../repositories/planning";
import {
  getCommitment,
  insertCommitment,
  listCommitments,
  toCommitment,
  updateCommitmentRow
} from "../repositories/routine";

export function registerCommitmentRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler }
): void {
  const { db, requireAuth } = deps;

  app.get("/v1/commitments", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const query = commitmentListQuerySchema.parse(request.query ?? {});
    const limit = clampPageLimit(query.limit ?? DEFAULT_PAGE_LIMIT);
    const rows = listCommitments(db, auth.accountId, {
      status: query.status,
      limit,
      cursor: query.cursor
    });
    const page = toPage(rows, limit, (row) => ({ start_at: row.start_at, id: row.id }));

    return {
      items: page.items.map(toCommitment),
      next_cursor: page.next_cursor,
      has_more: page.has_more
    };
  });

  app.post("/v1/commitments", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const input = createCommitmentSchema.parse(request.body);

    const outcome = executeIdempotent(
      db,
      request,
      { method: "POST", path: "/v1/commitments", payload: input, required: true },
      () => {
        const createdAt = nowIso();
        const row = insertCommitment(db, {
          id: createId("cmt"),
          accountId: auth.accountId,
          title: input.title,
          startAt: input.start_at,
          endAt: input.end_at,
          source: input.source ?? "manual",
          createdAt
        });

        bumpPlanningContextVersion(db, auth.accountId, createdAt);

        recordAudit(db, request, {
          action: "commitment.create",
          resourceType: "commitment",
          resourceId: row.id,
          statusCode: 201
        });

        return {
          statusCode: 201,
          body: commitmentSchema.parse(toCommitment(row)),
          headers: { ETag: resourceEtag(row.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });

  app.patch("/v1/commitments/:id", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { id: string };
    const input = updateCommitmentSchema.parse(request.body);

    const outcome = executeIdempotent(
      db,
      request,
      {
        method: "PATCH",
        path: `/v1/commitments/${params.id}`,
        payload: input,
        required: true
      },
      () => {
        const row = getCommitment(db, auth.accountId, params.id);
        if (!row) throw notFound("Commitment tidak ditemukan.");
        requireIfMatch(request, row.version);

        if (row.status === "cancelled") {
          throw constraintViolation("Commitment yang sudah dibatalkan tidak bisa diubah.", {
            status: row.status
          });
        }

        const startAt = input.start_at ?? row.start_at;
        const endAt = input.end_at ?? row.end_at;
        if (!isEndAfterStart(startAt, endAt)) {
          throw validationFailed("end_at harus setelah start_at.", { field: "end_at" });
        }

        const updatedAt = nowIso();
        const updated = updateCommitmentRow(db, {
          id: row.id,
          accountId: row.account_id,
          title: input.title ?? row.title,
          startAt,
          endAt,
          status: "active",
          version: row.version + 1,
          updatedAt
        });

        bumpPlanningContextVersion(db, auth.accountId, updatedAt);

        recordAudit(db, request, {
          action: "commitment.update",
          resourceType: "commitment",
          resourceId: row.id,
          statusCode: 200
        });

        return {
          statusCode: 200,
          body: commitmentSchema.parse(toCommitment(updated)),
          headers: { ETag: resourceEtag(updated.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });

  app.post("/v1/commitments/:id/cancel", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { id: string };

    const outcome = executeIdempotent(
      db,
      request,
      {
        method: "POST",
        path: `/v1/commitments/${params.id}/cancel`,
        payload: {},
        required: true
      },
      () => {
        const row = getCommitment(db, auth.accountId, params.id);
        if (!row) throw notFound("Commitment tidak ditemukan.");
        requireIfMatch(request, row.version);

        if (row.status === "cancelled") {
          throw constraintViolation("Commitment sudah dibatalkan.", { status: row.status });
        }

        const updatedAt = nowIso();
        const updated = updateCommitmentRow(db, {
          id: row.id,
          accountId: row.account_id,
          title: row.title,
          startAt: row.start_at,
          endAt: row.end_at,
          status: "cancelled",
          version: row.version + 1,
          updatedAt
        });

        bumpPlanningContextVersion(db, auth.accountId, updatedAt);

        recordAudit(db, request, {
          action: "commitment.cancel",
          resourceType: "commitment",
          resourceId: row.id,
          statusCode: 200
        });

        return {
          statusCode: 200,
          body: commitmentSchema.parse(toCommitment(updated)),
          headers: { ETag: resourceEtag(updated.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });
}
