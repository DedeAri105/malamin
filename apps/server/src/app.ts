import type { Database } from "bun:sqlite";
import Fastify from "fastify";
import { openDatabase } from "./db";
import { createRequireAuth } from "./http/auth";
import { initializeRequestContext } from "./http/context";
import { installErrorHandling } from "./http/errors";
import { createRateLimiter, enforceLocalRequest } from "./http/security-controls";
import { buildOpenApiDocument } from "./openapi";
import { registerAreaRoutes } from "./routes/areas";
import { registerAuthRoutes } from "./routes/auth";
import { registerAvailabilityRoutes } from "./routes/availability";
import { registerBootstrapRoutes } from "./routes/bootstrap";
import { registerCommitmentRoutes } from "./routes/commitments";
import { registerDeviceRoutes } from "./routes/devices";
import { registerOnboardingRoutes } from "./routes/onboarding";
import { registerTaskDraftRoutes } from "./routes/task-drafts";
import { registerTaskRoutes } from "./routes/tasks";
import { registerTimeResolutionRoutes } from "./routes/time-resolutions";

export type AppOptions = {
  database?: Database;
  databasePath?: string;
  logger?: boolean;
};

declare module "fastify" {
  interface FastifyInstance {
    db: Database;
  }
}

export async function createApp(options: AppOptions = {}) {
  const ownsDatabase = options.database === undefined;
  const db =
    options.database ??
    openDatabase(options.databasePath ?? process.env.MALAMIN_DB_PATH ?? "malamin.sqlite");

  const app = Fastify({ logger: options.logger ?? false });
  app.decorate("db", db);

  app.addHook("onRequest", async (request, reply) => {
    initializeRequestContext(request, reply);
    enforceLocalRequest(request);
  });

  const requireAuth = createRequireAuth(db);
  const rateLimit = createRateLimiter();
  const openapiDocument = buildOpenApiDocument();

  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/openapi.json", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return openapiDocument;
  });

  registerAuthRoutes(app, { db, requireAuth, rateLimit });
  registerBootstrapRoutes(app, { db, requireAuth });
  registerOnboardingRoutes(app, { db, requireAuth });
  registerAreaRoutes(app, { db, requireAuth });
  registerTaskDraftRoutes(app, { db, requireAuth });
  registerTaskRoutes(app, { db, requireAuth });
  registerAvailabilityRoutes(app, { db, requireAuth });
  registerCommitmentRoutes(app, { db, requireAuth });
  registerTimeResolutionRoutes(app, { db, requireAuth });
  registerDeviceRoutes(app, { db, requireAuth, rateLimit });

  installErrorHandling(app);

  app.addHook("onClose", async () => {
    if (ownsDatabase) db.close();
  });

  return app;
}
