import { afterEach, describe, expect, it } from "vitest";
import { bearer, createTestApp, idempotencyKey, registerAccount, type TestApp } from "./support";

let context: TestApp | null = null;

async function setup(): Promise<TestApp> {
  context = await createTestApp();
  return context;
}

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

const basePayload = {
  timezone: "Asia/Jakarta",
  sleep_start: "23:00",
  sleep_end: "06:00",
  quiet_hours_start: "22:00",
  quiet_hours_end: "06:00",
  weekly_windows: [{ day: 4, start: "06:00", end: "09:00" }]
};

const focusProfile = {
  focus_start: "19:00",
  focus_end: "22:00",
  preferred_session_minutes: 50,
  preferred_break_minutes: 10
};

describe("availability focus profile", () => {
  it("stores and returns the optional focus profile", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const created = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("availability") },
      payload: { ...basePayload, ...focusProfile }
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({ ...basePayload, ...focusProfile, version: 1 });

    const read = await app.inject({
      method: "GET",
      url: "/v1/availability",
      headers: bearer(token)
    });
    expect(read.json()).toMatchObject(focusProfile);
  });

  it("keeps the legacy payload valid and preserves focus fields when they are absent on update", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const created = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("availability") },
      payload: { ...basePayload, ...focusProfile }
    });
    expect(created.statusCode).toBe(200);

    const updated = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("availability"),
        "if-match": '"v1"'
      },
      payload: { ...basePayload, quiet_hours_start: "21:30" }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      ...focusProfile,
      quiet_hours_start: "21:30",
      version: 2
    });
  });

  it("clears a focus field sent as null without touching the others", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const created = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("availability") },
      payload: { ...basePayload, ...focusProfile }
    });
    expect(created.statusCode).toBe(200);

    const updated = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("availability"),
        "if-match": '"v1"'
      },
      payload: { ...basePayload, focus_start: null }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().focus_start).toBeUndefined();
    expect(updated.json()).toMatchObject({
      focus_end: focusProfile.focus_end,
      preferred_session_minutes: focusProfile.preferred_session_minutes,
      preferred_break_minutes: focusProfile.preferred_break_minutes
    });
  });

  it("rejects a focus value outside the allowed range", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const invalid = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("availability") },
      payload: { ...basePayload, preferred_session_minutes: 1 }
    });

    expect(invalid.statusCode).toBe(422);
    expect(invalid.json().code).toBe("VALIDATION_FAILED");
  });
});
