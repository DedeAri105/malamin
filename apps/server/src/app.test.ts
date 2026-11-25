import { describe, expect, it } from "vitest";
import { createTestApp } from "./test-support";

describe("Fastify on Bun", () => {
  it("serves health check", async () => {
    const context = await createTestApp();
    try {
      const response = await context.app.inject({ method: "GET", url: "/healthz" });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: "ok" });
    } finally {
      await context.close();
    }
  });
});
