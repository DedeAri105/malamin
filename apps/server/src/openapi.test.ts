import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./test-support";

let context: TestApp | null = null;

async function setup(): Promise<TestApp> {
  context = await createTestApp();
  return context;
}

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

const REQUIRED_PATHS = [
  "/v1/auth/register",
  "/v1/auth/sessions",
  "/v1/auth/sessions/current",
  "/v1/bootstrap",
  "/v1/onboarding/complete",
  "/v1/onboarding/restart",
  "/v1/areas",
  "/v1/areas/{id}",
  "/v1/areas/{id}/archive",
  "/v1/task-drafts",
  "/v1/task-drafts/{id}",
  "/v1/task-drafts/{id}/stage",
  "/v1/tasks",
  "/v1/tasks/{id}",
  "/v1/availability",
  "/v1/commitments",
  "/v1/commitments/{id}",
  "/v1/commitments/{id}/cancel",
  "/v1/time-resolutions",
  "/v1/devices",
  "/v1/devices/pair",
  "/v1/devices/{deviceSessionId}"
];

describe("OpenAPI document", () => {
  it("serves an OpenAPI 3.1 document from the shared Zod schemas", async () => {
    const { app } = await setup();

    const response = await app.inject({ method: "GET", url: "/openapi.json" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");

    const document = response.json();
    expect(document.openapi).toBe("3.1.0");
    expect(document.info.title).toBe("MalamIn API");
    expect(document.components.securitySchemes.bearerAuth).toEqual({
      type: "http",
      scheme: "bearer"
    });

    for (const path of REQUIRED_PATHS) {
      expect(document.paths[path], `missing path ${path}`).toBeDefined();
    }

    for (const schema of [
      "ErrorEnvelope",
      "Account",
      "SessionResponse",
      "Area",
      "TaskDraft",
      "Task",
      "Availability",
      "Commitment",
      "TimeResolutionRequest",
      "TimeResolution",
      "Bootstrap",
      "DeviceSession"
    ]) {
      expect(document.components.schemas[schema], `missing schema ${schema}`).toBeDefined();
    }

    const serialized = JSON.stringify(document);
    expect(serialized).not.toContain("pin_hash");
    expect(serialized).not.toContain("token_hash");
    expect(serialized).not.toContain("Authorization");
  });

  it("documents the quiet hours and device foundation", async () => {
    const { app } = await setup();
    const document = (await app.inject({ method: "GET", url: "/openapi.json" })).json();

    const saveAvailability = document.components.schemas.SaveAvailabilityRequest;
    expect(JSON.stringify(saveAvailability)).toContain("quiet_hours_start");
    expect(JSON.stringify(saveAvailability)).toContain("quiet_hours_end");

    expect(document.paths["/v1/devices/pair"].post).toBeDefined();
    expect(document.paths["/v1/devices/{deviceSessionId}"].delete).toBeDefined();
  });
});
