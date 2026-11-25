import { describe, expect, it } from "vitest";
import { createApp } from "./app";

describe("Fastify on Bun", () => {
  it("serves health check", async () => {
    const app = await createApp();
    const response = await app.inject({ method: "GET", url: "/healthz" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
    await app.close();
  });
});
