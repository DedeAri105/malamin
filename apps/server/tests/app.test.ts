import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTestApp } from "./support";

const webDirs: string[] = [];

afterEach(() => {
  for (const dir of webDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeWebDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "malamin-web-"));
  webDirs.push(dir);
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>MalamIn</title>");
  writeFileSync(join(dir, "assets", "app.js"), "console.log('app');");
  return dir;
}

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

  it("serves the built Web app and falls back to index.html for SPA routes", async () => {
    const context = await createTestApp({ webDir: makeWebDir() });
    try {
      const root = await context.app.inject({ method: "GET", url: "/" });
      expect(root.statusCode).toBe(200);
      expect(root.headers["content-type"]).toContain("text/html");
      expect(root.body).toContain("MalamIn");

      const asset = await context.app.inject({ method: "GET", url: "/assets/app.js" });
      expect(asset.statusCode).toBe(200);
      expect(asset.headers["cache-control"]).toContain("immutable");

      const route = await context.app.inject({
        method: "GET",
        url: "/settings/ai",
        headers: { accept: "text/html" }
      });
      expect(route.statusCode).toBe(200);
      expect(route.body).toContain("MalamIn");
    } finally {
      await context.close();
    }
  });

  it("keeps API and missing-asset 404s out of the SPA fallback", async () => {
    const context = await createTestApp({ webDir: makeWebDir() });
    try {
      const api = await context.app.inject({
        method: "GET",
        url: "/v1/missing",
        headers: { accept: "text/html" }
      });
      expect(api.statusCode).toBe(404);
      expect(api.json()).toMatchObject({ code: "NOT_FOUND" });

      const asset = await context.app.inject({
        method: "GET",
        url: "/assets/missing.js",
        headers: { accept: "text/html" }
      });
      expect(asset.statusCode).toBe(404);
      expect(asset.json()).toMatchObject({ code: "NOT_FOUND" });
    } finally {
      await context.close();
    }
  });
});
