import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  assertTaskDraftStageable,
  assertTaskDraftTransition,
  clampPageLimit,
  constraintViolation,
  createId,
  createTaskDraftSchema,
  DEFAULT_PAGE_LIMIT,
  deriveDraftReadiness,
  notFound,
  taskDraftListQuerySchema,
  taskDraftSchema,
  taskSchema,
  updateTaskDraftSchema,
  validationFailed,
  type Energy,
  type Priority,
  type TaskDraftStatus
} from "@malamin/core";
import { nowIso } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { requireIfMatch, resourceEtag } from "../http/etag";
import { executeIdempotent } from "../http/idempotency";
import { toPage } from "../http/pagination";
import { sendOutcome } from "../http/respond";
import {
  getTaskByOriginDraft,
  getTaskDraft,
  insertTask,
  insertTaskDraft,
  listTaskDrafts,
  toTask,
  toTaskDraft,
  updateTaskDraftRow
} from "../repositories/drafts";
import { getArea, getDefaultActiveArea } from "../repositories/areas";
import { bumpPlanningContextVersion } from "../repositories/planning";
import { getCommitment } from "../repositories/routine";

export function registerTaskDraftRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler }
): void {
  const { db, requireAuth } = deps;

  function assertArea(accountId: string, areaId: string | null): void {
    if (areaId === null) return;
    const area = getArea(db, accountId, areaId);
    if (!area || area.status !== "active") {
      throw validationFailed("Area tidak ditemukan atau sudah diarsipkan.", { field: "area_id" });
    }
  }

  function assertCommitment(accountId: string, commitmentId: string | null): void {
    if (commitmentId === null) return;
    const commitment = getCommitment(db, accountId, commitmentId);
    if (!commitment || commitment.status !== "active") {
      throw validationFailed("Commitment tidak ditemukan atau sudah dibatalkan.", {
        field: "commitment_id"
      });
    }
  }

  app.get("/v1/task-drafts", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const query = taskDraftListQuerySchema.parse(request.query ?? {});
    const limit = clampPageLimit(query.limit ?? DEFAULT_PAGE_LIMIT);
    const rows = listTaskDrafts(db, auth.accountId, {
      status: query.status,
      limit,
      cursor: query.cursor
    });
    const page = toPage(rows, limit, (row) => ({ created_at: row.created_at, id: row.id }));

    return {
      items: page.items.map(toTaskDraft),
      next_cursor: page.next_cursor,
      has_more: page.has_more
    };
  });

  app.post("/v1/task-drafts", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const input = createTaskDraftSchema.parse(request.body);

    const outcome = executeIdempotent(
      db,
      request,
      { method: "POST", path: "/v1/task-drafts", payload: input, required: true },
      () => {
        assertArea(auth.accountId, input.area_id ?? null);
        assertCommitment(auth.accountId, input.commitment_id ?? null);

        const readiness = deriveDraftReadiness({
          area_id: input.area_id ?? null,
          estimate_minutes: input.estimate_minutes ?? null
        });
        const createdAt = nowIso();
        const row = insertTaskDraft(db, {
          id: createId("tdr"),
          account_id: auth.accountId,
          title: input.title,
          area_id: input.area_id ?? null,
          deadline: input.deadline ?? null,
          estimate_minutes: input.estimate_minutes ?? null,
          progress: input.progress ?? 0,
          priority: (input.priority ?? "medium") as Priority,
          energy_requirement: (input.energy_requirement ?? "medium") as Energy,
          commitment_id: input.commitment_id ?? null,
          notes: input.notes ?? "",
          missing_fields: readiness.missing_fields,
          assumed_fields: readiness.assumed_fields,
          source: input.source ?? "manual",
          status: readiness.status,
          staged_task_id: null,
          version: 1,
          created_at: createdAt,
          updated_at: createdAt
        });

        recordAudit(db, request, {
          action: "task_draft.create",
          resourceType: "task_draft",
          resourceId: row.id,
          statusCode: 201
        });

        return {
          statusCode: 201,
          body: taskDraftSchema.parse(toTaskDraft(row)),
          headers: { ETag: resourceEtag(row.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });

  app.get("/v1/task-drafts/:id", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { id: string };
    const row = getTaskDraft(db, auth.accountId, params.id);
    if (!row) throw notFound("TaskDraft tidak ditemukan.");

    reply.header("ETag", resourceEtag(row.version));
    return taskDraftSchema.parse(toTaskDraft(row));
  });

  app.patch("/v1/task-drafts/:id", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { id: string };
    const input = updateTaskDraftSchema.parse(request.body);

    const outcome = executeIdempotent(
      db,
      request,
      { method: "PATCH", path: `/v1/task-drafts/${params.id}`, payload: input, required: true },
      () => {
        const row = getTaskDraft(db, auth.accountId, params.id);
        if (!row) throw notFound("TaskDraft tidak ditemukan.");
        requireIfMatch(request, row.version);

        if (row.status === "staged" || row.status === "discarded") {
          throw constraintViolation("Draft ini sudah tidak bisa diubah lagi. Muat ulang daftar draft.", {
            status: row.status
          });
        }
        if (input.status === "staged") {
          throw constraintViolation("Gunakan endpoint stage untuk mengubah draft menjadi Task.", {
            status: input.status
          });
        }
        if (input.status && input.status !== row.status) {
          assertTaskDraftTransition(row.status as TaskDraftStatus, input.status);
        }

        assertArea(auth.accountId, input.area_id === undefined ? row.area_id : input.area_id);
        assertCommitment(
          auth.accountId,
          input.commitment_id === undefined ? row.commitment_id : input.commitment_id
        );

        const areaId = input.area_id === undefined ? row.area_id : input.area_id;
        const estimate =
          input.estimate_minutes === undefined ? row.estimate_minutes : input.estimate_minutes;
        const readiness = deriveDraftReadiness({
          area_id: areaId,
          estimate_minutes: estimate
        });
        const status = (input.status ??
          (row.status === "ready" || row.status === "incomplete"
            ? readiness.status
            : row.status)) as TaskDraftStatus;

        const updated = updateTaskDraftRow(db, {
          id: row.id,
          account_id: row.account_id,
          title: input.title ?? row.title,
          area_id: areaId,
          deadline: input.deadline === undefined ? row.deadline : input.deadline,
          estimate_minutes: estimate,
          progress: input.progress ?? row.progress,
          priority: (input.priority ?? row.priority) as Priority,
          energy_requirement: (input.energy_requirement ?? row.energy_requirement) as Energy,
          commitment_id:
            input.commitment_id === undefined ? row.commitment_id : input.commitment_id,
          notes: input.notes ?? row.notes,
          missing_fields: readiness.missing_fields,
          assumed_fields: readiness.assumed_fields,
          source: row.source as "manual" | "capture" | "import",
          status,
          staged_task_id: row.staged_task_id,
          version: row.version + 1,
          created_at: row.created_at,
          updated_at: nowIso()
        });

        recordAudit(db, request, {
          action: "task_draft.update",
          resourceType: "task_draft",
          resourceId: row.id,
          statusCode: 200
        });

        return {
          statusCode: 200,
          body: taskDraftSchema.parse(toTaskDraft(updated)),
          headers: { ETag: resourceEtag(updated.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });

  app.post("/v1/task-drafts/:id/stage", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const params = request.params as { id: string };

    const outcome = executeIdempotent(
      db,
      request,
      {
        method: "POST",
        path: `/v1/task-drafts/${params.id}/stage`,
        payload: {},
        required: true
      },
      () => {
        const row = getTaskDraft(db, auth.accountId, params.id);
        if (!row) throw notFound("TaskDraft tidak ditemukan.");
        requireIfMatch(request, row.version);
        assertTaskDraftStageable(row.status as TaskDraftStatus);

        if (getTaskByOriginDraft(db, row.id)) {
          throw constraintViolation("TaskDraft ini sudah pernah di-stage.", { draft_id: row.id });
        }

        const area = row.area_id
          ? getArea(db, auth.accountId, row.area_id)
          : getDefaultActiveArea(db, auth.accountId);
        if (!area || area.status !== "active") {
          throw validationFailed("Area aktif tidak tersedia untuk stage.", { field: "area_id" });
        }

        const createdAt = nowIso();
        const task = insertTask(db, {
          id: createId("tsk"),
          account_id: auth.accountId,
          origin_draft_id: row.id,
          area_id: area.id,
          commitment_id: row.commitment_id,
          title: row.title,
          deadline: row.deadline,
          estimate_minutes: row.estimate_minutes,
          progress: row.progress,
          priority: row.priority as Priority,
          energy_requirement: row.energy_requirement as Energy,
          notes: row.notes,
          source: row.source as "manual" | "capture" | "import",
          status: "draft",
          version: 1,
          created_at: createdAt,
          updated_at: createdAt
        });

        const current = toTaskDraft(row);
        updateTaskDraftRow(db, {
          ...current,
          area_id: row.area_id ?? area.id,
          status: "staged",
          staged_task_id: task.id,
          version: row.version + 1,
          updated_at: createdAt
        });

        bumpPlanningContextVersion(db, auth.accountId, createdAt);

        recordAudit(db, request, {
          action: "task_draft.stage",
          resourceType: "task",
          resourceId: task.id,
          statusCode: 201,
          details: { draft_id: row.id }
        });

        return {
          statusCode: 201,
          body: taskSchema.parse(toTask(task)),
          headers: { ETag: resourceEtag(task.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });
}
