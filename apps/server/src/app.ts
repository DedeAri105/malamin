import type { Database } from "bun:sqlite";
import { dirname, extname, join, resolve } from "node:path";
import type { CredentialStore, MutableModels } from "@earendil-works/pi-ai";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { createAiRuntime } from "./ai/catalog";
import { createCredentialStore } from "./ai/credential-store";
import { DEFAULT_AGENT_LIMITS, type AgentLimits } from "./config";
import { localInterfaceHosts } from "./lib/network";
import { openDatabase } from "./db";
import { createRequireAuth } from "./http/auth";
import { initializeRequestContext } from "./http/context";
import { installErrorHandling } from "./http/errors";
import { createRateLimiter, enforceAllowedRequest } from "./http/security-controls";
import { buildOpenApiDocument } from "./openapi";
import { registerAiRoutes } from "./routes/ai";
import { registerPairingRoutes } from "./routes/pairing";
import { registerAssistantRoutes } from "./routes/assistant";
import { registerAuthRoutes } from "./routes/auth";
import { registerAvailabilityRoutes } from "./routes/availability";
import { registerBootstrapRoutes } from "./routes/bootstrap";
import { registerCaptureRoutes } from "./routes/captures";
import { registerAgentCaptureRoutes } from "./routes/agent-capture";
import { registerCommitmentRoutes } from "./routes/commitments";
import { registerDeviceRoutes } from "./routes/devices";
import { registerLifecycleRoutes } from "./routes/lifecycle";
import { registerOnboardingRoutes } from "./routes/onboarding";
import { registerPlanningRoutes } from "./routes/planning";
import { registerReminderRoutes } from "./routes/reminders";
import { registerTaskDraftRoutes } from "./routes/task-drafts";
import { registerTaskRoutes } from "./routes/tasks";
import { registerTimeResolutionRoutes } from "./routes/time-resolutions";
import { registerViewRoutes } from "./routes/views";

export type AppOptions = {
  database?: Database;
  databasePath?: string;
  credentialsDir?: string;
  credentials?: CredentialStore;
  models?: MutableModels;
  agentLimits?: Partial<AgentLimits>;
  logger?: boolean;
  clock?: () => Date;
  allowedHosts?: Set<string>;
  allowedOrigins?: Set<string>;
  secureCookies?: boolean;
  trustProxy?: boolean | string | string[];
  apiDocs?: boolean;
  /** Absolute path to the built Web PWA. Omit to serve API only. */
  webDir?: string;
};

declare module "fastify" {
  interface FastifyInstance {
    db: Database;
  }
}

