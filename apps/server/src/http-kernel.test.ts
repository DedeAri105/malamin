import { afterEach, describe, expect, it } from "vitest";
import {
  bearer,
  createTestApp,
  idempotencyKey,
  registerAccount,
  TEST_PIN,
  TEST_TIMEZONE,
  type TestApp
} from "./test-support";

let context: TestApp | null = null;

async function setup(): Promise<TestApp> {
  context = await createTestApp();
  return context;
}

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

describe("request context", () => {
  it("echoes a valid X-Request-Id", async () => {
    const { app } = await setup();
    const requestId = "req_test_123456";

    const response = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { "x-request-id": requestId }
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["x-request-id"]).toBe(requestId);
  });

  it("replaces a hostile X-Request-Id", async () => {
    const { app } = await setup();

    const response = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { "x-request-id": "bad id with spaces" }
    });

    const header = String(response.headers["x-request-id"]);
    expect(header).not.toBe("bad id with spaces");
    expect(header).toMatch(/^req_[0-9a-f]{32}$/);
  });

  it("uses the request id in error envelopes", async () => {
    const { app } = await setup();
    const requestId = "req_error_123456";

    const response = await app.inject({
      method: "GET",
      url: "/v1/does-not-exist",
      headers: { "x-request-id": requestId }
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: "NOT_FOUND", requestId });
    expect(response.headers["x-request-id"]).toBe(requestId);
  });
});

describe("local-only request guard", () => {
  it("rejects non-loopback Host headers", async () => {
    const { app } = await setup();

    const response = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { host: "evil.example" }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe("INVALID_REQUEST");
  });

  it("rejects non-loopback and null origins", async () => {
    const { app } = await setup();

    const remote = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { origin: "https://evil.example" }
    });
    expect(remote.statusCode).toBe(400);

    const opaque = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { origin: "null" }
    });
    expect(opaque.statusCode).toBe(400);
  });

  it("allows the local web origin", async () => {
    const { app } = await setup();

    const response = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { origin: "http://localhost:5173" }
    });

    expect(response.statusCode).toBe(200);
  });
});

describe("authentication rate limits", () => {
  it("limits repeated login attempts", async () => {
    const { app } = await setup();
    await registerAccount(app, { display_name: "Batas" });

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/v1/auth/sessions",
        payload: { display_name: "Batas", pin: "999999" }
      });
      expect(response.statusCode).toBe(401);
    }

    const blocked = await app.inject({
      method: "POST",
      url: "/v1/auth/sessions",
      payload: { display_name: "Batas", pin: TEST_PIN }
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().code).toBe("RATE_LIMITED");
    expect(blocked.headers["retry-after"]).toBeDefined();
  }, 20000);

  it("limits repeated registration attempts", async () => {
    const { app } = await setup();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: {
          display_name: `Pendaftar ${attempt}`,
          timezone: TEST_TIMEZONE,
          pin: TEST_PIN
        }
      });
      expect(response.statusCode).toBe(attempt === 0 ? 201 : 409);
    }

    const blocked = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: { display_name: "Keenam", timezone: TEST_TIMEZONE, pin: TEST_PIN }
    });
    expect(blocked.statusCode).toBe(429);
  }, 20000);

  it("limits repeated device pairing attempts", async () => {
    const { app } = await setup();
    await registerAccount(app, { display_name: "Pairing" });

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/v1/devices/pair",
        payload: { device_name: "HP", display_name: "Pairing", pin: "999999" }
      });
      expect(response.statusCode).toBe(401);
    }

    const blocked = await app.inject({
      method: "POST",
      url: "/v1/devices/pair",
      payload: { device_name: "HP", display_name: "Pairing", pin: TEST_PIN }
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().code).toBe("RATE_LIMITED");
  }, 20000);
});

