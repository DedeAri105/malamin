import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { bearer, registerAccount } from "./support";

type PairingContext = { app: FastifyInstance; directory: string };

let context: PairingContext | null = null;

async function setup(): Promise<PairingContext> {
  const directory = mkdtempSync(join(tmpdir(), "malamin-pairing-"));
  const app = await createApp({
    databasePath: join(directory, "test.sqlite"),
    credentialsDir: join(directory, "credentials")
  });
  await app.ready();
  context = { app, directory };
  return context;
}

afterEach(async () => {
  if (context) {
    await context.app.close();
    try {
      rmSync(context.directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EBUSY")) throw error;
    }
    context = null;
  }
});

function pairingRows(app: FastifyInstance): Array<{
  token_hash: string;
  expires_at: string;
  consumed_at: string | null;
}> {
  return app.db
    .query("SELECT token_hash, expires_at, consumed_at FROM device_pairing_tokens")
    .all() as Array<{ token_hash: string; expires_at: string; consumed_at: string | null }>;
}

async function createPairingToken(
  app: FastifyInstance,
  sessionToken: string
): Promise<{ token: string; expires_at: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/v1/auth/pairing-tokens",
    headers: bearer(sessionToken)
  });
  expect(response.statusCode).toBe(200);
  return response.json() as { token: string; expires_at: string };
}

describe("device pairing routes", () => {
  it("uses the forwarded HTTPS protocol for pairing_url_hint behind a proxy", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const created = await app.inject({
      method: "POST",
      url: "/v1/auth/pairing-tokens",
      headers: {
        ...bearer(token),
        host: "localhost:3040",
        "x-forwarded-proto": "https"
      }
    });

    expect(created.statusCode).toBe(200);
    expect(created.json().pairing_url_hint).toBe("https://localhost:3040/v1/auth/pair");
  });

  it("creates a one-time token, pairs a device, and the new session works", async () => {
    const { app } = await setup();
    const { token, body } = await registerAccount(app);

    const unauthorized = await app.inject({
      method: "POST",
      url: "/v1/auth/pairing-tokens"
    });
    expect(unauthorized.statusCode).toBe(401);

    const created = await app.inject({
      method: "POST",
      url: "/v1/auth/pairing-tokens",
      headers: bearer(token)
    });
    expect(created.statusCode).toBe(200);
    expect(created.headers["cache-control"]).toBe("no-store");
    const pairing = created.json() as { token: string; expires_at: string };

    expect(pairing.token).toEqual(expect.any(String));
    expect(Date.parse(pairing.expires_at)).toBeGreaterThan(Date.now());
    expect(Date.parse(pairing.expires_at) - Date.now()).toBeLessThanOrEqual(5 * 60 * 1000);

    const rows = pairingRows(app);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token_hash).toBe(createHash("sha256").update(pairing.token).digest("hex"));
    expect(JSON.stringify(rows)).not.toContain(pairing.token);

    const paired = await app.inject({
      method: "POST",
      url: "/v1/auth/pair",
      payload: { token: pairing.token, device_name: "Pixel 9" }
    });
    expect(paired.statusCode).toBe(201);
    const session = paired.json() as { token: string; account: { id: string } };
    expect(session.account.id).toBe(body.account.id);

    const probe = await app.inject({
      method: "GET",
      url: "/v1/devices",
      headers: bearer(session.token)
    });
    expect(probe.statusCode).toBe(200);
    const devices = probe.json() as {
      items: Array<{ device_name: string; is_current: boolean }>;
    };
    expect(devices.items).toContainEqual(
      expect.objectContaining({ device_name: "Pixel 9", is_current: true })
    );

    const replay = await app.inject({
      method: "POST",
      url: "/v1/auth/pair",
      payload: { token: pairing.token }
    });
    expect(replay.statusCode).toBe(401);
    expect(pairingRows(app)[0]?.consumed_at).not.toBeNull();
  });

  it("returns 410 for an expired token and leaves it unconsumed", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const pairing = await createPairingToken(app, token);

    app.db
      .prepare("UPDATE device_pairing_tokens SET expires_at = ?")
      .run("2000-01-01T00:00:00.000Z");

    const expired = await app.inject({
      method: "POST",
      url: "/v1/auth/pair",
      payload: { token: pairing.token }
    });
    expect(expired.statusCode).toBe(410);
    expect(pairingRows(app)[0]?.consumed_at).toBeNull();
  });

  it("returns 401 for an unknown token", async () => {
    const { app } = await setup();

    const unknown = await app.inject({
      method: "POST",
      url: "/v1/auth/pair",
      payload: { token: "not-a-real-token" }
    });
    expect(unknown.statusCode).toBe(401);
  });

  it("validates the exchange payload", async () => {
    const { app } = await setup();

    const invalid = await app.inject({
      method: "POST",
      url: "/v1/auth/pair",
      payload: { token: "   " }
    });
    expect(invalid.statusCode).toBe(422);
    expect(invalid.json().code).toBe("VALIDATION_FAILED");
  });
  it("prunes expired pairing tokens when creating a new token", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const account = app.db.query("SELECT account_id FROM sessions LIMIT 1").get() as {
      account_id: string;
    };
    const expiredHash = createHash("sha256").update("expired-pairing-token").digest("hex");
    app.db
      .query(
        "INSERT INTO device_pairing_tokens (id, account_id, token_hash, device_hint, expires_at, consumed_at, created_at) VALUES (?, ?, ?, NULL, ?, NULL, ?)"
      )
      .run("dpt_expired", account.account_id, expiredHash, "2020-01-01T00:00:00Z", "2020-01-01T00:00:00Z");

    await createPairingToken(app, token);

    expect(pairingRows(app).some((row) => row.token_hash === expiredHash)).toBe(false);
  });
});
