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

describe("account and session lifecycle", () => {
  it("reports whether the local account exists without creating a session", async () => {
    const { app } = await setup();

    const empty = await app.inject({ method: "GET", url: "/v1/auth/status" });
    expect(empty.statusCode).toBe(200);
    expect(empty.headers["cache-control"]).toBe("no-store");
    expect(empty.json()).toEqual({ account_exists: false });

    await registerAccount(app);

    const existing = await app.inject({ method: "GET", url: "/v1/auth/status" });
    expect(existing.statusCode).toBe(200);
    expect(existing.json()).toEqual({ account_exists: true });
    expect(existing.headers["set-cookie"]).toBeUndefined();
  });

  it("registers the single local account with a default Area and initial session", async () => {
    const { app } = await setup();

    const response = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: {
        display_name: "Raka",
        timezone: TEST_TIMEZONE,
        pin: TEST_PIN
      }
    });

    expect(response.statusCode).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");

    const body = response.json();
    expect(typeof body.token).toBe("string");
    expect(body.token.length).toBeGreaterThan(20);
    expect(body.account.display_name).toBe("Raka");
    expect(body.account.timezone).toBe(TEST_TIMEZONE);
    expect(body.account.onboarding_completed).toBe(false);
    expect(body.expires_at > body.account.created_at).toBe(true);
    expect(body).not.toHaveProperty("pin");
    expect(body.account).not.toHaveProperty("pin_hash");

    const bootstrap = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: bearer(body.token)
    });

    expect(bootstrap.statusCode).toBe(200);
    const state = bootstrap.json();
    expect(state).not.toHaveProperty("areas");
    expect(state.availability).toBeNull();
    expect(state.commitments).toEqual([]);
    expect(state.active_session.device_name).toBe("Web Browser");

    const internalArea = app.db
      .query("SELECT display_name, is_default, status FROM areas WHERE account_id = ?")
      .get(body.account.id) as { display_name: string; is_default: number; status: string } | null;
    expect(internalArea).toEqual({
      display_name: "Pribadi",
      is_default: 1,
      status: "active"
    });
  });

  it("refuses a second local account", async () => {
    const { app } = await setup();
    await registerAccount(app);

    const response = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: {
        display_name: "Orang Lain",
        timezone: TEST_TIMEZONE,
        pin: "654321"
      }
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: "CONSTRAINT_VIOLATION",
      details: { reason: "account_exists" }
    });
  });

  it("logs in with the PIN and rejects a wrong PIN without leaking it", async () => {
    const { app } = await setup();
    const { body } = await registerAccount(app, { display_name: "Sari" });

    const success = await app.inject({
      method: "POST",
      url: "/v1/auth/sessions",
      payload: { display_name: "Sari", pin: TEST_PIN }
    });
    expect(success.statusCode).toBe(201);
    expect(success.json().token).not.toBe(body.token);

    const failure = await app.inject({
      method: "POST",
      url: "/v1/auth/sessions",
      payload: { display_name: "Sari", pin: "999999" }
    });
    expect(failure.statusCode).toBe(401);
    expect(failure.json().code).toBe("AUTH_REQUIRED");
    expect(failure.body).not.toContain("999999");
  });

  it("keeps the session across a reload with an HttpOnly cookie and clears it on logout", async () => {
    const { app } = await setup();
    const registered = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: { display_name: "Nadia", timezone: TEST_TIMEZONE, pin: TEST_PIN }
    });
    expect(registered.statusCode).toBe(201);

    const setCookie = registered.headers["set-cookie"];
    const cookieHeader = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    expect(cookieHeader).toBeTruthy();
    const cookieValue = String(cookieHeader);
    expect(cookieValue).toContain("malamin_session=");
    expect(cookieValue).toContain("HttpOnly");
    expect(cookieValue).toContain("SameSite=Strict");

    const sessionCookie = cookieValue.split(";")[0] as string;

    // Cookie alone authenticates (what a browser sends after a reload)
    const bootstrap = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: { cookie: sessionCookie }
    });
    expect(bootstrap.statusCode).toBe(200);

    // A cookie-authenticated cross-site mutation is rejected
    const crossSite = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: {
        cookie: sessionCookie,
        "sec-fetch-site": "cross-site",
        "idempotency-key": idempotencyKey("xsite")
      },
      payload: { title: "Harus ditolak" }
    });
    expect(crossSite.statusCode).toBe(401);

    const logout = await app.inject({
      method: "DELETE",
      url: "/v1/auth/sessions/current",
      headers: { cookie: sessionCookie }
    });
    expect(logout.statusCode).toBe(204);
    const clearedCookie = String(logout.headers["set-cookie"]);
    expect(clearedCookie).toContain("Max-Age=0");

    const afterLogout = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: { cookie: sessionCookie }
    });
    expect(afterLogout.statusCode).toBe(401);
  });

  it("requires a Bearer token for protected routes", async () => {
    const { app } = await setup();

    const response = await app.inject({ method: "GET", url: "/v1/bootstrap" });

    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe("AUTH_REQUIRED");
  });

  it("rejects a revoked session immediately", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const revocation = await app.inject({
      method: "DELETE",
      url: "/v1/auth/sessions/current",
      headers: bearer(token)
    });
    expect(revocation.statusCode).toBe(204);

    const bootstrap = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: bearer(token)
    });
    expect(bootstrap.statusCode).toBe(401);
    expect(bootstrap.json().code).toBe("SESSION_EXPIRED");
  });

  it("rejects an expired session", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    app.db
      .prepare("UPDATE sessions SET expires_at = ?")
      .run("2000-01-01T00:00:00.000Z");

    const bootstrap = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: bearer(token)
    });
    expect(bootstrap.statusCode).toBe(401);
    expect(bootstrap.json().code).toBe("SESSION_EXPIRED");
  });

  it("treats onboarding changes as idempotent mutations", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const key = idempotencyKey("onboarding");
    const initialEtag = '"v1"';

    const complete = await app.inject({
      method: "POST",
      url: "/v1/onboarding/complete",
      headers: { ...bearer(token), "idempotency-key": key, "if-match": initialEtag },
      payload: {}
    });
    expect(complete.statusCode).toBe(200);
    expect(complete.json().onboarding_completed).toBe(true);
    expect(complete.json().version).toBe(2);
    expect(complete.headers.etag).toBe('"v2"');

    const replay = await app.inject({
      method: "POST",
      url: "/v1/onboarding/complete",
      headers: { ...bearer(token), "idempotency-key": key, "if-match": initialEtag },
      payload: {}
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(complete.json());

    const stored = app.db.query("SELECT version FROM users").get() as { version: number };
    expect(stored.version).toBe(2);

    const restart = await app.inject({
      method: "POST",
      url: "/v1/onboarding/restart",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("restart"),
        "if-match": '"v2"'
      },
      payload: {}
    });
    expect(restart.statusCode).toBe(200);
    expect(restart.json().onboarding_completed).toBe(false);
    expect(restart.json().version).toBe(3);
  });
});

