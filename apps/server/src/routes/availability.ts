import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  availabilitySchema,
  createId,
  invalidRequest,
  isValidIanaZone,
  saveAvailabilitySchema,
  syncConflict,
  validateRoutineWeeklyWindows,
  validationFailed
} from "@malamin/core";
import { nowIso } from "../db";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import { hasIfNoneMatch, requireIfMatch, requireIfNoneMatchStar, resourceEtag } from "../http/etag";
import { executeIdempotent } from "../http/idempotency";
import { sendOutcome } from "../http/respond";
import { bumpPlanningContextVersion } from "../repositories/planning";
import {
  getAvailability,
  insertAvailability,
  toAvailability,
  updateAvailabilityRow
} from "../repositories/routine";

const FOCUS_PROFILE_FIELDS = [
  "focus_start",
  "focus_end",
  "preferred_session_minutes",
  "preferred_break_minutes"
] as const;

/**
 * `null` means "clear this focus field" while an absent field keeps the stored
 * value on update (backward compatible with clients that predate the profile).
 */
function normalizeFocusProfileInput(body: unknown): {
  body: Record<string, unknown>;
  cleared: Set<string>;
} {
  const normalized =
    body !== null && typeof body === "object" ? { ...(body as Record<string, unknown>) } : {};
  const cleared = new Set<string>();
  for (const field of FOCUS_PROFILE_FIELDS) {
    if (normalized[field] === null) {
      cleared.add(field);
      delete normalized[field];
    }
  }
  return { body: normalized, cleared };
}

export function registerAvailabilityRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler }
): void {
  const { db, requireAuth } = deps;

  app.get("/v1/availability", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const row = getAvailability(db, auth.accountId);
    if (!row) return reply.code(200).type("application/json").send("null");

    reply.header("ETag", resourceEtag(row.version));
    return availabilitySchema.parse(toAvailability(row));
  });

  app.put("/v1/availability", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const { body, cleared } = normalizeFocusProfileInput(request.body);
    const input = saveAvailabilitySchema.parse(body);
    if (!isValidIanaZone(input.timezone)) {
      throw validationFailed("Timezone IANA tidak valid.", { field: "timezone" });
    }

    const issues = validateRoutineWeeklyWindows({
      sleepStart: input.sleep_start,
      sleepEnd: input.sleep_end,
      weeklyWindows: input.weekly_windows
    });
    if (issues.length > 0) {
      throw invalidRequest(issues[0].message, { field: "weekly_windows", issues });
    }

    const outcome = executeIdempotent(
      db,
      request,
      { method: "PUT", path: "/v1/availability", payload: input, required: true },
      () => {
        const existing = getAvailability(db, auth.accountId);
        const updatedAt = nowIso();
        const focusProfile = {
          focus_start: cleared.has("focus_start") ? null : input.focus_start,
          focus_end: cleared.has("focus_end") ? null : input.focus_end,
          preferred_session_minutes: cleared.has("preferred_session_minutes")
            ? null
            : input.preferred_session_minutes,
          preferred_break_minutes: cleared.has("preferred_break_minutes")
            ? null
            : input.preferred_break_minutes
        };

        if (!existing) {
          if (request.headers["if-match"] !== undefined) {
            throw syncConflict("Availability belum ada. Gunakan If-None-Match: * untuk membuat.");
          }
          requireIfNoneMatchStar(request);

          const row = insertAvailability(db, {
            id: createId("avl"),
            account_id: auth.accountId,
            timezone: input.timezone,
            sleep_start: input.sleep_start,
            sleep_end: input.sleep_end,
            quiet_hours_start: input.quiet_hours_start,
            quiet_hours_end: input.quiet_hours_end,
            weekly_windows: input.weekly_windows,
            version: 1,
            created_at: updatedAt,
            ...focusProfile,
            updated_at: updatedAt
          });

          bumpPlanningContextVersion(db, auth.accountId, updatedAt);

          recordAudit(db, request, {
            action: "availability.create",
            resourceType: "availability",
            resourceId: row.id,
            statusCode: 200
          });

          return {
            statusCode: 200,
            body: availabilitySchema.parse(toAvailability(row)),
            headers: { ETag: resourceEtag(row.version) }
          };
        }

        if (hasIfNoneMatch(request)) {
          throw syncConflict("Availability sudah ada. Gunakan If-Match dengan ETag terbaru.");
        }
        requireIfMatch(request, existing.version);

        const row = updateAvailabilityRow(db, {
          id: existing.id,
          account_id: existing.account_id,
          timezone: input.timezone,
          sleep_start: input.sleep_start,
          sleep_end: input.sleep_end,
          quiet_hours_start: input.quiet_hours_start,
          quiet_hours_end: input.quiet_hours_end,
          weekly_windows: input.weekly_windows,
          version: existing.version + 1,
          created_at: existing.created_at,
          updated_at: updatedAt,
          ...focusProfile
        });

        bumpPlanningContextVersion(db, auth.accountId, updatedAt);

        recordAudit(db, request, {
          action: "availability.update",
          resourceType: "availability",
          resourceId: row.id,
          statusCode: 200
        });

        return {
          statusCode: 200,
          body: availabilitySchema.parse(toAvailability(row)),
          headers: { ETag: resourceEtag(row.version) }
        };
      }
    );

    return sendOutcome(reply, outcome);
  });
}