export async function createApp(options: AppOptions = {}) {
  const ownsDatabase = options.database === undefined;
  const resolvedDbPath = options.databasePath ?? process.env.MALAMIN_DB_PATH ?? "malamin.sqlite";
  const db = options.database ?? openDatabase(resolvedDbPath);

  const credentialsDir =
    options.credentialsDir ??
    process.env.MALAMIN_CREDENTIALS_DIR ??
    join(dirname(resolvedDbPath), ".malamin-credentials");
  const credentials = options.credentials ?? createCredentialStore(credentialsDir);
  const webDir = options.webDir ?? process.env.MALAMIN_WEB_DIR;
  const ai = createAiRuntime({ credentials, models: options.models });
  const limits: AgentLimits = {
    ...DEFAULT_AGENT_LIMITS,
    ...(options.agentLimits ?? {})
  };

  const app = Fastify({
    logger: options.logger ?? false,
    // Same-host reverse proxies are trusted by default; remote/direct peers never are.
    trustProxy: options.trustProxy ?? ["127.0.0.1", "::1"],
    bodyLimit: 1024 * 1024
  });
  app.decorate("db", db);

  const allowlist = {
    allowedHosts: options.allowedHosts ?? localInterfaceHosts(),
    allowedOrigins: options.allowedOrigins ?? new Set<string>()
  };
  const securityHeaders = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "X-Permitted-Cross-Domain-Policies": "none",
    "Cross-Origin-Resource-Policy": "same-origin"
  };

  app.addHook("onRequest", async (request, reply) => {
    initializeRequestContext(request, reply);
    enforceAllowedRequest(request, allowlist);
    for (const [name, value] of Object.entries(securityHeaders)) {
      reply.header(name, value);
      reply.raw.setHeader(name, value);
    }
  });

  const requireAuth = createRequireAuth(db);
  const rateLimit = createRateLimiter();
  const openapiDocument = buildOpenApiDocument();

  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/openapi.json", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return openapiDocument;
  });

  const clock = options.clock ?? (() => new Date());

  registerAuthRoutes(app, {
    db,
    requireAuth,
    rateLimit,
    secureCookies: options.secureCookies ?? false
  });
  registerPairingRoutes(app, { db, requireAuth, rateLimit });
  registerBootstrapRoutes(app, { db, requireAuth });
  registerOnboardingRoutes(app, { db, requireAuth });
  registerTaskDraftRoutes(app, { db, requireAuth });
  registerTaskRoutes(app, { db, requireAuth });
  registerAvailabilityRoutes(app, { db, requireAuth });
  registerCommitmentRoutes(app, { db, requireAuth });
  registerTimeResolutionRoutes(app, { db, requireAuth });
  registerDeviceRoutes(app, { db, requireAuth, rateLimit });
  registerPlanningRoutes(app, { db, requireAuth, ai, limits, clock });
  registerReminderRoutes(app, { db, requireAuth, clock });
  registerLifecycleRoutes(app, { db, requireAuth, clock });
  registerViewRoutes(app, { db, requireAuth, clock });
  registerAiRoutes(app, { db, requireAuth, rateLimit, ai, limits });
  registerCaptureRoutes(app, { db, requireAuth, rateLimit, ai, limits, clock });
  registerAgentCaptureRoutes(app, { db, requireAuth, rateLimit, ai, limits, clock });
  registerAssistantRoutes(app, { db, requireAuth, rateLimit, ai, limits, clock });

  if (webDir || options.apiDocs) {
    if (webDir) {
      await app.register(fastifyStatic, {
        root: resolve(webDir),
        prefix: "/",
        cacheControl: false,
        setHeaders(response, filePath) {
          const normalized = filePath.replaceAll("\\", "/");
          if (
            normalized.endsWith("/index.html") ||
            normalized.endsWith("/sw.js") ||
            normalized.endsWith("/manifest.webmanifest")
          ) {
            response.setHeader("Cache-Control", "no-cache");
          } else if (normalized.includes("/assets/")) {
            response.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        }
      });
    }

    if (options.apiDocs) {
      // Shipped in the runtime image (see Dockerfile); enabled by MALAMIN_ENABLE_API_DOCS.
      const { getAbsoluteFSPath } = await import("swagger-ui-dist");
      await app.register(fastifyStatic, {
        root: getAbsoluteFSPath(),
        prefix: "/docs/",
        decorateReply: false
      });
      app.get("/docs", async (_request, reply) => {
        reply.header("Cache-Control", "no-store");
        return reply.type("text/html; charset=utf-8").send(SWAGGER_UI_HTML);
      });
    }
  }

  installErrorHandling(app, {
    spaFallback: webDir
      ? (request, reply) => {
          if (request.method !== "GET" && request.method !== "HEAD") return undefined;
          const pathname = request.url.split("?")[0] ?? "";
          if (
            pathname === "/v1" ||
            pathname.startsWith("/v1/") ||
            pathname === "/openapi.json" ||
            pathname === "/healthz" ||
            pathname === "/docs" ||
            pathname.startsWith("/docs/") ||
            extname(pathname) !== "" ||
            !request.headers.accept?.includes("text/html")
          ) {
            return undefined;
          }
          return reply.sendFile("index.html");
        }
      : undefined
  });

  app.addHook("onClose", async () => {
    if (ownsDatabase) db.close();
  });

  return app;
}

const SWAGGER_UI_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>MalamIn API docs</title>
  <link rel="stylesheet" href="/docs/swagger-ui.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="/docs/swagger-ui-bundle.js"></script>
  <script src="/docs/swagger-ui-standalone-preset.js"></script>
  <script>
    const tagOrder = [
      "Auth", "Onboarding", "Tags", "Task Drafts", "Tasks", "Routine", "Time",
      "Devices", "Planning", "Reminders", "Lifecycle", "Views", "AI", "Captures",
      "Assistant"
    ];
    window.ui = SwaggerUIBundle({
      url: "/openapi.json",
      dom_id: "#swagger-ui",
      deepLinking: true,
      presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
      layout: "StandaloneLayout",
      defaultModelsExpandDepth: -1,
      tagsSorter: (a, b) => (tagOrder.indexOf(a) + 1 || 999) - (tagOrder.indexOf(b) + 1 || 999),
      operationsSorter: (a, b) => (a.get("x-order") ?? 0) - (b.get("x-order") ?? 0)
    });
  </script>
</body>
</html>`;
