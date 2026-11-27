import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  clampPageLimit,
  constraintViolation,
  DEFAULT_PAGE_LIMIT,
  notFound,
  tagsListResponseSchema,
  taskListQuerySchema,
  taskSchema,
  updateTaskSchema,
  type Priority
} from "@malamin/core";
import { nowIso } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { requireIfMatch, resourceEtag } from "../http/etag";
import { executeIdempotent } from "../http/idempotency";
import { toPage } from "../http/pagination";
import { sendOutcome } from "../http/respond";
import { getOrCreateDefaultAreaId } from "../repositories/areas";
import {
  getTask,
  listTags,
  listTasks,
  parseStringArray,
  toTask,
  updateTask,
  type TaskRow
} from "../repositories/drafts";
import {
  bumpPlanningContextVersion,
  cancelActiveRemindersForTask
} from "../repositories/planning";

function planningFieldsChanged(
  row: TaskRow,
  input: { deadline?: string | null; estimate_minutes?: number | null; priority?: Priority }
): boolean {
  return (
    (input.deadline !== undefined && input.deadline !== row.deadline) ||
    (input.estimate_minutes !== undefined && input.estimate_minutes !== row.estimate_minutes) ||
    (input.priority !== undefined && input.priority !== row.priority)
  );
}

export function registerTaskRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler }
): void {
  const { db, requireAuth } = deps;

  app.get("/v1/tags", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const items = listTags(db, auth.accountId, 50);
    return tagsListResponseSchema.parse({ items });
  });

  app.get("/v1/tasks", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const query = taskListQuerySchema.parse(request.query ?? {});
    const limit = clampPageLimit(query.limit ?? DEFAULT_PAGE_LIMIT);
    const rows = listTasks(db, auth.accountId, {
      status: query.status,
      tag: query.tag,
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

  app.patch("/v1/tasks/:id", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { id: string };
    const input = updateTaskSchema.parse(request.body);

    const outcome = executeIdempotent(
      db,
      request,
      { method: "PATCH", path: `/v1/tasks/${params.id}`, payload: input, required: true },
      () => {
        const row = getTask(db, auth.accountId, params.id);
        if (!row) throw notFound("Task tidak ditemukan.");
        requireIfMatch(request, row.version);

        if (row.status === "archived" || row.status === "completed") {
          throw constraintViolation("Kegiatan ini sudah tidak bisa diubah pada statusnya sekarang.", {
            status: row.status
          });
        }

        const defaultAreaId = row.area_id || getOrCreateDefaultAreaId(db, auth.accountId);

        const updated = updateTask(db, {
          id: row.id,
          account_id: row.account_id,
          origin_draft_id: row.origin_draft_id,
          area_id: defaultAreaId,
          tags: input.tags === undefined ? parseStringArray(row.tags) : input.tags,
          commitment_id: row.commitment_id,
          title: input.title ?? row.title,
          deadline: input.deadline === undefined ? row.deadline : input.deadline,
          estimate_minutes:
            input.estimate_minutes === undefined ? row.estimate_minutes : input.estimate_minutes,
          progress: row.progress,
          priority: (input.priority ?? row.priority) as Priority,
          energy_requirement: row.energy_requirement as "low" | "medium" | "high",
          notes: input.notes ?? row.notes,
          source: row.source as "manual" | "capture" | "import",
          status: row.status as "draft" | "scheduled" | "active" | "completed" | "archived",
          version: row.version + 1,
          created_at: row.created_at,
          updated_at: nowIso()
        });

        if (planningFieldsChanged(row, input)) {
          bumpPlanningContextVersion(db, auth.accountId, updated.updated_at);
        }

        recordAudit(db, request, {
          action: "task.update",
          resourceType: "task",
          resourceId: row.id,
          statusCode: 200,
          details: { fields: Object.keys(input) }
        });

        return {
          statusCode: 200,
          body: taskSchema.parse(toTask(updated)),
          headers: { ETag: resourceEtag(updated.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });

  app.post("/v1/tasks/:id/archive", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { id: string };

    const outcome = executeIdempotent(
      db,
      request,
      { method: "POST", path: `/v1/tasks/${params.id}/archive`, payload: {}, required: true },
      () => {
        const row = getTask(db, auth.accountId, params.id);
        if (!row) throw notFound("Task tidak ditemukan.");
        requireIfMatch(request, row.version);
        if (row.status === "archived") {
          throw constraintViolation("Task sudah diarsipkan.", { status: row.status });
        }

        const updatedAt = nowIso();
        const updated = updateTask(db, {
          id: row.id,
          account_id: row.account_id,
          origin_draft_id: row.origin_draft_id,
          area_id: row.area_id,
          tags: parseStringArray(row.tags),
          commitment_id: row.commitment_id,
          title: row.title,
          deadline: row.deadline,
          estimate_minutes: row.estimate_minutes,
          progress: row.progress,
          priority: row.priority as Priority,
          energy_requirement: row.energy_requirement as "low" | "medium" | "high",
          notes: row.notes,
          source: row.source as "manual" | "capture" | "import",
          status: "archived",
          version: row.version + 1,
          created_at: row.created_at,
          updated_at: updatedAt
        });

        cancelActiveRemindersForTask(db, auth.accountId, row.id, updatedAt);
        bumpPlanningContextVersion(db, auth.accountId, updatedAt);

        recordAudit(db, request, {
          action: "task.archive",
          resourceType: "task",
          resourceId: row.id,
          statusCode: 200,
          details: { from_status: row.status }
        });

        return {
          statusCode: 200,
          body: taskSchema.parse(toTask(updated)),
          headers: { ETag: resourceEtag(updated.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });

  app.post("/v1/tasks/:id/complete", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { id: string };

    const outcome = executeIdempotent(
      db,
      request,
      { method: "POST", path: `/v1/tasks/${params.id}/complete`, payload: {}, required: true },
      () => {
        const row = getTask(db, auth.accountId, params.id);
        if (!row) throw notFound("Task tidak ditemukan.");
        requireIfMatch(request, row.version);
        if (row.status === "completed") {
          throw constraintViolation("Task sudah diselesaikan.", { status: row.status });
        }
        if (row.status === "archived") {
          throw constraintViolation("Task yang diarsipkan tidak dapat diselesaikan.", {
            status: row.status
          });
        }

        const updatedAt = nowIso();
        const updated = updateTask(db, {
          id: row.id,
          account_id: row.account_id,
          origin_draft_id: row.origin_draft_id,
          area_id: row.area_id,
          tags: parseStringArray(row.tags),
          commitment_id: row.commitment_id,
          title: row.title,
          deadline: row.deadline,
          estimate_minutes: row.estimate_minutes,
          progress: row.progress,
          priority: row.priority as Priority,
          energy_requirement: row.energy_requirement as "low" | "medium" | "high",
          notes: row.notes,
          source: row.source as "manual" | "capture" | "import",
          status: "completed",
          version: row.version + 1,
          created_at: row.created_at,
          updated_at: updatedAt
        });

        cancelActiveRemindersForTask(db, auth.accountId, row.id, updatedAt);
        bumpPlanningContextVersion(db, auth.accountId, updatedAt);

        recordAudit(db, request, {
          action: "task.complete",
          resourceType: "task",
          resourceId: row.id,
          statusCode: 200,
          details: { from_status: row.status }
        });

        return {
          statusCode: 200,
          body: taskSchema.parse(toTask(updated)),
          headers: { ETag: resourceEtag(updated.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });
}