describe("idempotency", () => {
  it("replays the original response and rejects a different payload", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const key = idempotencyKey("area");
    const payload = { type: "work", display_name: "Kerja" };
    const headers = { ...bearer(token), "idempotency-key": key };

    const first = await app.inject({
      method: "POST",
      url: "/v1/areas",
      headers,
      payload
    });
    expect(first.statusCode).toBe(201);

    const replay = await app.inject({
      method: "POST",
      url: "/v1/areas",
      headers,
      payload
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.json()).toEqual(first.json());
    expect(replay.headers.etag).toBe(first.headers.etag);

    const conflict = await app.inject({
      method: "POST",
      url: "/v1/areas",
      headers,
      payload: { type: "work", display_name: "Kerja Lain" }
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().code).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("requires a valid Idempotency-Key on mutations", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const missing = await app.inject({
      method: "POST",
      url: "/v1/areas",
      headers: bearer(token),
      payload: { type: "work", display_name: "Kerja" }
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().code).toBe("INVALID_REQUEST");

    const malformed = await app.inject({
      method: "POST",
      url: "/v1/areas",
      headers: { ...bearer(token), "idempotency-key": "abc" },
      payload: { type: "work", display_name: "Kerja" }
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().code).toBe("INVALID_REQUEST");
  });
});

describe("ETag and If-Match", () => {
  it("requires If-Match and reports stale versions as 412 SYNC_CONFLICT", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const created = await app.inject({
      method: "POST",
      url: "/v1/areas",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("create") },
      payload: { type: "work", display_name: "Kerja" }
    });
    expect(created.statusCode).toBe(201);
    expect(created.headers.etag).toBe('"v1"');
    const areaId = created.json().id;

    const missing = await app.inject({
      method: "PATCH",
      url: `/v1/areas/${areaId}`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("missing") },
      payload: { display_name: "Baru" }
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().code).toBe("INVALID_REQUEST");

    const stale = await app.inject({
      method: "PATCH",
      url: `/v1/areas/${areaId}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("stale"),
        "if-match": '"v99"'
      },
      payload: { display_name: "Baru" }
    });
    expect(stale.statusCode).toBe(412);
    expect(stale.json().code).toBe("SYNC_CONFLICT");

    const validKey = idempotencyKey("valid");
    const updated = await app.inject({
      method: "PATCH",
      url: `/v1/areas/${areaId}`,
      headers: { ...bearer(token), "idempotency-key": validKey, "if-match": '"v1"' },
      payload: { display_name: "Baru" }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().version).toBe(2);
    expect(updated.headers.etag).toBe('"v2"');
  });

  it("replays before validating If-Match on the new version", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const key = idempotencyKey("replay");

    const created = await app.inject({
      method: "POST",
      url: "/v1/areas",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("create") },
      payload: { type: "work", display_name: "Kerja" }
    });
    const areaId = created.json().id;

    const first = await app.inject({
      method: "PATCH",
      url: `/v1/areas/${areaId}`,
      headers: { ...bearer(token), "idempotency-key": key, "if-match": '"v1"' },
      payload: { display_name: "Sekali" }
    });
    expect(first.statusCode).toBe(200);

    const replay = await app.inject({
      method: "PATCH",
      url: `/v1/areas/${areaId}`,
      headers: { ...bearer(token), "idempotency-key": key, "if-match": '"v1"' },
      payload: { display_name: "Sekali" }
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(first.json());

    const listed = await app.inject({
      method: "GET",
      url: "/v1/areas",
      headers: bearer(token)
    });
    const current = listed
      .json()
      .items.find((item: { id: string }) => item.id === areaId);
    expect(current.version).toBe(2);
  });
});

describe("cursor pagination", () => {
  it("walks Area pages without duplicates", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    for (const name of ["Kedua"]) {
      const created = await app.inject({
        method: "POST",
        url: "/v1/areas",
        headers: { ...bearer(token), "idempotency-key": idempotencyKey("page") },
        payload: { type: "project", display_name: name }
      });
      expect(created.statusCode).toBe(201);
    }

    const first = await app.inject({
      method: "GET",
      url: "/v1/areas?limit=1",
      headers: bearer(token)
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().items).toHaveLength(1);
    expect(first.json().has_more).toBe(true);
    expect(typeof first.json().next_cursor).toBe("string");

    const second = await app.inject({
      method: "GET",
      url: `/v1/areas?limit=1&cursor=${encodeURIComponent(first.json().next_cursor)}`,
      headers: bearer(token)
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().items).toHaveLength(1);
    expect(second.json().items[0].id).not.toBe(first.json().items[0].id);
    expect(second.json().has_more).toBe(false);
    expect(second.json().next_cursor).toBeNull();

    const invalid = await app.inject({
      method: "GET",
      url: "/v1/areas?cursor=not-a-cursor",
      headers: bearer(token)
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().code).toBe("INVALID_REQUEST");
  });
});