describe("device session foundation", () => {
  it("pairs a device, lists safe metadata, and revokes it", async () => {
    const { app } = await setup();
    const { token, body } = await registerAccount(app, { display_name: "Nadia" });

    const initial = await app.inject({
      method: "GET",
      url: "/v1/devices",
      headers: bearer(token)
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json().items).toHaveLength(1);
    expect(initial.json().items[0].is_current).toBe(true);
    expect(initial.body).not.toContain(token);
    expect(initial.body).not.toContain("token_hash");

    const pairing = await app.inject({
      method: "POST",
      url: "/v1/devices/pair",
      payload: {
        device_name: "Pixel Uji",
        display_name: "Nadia",
        pin: TEST_PIN
      },
      headers: { "user-agent": "Mozilla/5.0 (Linux; Android 15)" }
    });
    expect(pairing.statusCode).toBe(201);
    expect(pairing.headers["cache-control"]).toBe("no-store");
    const pairedToken = pairing.json().token;

    const listed = await app.inject({
      method: "GET",
      url: "/v1/devices",
      headers: bearer(token)
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().items).toHaveLength(2);
    const paired = listed
      .json()
      .items.find((item: { device_name: string }) => item.device_name === "Pixel Uji");
    expect(paired).toMatchObject({ platform: "android", is_current: false });
    expect(listed.body).not.toContain(pairedToken);
    expect(listed.body).not.toContain(TEST_PIN);

    const revoked = await app.inject({
      method: "DELETE",
      url: `/v1/devices/${paired.id}`,
      headers: bearer(token)
    });
    expect(revoked.statusCode).toBe(204);

    const pairedSession = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: bearer(pairedToken)
    });
    expect(pairedSession.statusCode).toBe(401);
    expect(pairedSession.json().code).toBe("SESSION_EXPIRED");

    expect(body.account.display_name).toBe("Nadia");
  });
});
