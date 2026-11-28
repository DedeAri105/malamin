import { afterEach, describe, expect, it } from "vitest";
import { isAllowedOrigin } from "../src/lib/network";
import { readDeploymentConfig } from "../src/runtime-config";
import { createTestApp, TEST_PIN, TEST_TIMEZONE, type TestApp } from "./support";

let context: TestApp | null = null;

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

describe("deployment configuration", () => {
  it("adds a public origin to the host allowlist and enables secure cookies by default", () => {
    const config = readDeploymentConfig({
      MALAMIN_PUBLIC_ORIGIN: "https://malamin.example.com",
      PORT: "3040"
    });

    expect(config.allowedHosts.has("malamin.example.com")).toBe(true);
    expect(config.allowedOrigins.has("https://malamin.example.com")).toBe(true);
    expect(config.secureCookies).toBe(true);
    expect(config.apiDocs).toBe(false);
    expect(config.trustProxy).toEqual(["127.0.0.1", "::1"]);
    expect(readDeploymentConfig({ MALAMIN_TRUST_PROXY: "false" }).trustProxy).toBe(false);
  });

  it("parses explicit hosts, exact origins, trust proxy hops, and docs", () => {
    const config = readDeploymentConfig({
      MALAMIN_ALLOWED_HOSTS: "malamin.example.com, 10.0.0.5",
      MALAMIN_ALLOWED_ORIGINS: "https://app.example.com, https://malamin.example.com",
      MALAMIN_TRUST_PROXY: "127.0.0.1, 10.0.0.5",
      MALAMIN_ENABLE_API_DOCS: "true"
    });

    expect(config.allowedHosts.has("malamin.example.com")).toBe(true);
    expect(config.allowedHosts.has("10.0.0.5")).toBe(true);
    expect(config.allowedOrigins.has("https://app.example.com")).toBe(true);
    expect(config.trustProxy).toEqual(["127.0.0.1", "10.0.0.5"]);
    expect(config.apiDocs).toBe(true);
  });

  it("defaults Secure cookies from an explicit HTTPS origin", () => {
    const config = readDeploymentConfig({
      MALAMIN_ALLOWED_ORIGINS: "https://app.example.com"
    });

    expect(config.allowedOrigins.has("https://app.example.com")).toBe(true);
    expect(config.secureCookies).toBe(true);
  });

  it("rejects wildcard hosts and insecure cookies on HTTPS", () => {
    expect(() => readDeploymentConfig({ MALAMIN_ALLOWED_HOSTS: "*" })).toThrow("wildcard");
    expect(() =>
      readDeploymentConfig({
        MALAMIN_PUBLIC_ORIGIN: "https://malamin.example.com",
        MALAMIN_SECURE_COOKIES: "false"
      })
    ).toThrow("MALAMIN_SECURE_COOKIES");
  });

  it("keeps exact origin checks when explicit origins are configured", () => {
    const allowedHosts = new Set(["malamin.example.com"]);
    const allowedOrigins = new Set(["https://malamin.example.com"]);

    expect(isAllowedOrigin("https://malamin.example.com", allowedHosts, allowedOrigins)).toBe(true);
    expect(isAllowedOrigin("https://malamin.example.com:8443", allowedHosts, allowedOrigins)).toBe(false);
    expect(isAllowedOrigin("http://malamin.example.com", allowedHosts, allowedOrigins)).toBe(false);
  });
});

describe("public deployment request guard", () => {
  it("sets baseline security headers on API responses", async () => {
    context = await createTestApp();
    const response = await context.app.inject({ method: "GET", url: "/healthz" });

    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("DENY");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.headers["cross-origin-resource-policy"]).toBe("same-origin");
  });

  it("accepts the configured public host and rejects a foreign origin", async () => {
    context = await createTestApp({
      allowedHosts: new Set(["malamin.example.com"]),
      allowedOrigins: new Set(["https://malamin.example.com"]),
      secureCookies: true
    });

    const accepted = await context.app.inject({
      method: "GET",
      url: "/healthz",
      headers: { host: "malamin.example.com", origin: "https://malamin.example.com" }
    });
    expect(accepted.statusCode).toBe(200);

    const rejected = await context.app.inject({
      method: "GET",
      url: "/healthz",
      headers: { host: "malamin.example.com", origin: "https://evil.example" }
    });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json().code).toBe("INVALID_REQUEST");
  });

  it("uses X-Forwarded-For only from a trusted proxy", async () => {
    context = await createTestApp({ trustProxy: "127.0.0.1" });

    for (let index = 0; index < 11; index += 1) {
      const response = await context.app.inject({
        method: "POST",
        url: "/v1/auth/sessions",
        headers: { "x-forwarded-for": `10.0.0.${index + 1}` },
        payload: { display_name: "Tidak Ada", pin: "123456" }
      });
      expect(response.statusCode).toBe(401);
    }
  });

  it("marks browser session cookies Secure when configured", async () => {
    context = await createTestApp({ secureCookies: true });

    const registered = await context.app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: { display_name: "Publik", timezone: TEST_TIMEZONE, pin: TEST_PIN }
    });
    expect(registered.statusCode).toBe(201);

    const setCookie = registered.headers["set-cookie"];
    const cookieHeader = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    expect(String(cookieHeader)).toContain("Secure");
    expect(String(cookieHeader)).toContain("HttpOnly");
  });

  it("exposes Swagger UI only when enabled", async () => {
    context = await createTestApp();
    const disabled = await context.app.inject({ method: "GET", url: "/docs" });
    expect(disabled.statusCode).toBe(404);
    await context.close();
    context = null;

    context = await createTestApp({ apiDocs: true });
    const enabled = await context.app.inject({ method: "GET", url: "/docs" });
    expect(enabled.statusCode).toBe(200);
    expect(String(enabled.headers["content-type"])).toContain("text/html");

    const asset = await context.app.inject({ method: "GET", url: "/docs/swagger-ui.css" });
    expect(asset.statusCode).toBe(200);
  });
});
