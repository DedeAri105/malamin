import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  resolveTimeWindow,
  timeResolutionRequestSchema,
  timeResolutionSchema
} from "@malamin/core";
import { recordAudit } from "../http/audit";
import { authOf } from "../http/context";
import {
  getAvailability,
  listActiveCommitmentsInRange,
  toAvailability,
  toCommitment
} from "../repositories/routine";

const DAY_MS = 24 * 60 * 60 * 1000;

function rangeFor(startAt?: string, endAt?: string, nowIso?: string): { from: string; to: string } {
  const now = nowIso ? Date.parse(nowIso) : Date.now();
  const anchorStart = startAt ? Date.parse(startAt) : now;
  const anchorEnd = endAt ? Date.parse(endAt) : Math.max(anchorStart, now);

  return {
    from: new Date(Math.min(anchorStart, anchorEnd) - DAY_MS).toISOString(),
    to: new Date(Math.max(anchorStart, anchorEnd) + DAY_MS).toISOString()
  };
}

export function registerTimeResolutionRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler }
): void {
  const { db, requireAuth } = deps;

  app.post("/v1/time-resolutions", { preHandler: requireAuth }, async (request, reply) => {
    const auth = authOf(request);
    const input = timeResolutionRequestSchema.parse(request.body);

    const availabilityRow = getAvailability(db, auth.accountId);
    const availability = availabilityRow ? toAvailability(availabilityRow) : null;
    const resolverContext = {
      availability: availability
        ? {
            timezone: availability.timezone,
            sleep_start: availability.sleep_start,
            sleep_end: availability.sleep_end,
            weekly_windows: availability.weekly_windows
          }
        : null,
      commitments: [] as Array<{ start_at: string; end_at: string }>
    };

    const baseResolution = resolveTimeWindow(input, resolverContext);
    const range = rangeFor(
      baseResolution.start_at ?? input.start_at,
      baseResolution.end_at ?? input.end_at,
      input.now
    );
    const commitments = listActiveCommitmentsInRange(
      db,
      auth.accountId,
      range.from,
      range.to
    ).map(toCommitment);

    const resolution = resolveTimeWindow(input, {
      ...resolverContext,
      commitments: commitments.map((commitment) => ({
        start_at: commitment.start_at,
        end_at: commitment.end_at
      }))
    });

    recordAudit(db, request, {
      action: "time_resolution.create",
      resourceType: "time_resolution",
      resourceId: resolution.resolution_id,
      statusCode: 201,
      details: {
        status: resolution.status,
        source_window: resolution.source_window,
        requires_confirmation: resolution.requires_confirmation
      }
    });

    return reply.code(201).send(timeResolutionSchema.parse(resolution));
  });
}
