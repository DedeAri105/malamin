import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  clampPageLimit,
  DEFAULT_PAGE_LIMIT,
  notFound,
  taskListQuerySchema,
  taskSchema
} from "@malamin/core";
import { authOf } from "../http/context";
import { resourceEtag } from "../http/etag";
import { toPage } from "../http/pagination";
import { getTask, listTasks, toTask } from "../repositories/drafts";

export function registerTaskRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler }
): void {
  const { db, requireAuth } = deps;

  app.get("/v1/tasks", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const query = taskListQuerySchema.parse(request.query ?? {});
    const limit = clampPageLimit(query.limit ?? DEFAULT_PAGE_LIMIT);
    const rows = listTasks(db, auth.accountId, {
      status: query.status,
      areaId: query.area_id,
      deadlineFrom: query.deadline_from,
      deadlineTo: query.deadline_to,
      limit,
      cursor: query.cursor
    });
    const page = toPage(rows, limit, (row) => ({ created_at: row.created_at, id: row.id }));

    return {
      items: page.items.map(toTask),
      next_cursor: page.next_cursor,
      has_more: page.has_more
    };
  });

  app.get("/v1/tasks/:id", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { id: string };
    const row = getTask(db, auth.accountId, params.id);
    if (!row) throw notFound("Task tidak ditemukan.");

    reply.header("ETag", resourceEtag(row.version));
    return taskSchema.parse(toTask(row));
  });
}
