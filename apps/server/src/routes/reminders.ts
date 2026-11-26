import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  assertReminderTransition,
  clampPageLimit,
  DEFAULT_PAGE_LIMIT,
  invalidTimeWindow,
  notFound,
  reminderListQuerySchema,
  reminderSchema,
  shiftOutOfQuietHours,
  snoozeReminderSchema,
  type ReminderStatus
} from "@malamin/core";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { requireIfMatch, resourceEtag } from "../http/etag";
import { executeIdempotent } from "../http/idempotency";
import { toPage } from "../http/pagination";
import { sendOutcome } from "../http/respond";
import {
  getReminder,
  listReminders,
  toReminder,
  updateReminderRow
} from "../repositories/planning";
import { getAvailability } from "../repositories/routine";

export function registerReminderRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler; clock: () => Date }
): void {
  const { db, requireAuth, clock } = deps;

  function nowUtc(): string {
    return clock().toISOString().replace(/\.\d{3}Z$/, "Z");
  }

  // --- GET /v1/reminders ---
  app.get("/v1/reminders", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const query = reminderListQuerySchema.parse(request.query ?? {});
    const limit = clampPageLimit(query.limit ?? DEFAULT_PAGE_LIMIT);
    const rows = listReminders(db, auth.accountId, {
      status: query.status,
      revisionId: query.revision_id,
      limit,
      cursor: query.cursor
    });
    const page = toPage(rows, limit, (row) => ({ scheduled_at: row.scheduled_at, id: row.id }));

    return {
      items: page.items.map(toReminder),
      next_cursor: page.next_cursor,
      has_more: page.has_more
    };
  });

  // --- POST /v1/reminders/:reminderId/snooze ---
  app.post(
    "/v1/reminders/:reminderId/snooze",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { reminderId: string };
      const input = snoozeReminderSchema.parse(request.body);

      const outcome = executeIdempotent(
        db,
        request,
        {
          method: "POST",
          path: `/v1/reminders/${params.reminderId}/snooze`,
          payload: input,
          required: true
        },
        () => {
          const row = getReminder(db, auth.accountId, params.reminderId);
          if (!row) throw notFound("Reminder tidak ditemukan.");
          requireIfMatch(request, row.version);

          assertReminderTransition(row.status as ReminderStatus, "snoozed");

          const now = nowUtc();
          const nowMs = Date.parse(now);
          let targetMs: number;

          if (input.until) {
            targetMs = Date.parse(input.until);
            if (!Number.isFinite(targetMs) || targetMs <= nowMs) {
              throw invalidTimeWindow("Waktu snooze harus berada di masa depan.", {
                until: input.until
              });
            }
          } else {
            targetMs = nowMs + (input.minutes ?? 10) * 60_000;
          }

          const availabilityRow = getAvailability(db, auth.accountId);
          const quietHours = availabilityRow
            ? {
                timezone: availabilityRow.timezone,
                quiet_hours_start: availabilityRow.quiet_hours_start,
                quiet_hours_end: availabilityRow.quiet_hours_end
              }
            : null;

          const targetIso = new Date(targetMs).toISOString().replace(/\.\d{3}Z$/, "Z");
          const nextAttemptAt = shiftOutOfQuietHours(targetIso, quietHours);

          const updated = updateReminderRow(db, {
            ...row,
            status: "snoozed",
            next_attempt_at: nextAttemptAt,
            version: row.version + 1,
            updated_at: now
          });

          recordAudit(db, request, {
            action: "reminder.snooze",
            resourceType: "reminder",
            resourceId: updated.id,
            statusCode: 200,
            details: { next_attempt_at: nextAttemptAt }
          });

          return {
            statusCode: 200,
            body: reminderSchema.parse(toReminder(updated)),
            headers: { ETag: resourceEtag(updated.version) }
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );

  // --- POST /v1/reminders/:reminderId/dismiss ---
  app.post(
    "/v1/reminders/:reminderId/dismiss",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authOf(request);
      const params = request.params as { reminderId: string };

      const outcome = executeIdempotent(
        db,
        request,
        {
          method: "POST",
          path: `/v1/reminders/${params.reminderId}/dismiss`,
          payload: {},
          required: true
        },
        () => {
          const row = getReminder(db, auth.accountId, params.reminderId);
          if (!row) throw notFound("Reminder tidak ditemukan.");
          requireIfMatch(request, row.version);

          assertReminderTransition(row.status as ReminderStatus, "dismissed");

          const now = nowUtc();
          const updated = updateReminderRow(db, {
            ...row,
            status: "dismissed",
            version: row.version + 1,
            updated_at: now
          });

          recordAudit(db, request, {
            action: "reminder.dismiss",
            resourceType: "reminder",
            resourceId: updated.id,
            statusCode: 200
          });

          return {
            statusCode: 200,
            body: reminderSchema.parse(toReminder(updated)),
            headers: { ETag: resourceEtag(updated.version) }
          };
        }
      );

      return sendOutcome(reply, outcome);
    }
  );
}
