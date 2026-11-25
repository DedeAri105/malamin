import { afterEach, describe, expect, it } from "vitest";
import { bearer, createTestApp, idempotencyKey, registerAccount, type TestApp } from "./test-support";

let context: TestApp | null = null;

async function setup(): Promise<TestApp> {
  context = await createTestApp();
  return context;
}

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

const availability = {
  timezone: "Asia/Jakarta",
  sleep_start: "23:00",
  sleep_end: "06:00",
  quiet_hours_start: "22:00",
  quiet_hours_end: "06:00",
  weekly_windows: [{ day: 4, start: "06:00", end: "09:00" }]
};

async function saveAvailability(app: TestApp["app"], token: string): Promise<void> {
  const response = await app.inject({
    method: "PUT",
    url: "/v1/availability",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("availability") },
    payload: availability
  });
  expect(response.statusCode).toBe(200);
}

describe("POST /v1/time-resolutions", () => {
  it("does not assume a night window without stored availability", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const response = await app.inject({
      method: "POST",
      url: "/v1/time-resolutions",
      headers: bearer(token),
      payload: {
        expression: "malam ini",
        now: "2026-11-25T13:00:00Z",
        timezone: "Asia/Jakarta"
      }
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      status: "needs_clarification",
      start_at: null,
      end_at: null
    });
  });

  it("resolves 'malam ini' using availability stored on the server", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    await saveAvailability(app, token);

    const response = await app.inject({
      method: "POST",
      url: "/v1/time-resolutions",
      headers: bearer(token),
      payload: {
        expression: "malam ini",
        now: "2026-11-25T13:00:00Z",
        timezone: "Asia/Jakarta"
      }
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      status: "resolved",
      start_at: "2026-11-25T13:15:00Z",
      end_at: "2026-11-25T16:00:00Z",
      source_window: "routine",
      timezone: "Asia/Jakarta"
    });
  });

  it("subtracts stored commitments and ignores client-supplied context", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    await saveAvailability(app, token);

    const commitment = await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("commitment") },
      payload: {
        title: "Rapat",
        start_at: "2026-11-25T13:30:00Z",
        end_at: "2026-11-25T14:00:00Z"
      }
    });
    expect(commitment.statusCode).toBe(201);

    const response = await app.inject({
      method: "POST",
      url: "/v1/time-resolutions",
      headers: bearer(token),
      payload: {
        start_at: "2026-11-25T13:00:00Z",
        end_at: "2026-11-25T16:00:00Z",
        timezone: "Asia/Jakarta",
        commitments: [{ start_at: "2026-11-25T13:00:00Z", end_at: "2026-11-25T16:00:00Z" }],
        availability: { sleep_start: "00:00", sleep_end: "00:01" }
      }
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      status: "resolved",
      start_at: "2026-11-25T13:00:00Z",
      end_at: "2026-11-25T13:30:00Z",
      source_window: "explicit",
      requires_confirmation: true
    });
  });

  it("returns needs_clarification for an unknown expression", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const response = await app.inject({
      method: "POST",
      url: "/v1/time-resolutions",
      headers: bearer(token),
      payload: {
        expression: "ntar sore",
        now: "2026-11-25T13:00:00Z",
        timezone: "Asia/Jakarta"
      }
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().status).toBe("needs_clarification");
  });

  it("rejects an invalid explicit window with INVALID_TIME_WINDOW", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const response = await app.inject({
      method: "POST",
      url: "/v1/time-resolutions",
      headers: bearer(token),
      payload: {
        start_at: "2026-11-25T16:00:00Z",
        end_at: "2026-11-25T15:00:00Z",
        timezone: "Asia/Jakarta"
      }
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().code).toBe("INVALID_TIME_WINDOW");
  });

  it("rejects an invalid IANA timezone", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const response = await app.inject({
      method: "POST",
      url: "/v1/time-resolutions",
      headers: bearer(token),
      payload: { expression: "malam ini", timezone: "Mars/Olympus" }
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().code).toBe("VALIDATION_FAILED");
  });

  it("keeps raw expressions out of audit details", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    await saveAvailability(app, token);

    const response = await app.inject({
      method: "POST",
      url: "/v1/time-resolutions",
      headers: bearer(token),
      payload: {
        expression: "malam ini",
        now: "2026-11-25T13:00:00Z",
        timezone: "Asia/Jakarta"
      }
    });
    expect(response.statusCode).toBe(201);

    const audits = app.db
      .query("SELECT details FROM audit_events WHERE action = 'time_resolution.create'")
      .all() as Array<{ details: string }>;
    expect(audits).toHaveLength(1);

    const details = JSON.parse(audits[0].details) as Record<string, unknown>;
    expect(details.status).toBe("resolved");
    expect(details.source_window).toBe("routine");
    expect(audits[0].details).not.toContain("malam ini");
  });
});
