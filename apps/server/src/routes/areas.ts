import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  areaListQuerySchema,
  areaSchema,
  clampPageLimit,
  constraintViolation,
  createAreaSchema,
  createId,
  DEFAULT_PAGE_LIMIT,
  DEFAULT_PLANNING_DEFAULTS,
  notFound,
  updateAreaSchema,
  type AreaStatus,
  type AreaType,
  type PlanningDefaults
} from "@malamin/core";
import { nowIso } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { requireIfMatch, resourceEtag } from "../http/etag";
import { executeIdempotent } from "../http/idempotency";
import { toPage } from "../http/pagination";
import { sendOutcome } from "../http/respond";
import {
  countOtherActiveAreas,
  getArea,
  insertArea,
  listAreas,
  promoteOldestActiveArea,
  toArea,
  updateArea
} from "../repositories/areas";

export function registerAreaRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler }
): void {
  const { db, requireAuth } = deps;

  app.get("/v1/areas", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const query = areaListQuerySchema.parse(request.query ?? {});
    const limit = clampPageLimit(query.limit ?? DEFAULT_PAGE_LIMIT);
    const rows = listAreas(db, auth.accountId, {
      status: query.status,
      limit,
      cursor: query.cursor
    });
    const page = toPage(rows, limit, (row) => ({ created_at: row.created_at, id: row.id }));

    return {
      items: page.items.map(toArea),
      next_cursor: page.next_cursor,
      has_more: page.has_more
    };
  });

  app.post("/v1/areas", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const input = createAreaSchema.parse(request.body);

    const outcome = executeIdempotent(
      db,
      request,
      { method: "POST", path: "/v1/areas", payload: input, required: true },
      () => {
        const createdAt = nowIso();
        const row = insertArea(db, {
          id: createId("area"),
          accountId: auth.accountId,
          type: input.type,
          displayName: input.display_name,
          planningDefaults: input.planning_defaults ?? DEFAULT_PLANNING_DEFAULTS,
          isDefault: false,
          createdAt
        });

        recordAudit(db, request, {
          action: "area.create",
          resourceType: "area",
          resourceId: row.id,
          statusCode: 201
        });

        return {
          statusCode: 201,
          body: areaSchema.parse(toArea(row)),
          headers: { ETag: resourceEtag(row.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });

  app.patch("/v1/areas/:id", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { id: string };
    const input = updateAreaSchema.parse(request.body);

    const outcome = executeIdempotent(
      db,
      request,
      { method: "PATCH", path: `/v1/areas/${params.id}`, payload: input, required: true },
      () => {
        const row = getArea(db, auth.accountId, params.id);
        if (!row) throw notFound("Area tidak ditemukan.");
        requireIfMatch(request, row.version);

        const updated = updateArea(db, {
          id: row.id,
          type: input.type ?? (row.type as AreaType),
          displayName: input.display_name ?? row.display_name,
          planningDefaults:
            input.planning_defaults ?? (toArea(row).planning_defaults as PlanningDefaults),
          status: row.status as AreaStatus,
          isDefault: row.is_default === 1,
          version: row.version + 1,
          updatedAt: nowIso()
        });

        recordAudit(db, request, {
          action: "area.update",
          resourceType: "area",
          resourceId: row.id,
          statusCode: 200
        });

        return {
          statusCode: 200,
          body: areaSchema.parse(toArea(updated)),
          headers: { ETag: resourceEtag(updated.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });

  app.post("/v1/areas/:id/archive", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { id: string };

    const outcome = executeIdempotent(
      db,
      request,
      {
        method: "POST",
        path: `/v1/areas/${params.id}/archive`,
        payload: {},
        required: true
      },
      () => {
        const row = getArea(db, auth.accountId, params.id);
        if (!row) throw notFound("Area tidak ditemukan.");
        requireIfMatch(request, row.version);

        if (row.status === "archived") {
          throw constraintViolation("Area sudah diarsipkan.", { status: row.status });
        }
        if (row.is_default === 1 && countOtherActiveAreas(db, auth.accountId, row.id) === 0) {
          throw constraintViolation(
            "Area default tidak bisa diarsipkan sampai ada Area aktif lain.",
            { area_id: row.id }
          );
        }

        const updatedAt = nowIso();
        const archived = updateArea(db, {
          id: row.id,
          type: row.type as AreaType,
          displayName: row.display_name,
          planningDefaults: toArea(row).planning_defaults,
          status: "archived",
          isDefault: false,
          version: row.version + 1,
          updatedAt
        });

        if (row.is_default === 1) {
          promoteOldestActiveArea(db, auth.accountId, row.id, updatedAt);
        }

        recordAudit(db, request, {
          action: "area.archive",
          resourceType: "area",
          resourceId: row.id,
          statusCode: 200
        });

        return {
          statusCode: 200,
          body: areaSchema.parse(toArea(archived)),
          headers: { ETag: resourceEtag(archived.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });
}
