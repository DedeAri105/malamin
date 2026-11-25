import Fastify from "fastify";

export async function createApp() {
  const app = Fastify({ logger: false });

  app.get("/healthz", async () => ({ status: "ok" }));

  return app;
}
