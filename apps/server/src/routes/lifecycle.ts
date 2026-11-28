import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  constraintViolation,
  createId,
  finishFocusSessionResponseSchema,
  finishFocusSessionSchema,
  focusSessionListQuerySchema,
  focusSessionListResponseSchema,
  focusSessionSchema,
  notFound,
  outcomeListQuerySchema,
  outcomeListResponseSchema,
  startFocusSessionSchema,
  type PlanSession
} from "@malamin/core";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { requireIfMatch, resourceEtag } from "../http/etag";
import { executeIdempotent } from "../http/idempotency";
import { sendOutcome } from "../http/respond";
import { getTask } from "../repositories/drafts";
import {
  getActiveFocusSession,
  getFocusSession,
  insertFocusSession,
  insertOutcome,
  listFocusSessions,
  listOutcomes,
  toFocusSession,
  toOutcome,
  updateFocusSessionRow
} from "../repositories/lifecycle";
import {
  getActivePlanRevision,
  getPreparationStep,
  toPlanRevision
} from "../repositories/planning";

const FOCUS_LIST_LIMIT = 50;

export function registerLifecycleRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler; clock: () => Date }
): void {
  const { db, requireAuth, clock } = deps;

  function nowUtc(): string {
    return clock().toISOString().replace(/\.\d{3}Z$/, "Z");
  }

  app.get("/v1/focus-sessions", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const query = focusSessionListQuerySchema.parse(request.query ?? {});
    const rows = listFocusSessions(db, auth.accountId, {
      taskId: query.task_id,
      status: query.status,
      limit: FOCUS_LIST_LIMIT
    });
    return focusSessionListResponseSchema.parse({ items: rows.map(toFocusSession) });
  });

  app.post("/v1/focus-sessions", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const input = startFocusSessionSchema.parse(request.body);

    const result = executeIdempotent(
      db,
      request,
      { method: "POST", path: "/v1/focus-sessions", payload: input, required: true },
      () => {
        const task = getTask(db, auth.accountId, input.task_id);
        if (!task) throw notFound("Kegiatan tidak ditemukan.");
        if (task.status === "completed" || task.status === "archived") {
          throw constraintViolation("Kegiatan ini tidak bisa difokuskan pada statusnya sekarang.", {
            status: task.status
          });
        }

        const active = getActiveFocusSession(db, auth.accountId);
        if (active) {
          throw constraintViolation("Masih ada sesi fokus aktif. Selesaikan atau batalkan dulu.", {
            active_focus_session_id: active.id
          });
        }

        if (input.preparation_step_id) {
          const step = getPreparationStep(db, auth.accountId, input.preparation_step_id);
          if (!step || step.task_id !== task.id) {
            throw notFound("Langkah persiapan tidak ditemukan pada kegiatan ini.");
          }
          if (step.status === "completed" || step.status === "skipped") {
            throw constraintViolation("Langkah persiapan ini sudah selesai.", {
              status: step.status
            });
          }
        }

        if (input.plan_session_id) {
          const revisionRow = getActivePlanRevision(db, auth.accountId);
          const session = revisionRow
            ? toPlanRevision(revisionRow).sessions.find(
                (item: PlanSession) => item.id === input.plan_session_id
              )
            : null;
          if (!session || session.task_id !== task.id) {
            throw notFound("Sesi rencana tidak ditemukan pada rencana aktif kegiatan ini.");
          }
        }

        const now = nowUtc();
        const row = insertFocusSession(db, {
          id: createId("foc"),
          account_id: auth.accountId,
          task_id: task.id,
          preparation_step_id: input.preparation_step_id,
          plan_session_id: input.plan_session_id,
          status: "active",
          started_at: now,
          ended_at: null,
          notes: input.notes,
          version: 1,
          created_at: now,
          updated_at: now
        });

        recordAudit(db, request, {
          action: "focus.start",
          resourceType: "focus_session",
          resourceId: row.id,
          statusCode: 201,
          details: {
            task_id: task.id,
            preparation_step_id: input.preparation_step_id,
            plan_session_id: input.plan_session_id
          }
        });

        return {
          statusCode: 201,
          body: focusSessionSchema.parse(toFocusSession(row)),
          headers: { ETag: resourceEtag(row.version) }
        };
      }
    );

    return sendOutcome(reply, result);
  });

  app.post(
    "/v1/focus-sessions/:focusSessionId/finish",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { focusSessionId: string };
      const input = finishFocusSessionSchema.parse(request.body);

      const result = executeIdempotent(
        db,
        request,
        {
          method: "POST",
          path: `/v1/focus-sessions/${params.focusSessionId}/finish`,
          payload: input,
          required: true
        },
        () => {
          const row = getFocusSession(db, auth.accountId, params.focusSessionId);
          if (!row) throw notFound("Sesi fokus tidak ditemukan.");
          requireIfMatch(request, row.version);
          if (row.status !== "active") {
            throw constraintViolation("Sesi fokus ini sudah tidak berjalan.", { status: row.status });
          }

          const endedAt = nowUtc();
          const elapsedMinutes = Math.max(
            0,
            Math.min(1440, Math.round((Date.parse(endedAt) - Date.parse(row.started_at)) / 60_000))
          );
          const actualMinutes = input.actual_minutes ?? elapsedMinutes;
          const updatedFocus = updateFocusSessionRow(db, {
            ...row,
            status: "completed",
            ended_at: endedAt,
            notes: input.notes || row.notes,
            version: row.version + 1,
            updated_at: endedAt
          });

          const outcome = insertOutcome(db, {
            id: createId("out"),
            account_id: auth.accountId,
            task_id: row.task_id,
            focus_session_id: row.id,
            result: input.result,
            actual_minutes: actualMinutes,
            notes: input.notes,
            barriers: input.barriers,
            occurred_at: endedAt,
            version: 1,
            created_at: endedAt,
            updated_at: endedAt
          });

          recordAudit(db, request, {
            action: "outcome.record",
            resourceType: "outcome",
            resourceId: outcome.id,
            statusCode: 200,
            details: {
              task_id: row.task_id,
              focus_session_id: row.id,
              result: input.result,
              actual_minutes: actualMinutes
            }
          });

          return {
            statusCode: 200,
            body: finishFocusSessionResponseSchema.parse({
              focus_session: toFocusSession(updatedFocus),
              outcome: toOutcome(outcome)
            }),
            headers: { ETag: resourceEtag(updatedFocus.version) }
          };
        }
      );

      return sendOutcome(reply, result);
    }
  );

  app.post(
    "/v1/focus-sessions/:focusSessionId/cancel",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { focusSessionId: string };

      const result = executeIdempotent(
        db,
        request,
        {
          method: "POST",
          path: `/v1/focus-sessions/${params.focusSessionId}/cancel`,
          payload: {},
          required: true
        },
        () => {
          const row = getFocusSession(db, auth.accountId, params.focusSessionId);
          if (!row) throw notFound("Sesi fokus tidak ditemukan.");
          requireIfMatch(request, row.version);
          if (row.status !== "active") {
            throw constraintViolation("Sesi fokus ini sudah tidak berjalan.", { status: row.status });
          }

          const now = nowUtc();
          const updated = updateFocusSessionRow(db, {
            ...row,
            status: "cancelled",
            ended_at: now,
            version: row.version + 1,
            updated_at: now
          });

          recordAudit(db, request, {
            action: "focus.cancel",
            resourceType: "focus_session",
            resourceId: row.id,
            statusCode: 200,
            details: { task_id: row.task_id }
          });

          return {
            statusCode: 200,
            body: focusSessionSchema.parse(toFocusSession(updated)),
            headers: { ETag: resourceEtag(updated.version) }
          };
        }
      );

      return sendOutcome(reply, result);
    }
  );

  app.get("/v1/outcomes", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const query = outcomeListQuerySchema.parse(request.query ?? {});
    const rows = listOutcomes(db, auth.accountId, {
      taskId: query.task_id,
      limit: 100
    });
    return outcomeListResponseSchema.parse({ items: rows.map(toOutcome) });
  });
}
