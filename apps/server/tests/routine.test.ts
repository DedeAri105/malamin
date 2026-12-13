import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, bearer, idempotencyKey, registerAccount, type TestApp } from "./support";

let context: TestApp | null = null;

async function setup(): Promise<TestApp> {
  context = await createTestApp();
  return context;
}

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

const availabilityPayload = {
  timezone: "Asia/Jakarta",
  sleep_start: "23:00",
  sleep_end: "06:00",
  quiet_hours_start: "22:00",
  quiet_hours_end: "06:00",
  weekly_windows: [{ day: 4, start: "06:00", end: "09:00" }]
};

describe("availability", () => {
  it("creates first and then updates with If-Match", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const empty = await app.inject({
      method: "GET",
      url: "/v1/availability",
      headers: bearer(token)
    });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toBeNull();

    const created = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("availability") },
      payload: availabilityPayload
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({ ...availabilityPayload, version: 1 });
    expect(created.headers.etag).toBe('"v1"');

    const read = await app.inject({
      method: "GET",
      url: "/v1/availability",
      headers: bearer(token)
    });
    expect(read.headers.etag).toBe('"v1"');
    expect(read.json().quiet_hours_start).toBe("22:00");
    expect(read.json().quiet_hours_end).toBe("06:00");

    const missingVersion = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("availability") },
      payload: availabilityPayload
    });
    expect(missingVersion.statusCode).toBe(400);
    expect(missingVersion.json().code).toBe("INVALID_REQUEST");

    const createAgain = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("availability"),
        "if-none-match": "*"
      },
      payload: availabilityPayload
    });
    expect(createAgain.statusCode).toBe(412);
    expect(createAgain.json().code).toBe("SYNC_CONFLICT");

    const updated = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("availability"),
        "if-match": '"v1"'
      },
      payload: { ...availabilityPayload, quiet_hours_start: "21:30", quiet_hours_end: "05:30" }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().version).toBe(2);
    expect(updated.json().quiet_hours_start).toBe("21:30");
    expect(updated.json().quiet_hours_end).toBe("05:30");
    expect(updated.headers.etag).toBe('"v2"');
  });

  it("requires If-None-Match: * when creating availability", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const wrongIfMatch = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("availability"),
        "if-match": '"v1"'
      },
      payload: availabilityPayload
    });
    expect(wrongIfMatch.statusCode).toBe(412);

    const wrongIfNoneMatch = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("availability"),
        "if-none-match": '"v5"'
      },
      payload: availabilityPayload
    });
    expect(wrongIfNoneMatch.statusCode).toBe(400);
    expect(wrongIfNoneMatch.json().code).toBe("INVALID_REQUEST");

    const created = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("availability"),
        "if-none-match": "*"
      },
      payload: availabilityPayload
    });
    expect(created.statusCode).toBe(200);
    expect(created.json().version).toBe(1);
  });

  it("validates the timezone before storing", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const invalid = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("availability") },
      payload: { ...availabilityPayload, timezone: "Mars/Olympus" }
    });

    expect(invalid.statusCode).toBe(422);
    expect(invalid.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      details: { field: "timezone" }
    });
  });
});

