import type { Database } from "bun:sqlite";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import { authRequired, bootstrapSchema } from "@malamin/core";
import { authOf } from "../http/context";
import {
  getSessionForAccount,
  getUserById,
  toAccount
} from "../repositories/accounts";
import { listAreas, toArea } from "../repositories/areas";
import { getAvailability, listCommitments, toAvailability, toCommitment } from "../repositories/routine";

export function registerBootstrapRoutes(
  app: FastifyInstance,
  deps: { db: Database; requireAuth: preHandlerHookHandler }
): void {
  const { db, requireAuth } = deps;

  app.get("/v1/bootstrap", { preHandler: requireAuth }, async (request) => {
    const auth = authOf(request);
    const user = getUserById(db, auth.accountId);
    if (!user) throw authRequired();

    const session = getSessionForAccount(db, auth.accountId, auth.sessionId);
    if (!session) throw authRequired();

    const availability = getAvailability(db, auth.accountId);

    return bootstrapSchema.parse({
      account: toAccount(user),
      areas: listAreas(db, auth.accountId, { status: "active", limit: 100 }).map(toArea),
      availability: availability ? toAvailability(availability) : null,
      commitments: listCommitments(db, auth.accountId, { status: "active", limit: 100 }).map(
        toCommitment
      ),
      active_session: {
        id: session.id,
        device_name: session.device_name,
        created_at: session.created_at,
        expires_at: session.expires_at
      }
    });
  });
}