describe("commitments", () => {
  it("stores mixed-precision timestamps in one comparable format", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const created = await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("commitment-precision") },
      payload: {
        title: "Rapat Singkat",
        start_at: "2026-11-26T09:00:00Z",
        end_at: "2026-11-26T09:00:00.500Z"
      }
    });

    expect(created.statusCode).toBe(201);
    expect(created.json().start_at).toBe("2026-11-26T09:00:00.000Z");
    expect(created.json().end_at).toBe("2026-11-26T09:00:00.500Z");
  });

  it("creates, updates, cancels, and validates commitments", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const created = await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("commitment") },
      payload: {
        title: "Rapat",
        start_at: "2026-11-26T09:00:00Z",
        end_at: "2026-11-26T10:00:00Z"
      }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      title: "Rapat",
      status: "active",
      source: "manual",
      version: 1
    });
    expect(created.headers.etag).toBe('"v1"');

    const listed = await app.inject({
      method: "GET",
      url: "/v1/commitments?status=active",
      headers: bearer(token)
    });
    expect(listed.json().items).toHaveLength(1);

    const updated = await app.inject({
      method: "PATCH",
      url: `/v1/commitments/${created.json().id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("commitment-update"),
        "if-match": '"v1"'
      },
      payload: { title: "Rapat Tim" }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().title).toBe("Rapat Tim");
    expect(updated.json().version).toBe(2);

    const invalidWindow = await app.inject({
      method: "PATCH",
      url: `/v1/commitments/${created.json().id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("commitment-invalid"),
        "if-match": '"v2"'
      },
      payload: { end_at: "2026-11-26T08:00:00Z" }
    });
    expect(invalidWindow.statusCode).toBe(422);
    expect(invalidWindow.json().code).toBe("VALIDATION_FAILED");

    const cancelled = await app.inject({
      method: "POST",
      url: `/v1/commitments/${created.json().id}/cancel`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("commitment-cancel"),
        "if-match": '"v2"'
      },
      payload: {}
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().status).toBe("cancelled");
    expect(cancelled.json().version).toBe(3);

    const patchCancelled = await app.inject({
      method: "PATCH",
      url: `/v1/commitments/${created.json().id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("commitment-patch-cancelled"),
        "if-match": '"v3"'
      },
      payload: { title: "Lagi" }
    });
    expect(patchCancelled.statusCode).toBe(409);

    const cancelAgain = await app.inject({
      method: "POST",
      url: `/v1/commitments/${created.json().id}/cancel`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("commitment-cancel-again"),
        "if-match": '"v3"'
      },
      payload: {}
    });
    expect(cancelAgain.statusCode).toBe(409);
  });

  it("rejects commitments that overlap another active commitment on create and update", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const first = await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("overlap-first") },
      payload: {
        title: "Rapat Pagi",
        start_at: "2026-11-26T09:00:00Z",
        end_at: "2026-11-26T10:00:00Z"
      }
    });
    expect(first.statusCode).toBe(201);

    const overlappingCreate = await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("overlap-create") },
      payload: {
        title: "Rapat Susulan",
        start_at: "2026-11-26T09:30:00Z",
        end_at: "2026-11-26T10:30:00Z"
      }
    });
    expect(overlappingCreate.statusCode).toBe(409);
    expect(overlappingCreate.json().code).toBe("CONSTRAINT_VIOLATION");

    const second = await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("overlap-second") },
      payload: {
        title: "Rapat Siang",
        start_at: "2026-11-26T11:00:00Z",
        end_at: "2026-11-26T12:00:00Z"
      }
    });
    expect(second.statusCode).toBe(201);

    const overlappingUpdate = await app.inject({
      method: "PATCH",
      url: `/v1/commitments/${second.json().id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("overlap-update"),
        "if-match": '"v1"'
      },
      payload: { start_at: "2026-11-26T09:30:00Z" }
    });
    expect(overlappingUpdate.statusCode).toBe(409);
    expect(overlappingUpdate.json().code).toBe("CONSTRAINT_VIOLATION");

    // Back-to-back ranges are allowed: overlap is half-open.
    const adjacentUpdate = await app.inject({
      method: "PATCH",
      url: `/v1/commitments/${second.json().id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("overlap-adjacent"),
        "if-match": '"v1"'
      },
      payload: { start_at: "2026-11-26T10:00:00Z", end_at: "2026-11-26T11:00:00Z" }
    });
    expect(adjacentUpdate.statusCode).toBe(200);
  });

  it("rejects a commitment created with an invalid window", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const invalid = await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("commitment") },
      payload: {
        title: "Terbalik",
        start_at: "2026-11-26T10:00:00Z",
        end_at: "2026-11-26T09:00:00Z"
      }
    });

    expect(invalid.statusCode).toBe(422);
    expect(invalid.json().code).toBe("VALIDATION_FAILED");
  });

  it("returns 404 for an unknown commitment", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const response = await app.inject({
      method: "POST",
      url: "/v1/commitments/cmt_missing/cancel",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("commitment-missing"),
        "if-match": '"v1"'
      },
      payload: {}
    });

    expect(response.statusCode).toBe(404);
  });
});
