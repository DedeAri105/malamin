import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import type { FastifyInstance } from "fastify";
import { resetAccountConfirmationText } from "@malamin/core";
import { describe, expect, it } from "vitest";
import { EncryptedCredentialStore } from "../src/ai/credential-store";
import { createEnvMasterKeyProtector } from "../src/ai/env-key-protector";
import { resetPinInDb } from "../src/cli/reset-pin";
import { useTestApp } from "./helpers/app";
import {
  bearer,
  idempotencyKey,
  registerAccount,
  TEST_MASTER_KEY,
  TEST_PIN,
  TEST_TIMEZONE
} from "./support";

const setup = useTestApp();

const NEW_PIN = "654321";
const CLI_PIN = "246810";
const FAKE_API_KEY = "sk-reset-fixture-key-1234567890";

function login(app: FastifyInstance, displayName: string, pin: string) {
  return app.inject({
    method: "POST",
    url: "/v1/auth/sessions",
    payload: { display_name: displayName, pin }
  });
}

async function createCommitment(app: FastifyInstance, token: string, title: string) {
  const response = await app.inject({
    method: "POST",
    url: "/v1/commitments",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("commitment") },
    payload: {
      title,
      start_at: "2030-01-06T09:00:00.000Z",
      end_at: "2030-01-06T10:00:00.000Z"
    }
  });
  expect(response.statusCode).toBe(201);
  return response.json() as { id: string; title: string };
}

async function saveFakeCredential(credentialsDir: string): Promise<string> {
  const store = new EncryptedCredentialStore(
    credentialsDir,
    createEnvMasterKeyProtector(TEST_MASTER_KEY)
  );
  await store.modify("openai", async () => ({ type: "api_key", key: FAKE_API_KEY }));
  const filePath = join(credentialsDir, "openai.cred.json");
  expect(existsSync(filePath)).toBe(true);
  expect(readFileSync(filePath, "utf8")).not.toContain(FAKE_API_KEY);
  return filePath;
}

function countRows(db: Database, table: string): number {
  const row = db.query(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number };
  return row.count;
}

function pinHashOf(db: Database, accountId: string): string {
  const row = db.query("SELECT pin_hash FROM users WHERE id = ?").get(accountId) as {
    pin_hash: string;
  } | null;
  if (!row) throw new Error("user row missing");
  return row.pin_hash;
}

describe("change-pin", () => {
  it("changes the PIN so the new PIN logs in and the old PIN no longer does", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app, { display_name: "Ubah PIN" });

    const changed = await app.inject({
      method: "POST",
      url: "/v1/auth/change-pin",
      headers: bearer(token),
      payload: { current_pin: TEST_PIN, new_pin: NEW_PIN }
    });
    expect(changed.statusCode).toBe(204);
    expect(changed.body).not.toContain(TEST_PIN);
    expect(changed.body).not.toContain(NEW_PIN);

    const oldLogin = await login(app, "Ubah PIN", TEST_PIN);
    expect(oldLogin.statusCode).toBe(401);
    expect(oldLogin.json().code).toBe("AUTH_REQUIRED");
    expect(oldLogin.body).not.toContain(TEST_PIN);

    const newLogin = await login(app, "Ubah PIN", NEW_PIN);
    expect(newLogin.statusCode).toBe(201);
    expect(newLogin.json().token).toBeTruthy();

    // The session that performed the change is not revoked.
    const bootstrap = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: bearer(token)
    });
    expect(bootstrap.statusCode).toBe(200);
  });

  it("rejects a wrong current PIN and leaves the PIN unchanged", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app, { display_name: "PIN Salah" });

    const wrong = await app.inject({
      method: "POST",
      url: "/v1/auth/change-pin",
      headers: bearer(token),
      payload: { current_pin: "999999", new_pin: NEW_PIN }
    });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().code).toBe("AUTH_REQUIRED");
    expect(wrong.body).not.toContain("999999");
    expect(wrong.body).not.toContain(NEW_PIN);

    const unauthenticated = await app.inject({
      method: "POST",
      url: "/v1/auth/change-pin",
      payload: { current_pin: TEST_PIN, new_pin: NEW_PIN }
    });
    expect(unauthenticated.statusCode).toBe(401);

    expect((await login(app, "PIN Salah", TEST_PIN)).statusCode).toBe(201);
    expect((await login(app, "PIN Salah", NEW_PIN)).statusCode).toBe(401);
  });
});

describe("reset-account", () => {
  it("deletes all user data and credential files, then allows a fresh registration", async () => {
    const { app, credentialsDir } = await setup();
    const { token } = await registerAccount(app, { display_name: "Reset Semua" });
    await createCommitment(app, token, "Komitmen sebelum reset");
    const credentialPath = await saveFakeCredential(credentialsDir);

    // Point the route's credential-directory resolution at this test app's
    // credentialsDir (production derives it from MALAMIN_CREDENTIALS_DIR or
    // the database location; restore the env var immediately afterwards).
    const previousCredDir = process.env.MALAMIN_CREDENTIALS_DIR;
    process.env.MALAMIN_CREDENTIALS_DIR = credentialsDir;
    let status = 0;
    let body: unknown = null;
    let setCookie: unknown;
    try {
      const reset = await app.inject({
        method: "POST",
        url: "/v1/auth/reset-account",
        headers: bearer(token),
        payload: { pin: TEST_PIN, confirmation_text: resetAccountConfirmationText }
      });
      status = reset.statusCode;
      body = reset.json();
      setCookie = reset.headers["set-cookie"];
      expect(reset.body).not.toContain(FAKE_API_KEY);
      expect(reset.body).not.toContain(TEST_PIN);
    } finally {
      if (previousCredDir === undefined) {
        delete process.env.MALAMIN_CREDENTIALS_DIR;
      } else {
        process.env.MALAMIN_CREDENTIALS_DIR = previousCredDir;
      }
    }

    expect(status).toBe(200);
    expect(body).toEqual({ reset: true });
    expect(String(setCookie)).toContain("malamin_session=");
    expect(String(setCookie)).toContain("Max-Age=0");

    expect(existsSync(credentialPath)).toBe(false);
    expect(countRows(app.db, "users")).toBe(0);
    expect(countRows(app.db, "sessions")).toBe(0);
    expect(countRows(app.db, "commitments")).toBe(0);
    expect(countRows(app.db, "tasks")).toBe(0);
    expect(countRows(app.db, "areas")).toBe(0);
    expect(countRows(app.db, "schema_migrations")).toBeGreaterThan(0);

    const statusResponse = await app.inject({ method: "GET", url: "/v1/auth/status" });
    expect(statusResponse.json()).toEqual({ account_exists: false });

    const stale = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: bearer(token)
    });
    expect(stale.statusCode).toBe(401);

    const fresh = await registerAccount(app, { display_name: "Reset Semua" });
    const bootstrap = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: bearer(fresh.token)
    });
    expect(bootstrap.statusCode).toBe(200);
    expect(bootstrap.json().commitments).toEqual([]);
  });

  it("keeps all data when the confirmation text or the PIN is wrong", async () => {
    const { app, credentialsDir } = await setup();
    const { token } = await registerAccount(app, { display_name: "Reset Tolak" });
    await createCommitment(app, token, "Komitmen tetap ada");
    const credentialPath = await saveFakeCredential(credentialsDir);

    const wrongConfirmation = await app.inject({
      method: "POST",
      url: "/v1/auth/reset-account",
      headers: bearer(token),
      payload: { pin: TEST_PIN, confirmation_text: "HAPUS" }
    });
    expect(wrongConfirmation.statusCode).toBe(422);
    expect(wrongConfirmation.json().code).toBe("VALIDATION_FAILED");
    expect(wrongConfirmation.body).not.toContain(FAKE_API_KEY);

    const wrongPin = await app.inject({
      method: "POST",
      url: "/v1/auth/reset-account",
      headers: bearer(token),
      payload: { pin: "999999", confirmation_text: resetAccountConfirmationText }
    });
    expect(wrongPin.statusCode).toBe(401);
    expect(wrongPin.body).not.toContain("999999");

    const bootstrap = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: bearer(token)
    });
    expect(bootstrap.statusCode).toBe(200);
    expect(bootstrap.json().commitments).toHaveLength(1);
    expect(bootstrap.json().commitments[0].title).toBe("Komitmen tetap ada");

    const statusResponse = await app.inject({ method: "GET", url: "/v1/auth/status" });
    expect(statusResponse.json()).toEqual({ account_exists: true });
    expect(existsSync(credentialPath)).toBe(true);
    expect((await login(app, "Reset Tolak", TEST_PIN)).statusCode).toBe(201);
  });
});

describe("cli reset-pin helper", () => {
  it("changes the PIN, revokes old sessions and keeps other data intact", async () => {
    const { app } = await setup();
    const { token, body } = await registerAccount(app, { display_name: "Reset CLI" });
    await createCommitment(app, token, "Komitmen CLI");
    const accountId = body.account.id;
    const originalHash = pinHashOf(app.db, accountId);

    await expect(resetPinInDb(app.db, "12345")).rejects.toThrow(/6-12 digit/);
    expect(pinHashOf(app.db, accountId)).toBe(originalHash);

    await resetPinInDb(app.db, CLI_PIN);

    expect(pinHashOf(app.db, accountId)).not.toBe(originalHash);
    expect(pinHashOf(app.db, accountId)).not.toContain(CLI_PIN);
    expect(countRows(app.db, "sessions")).toBe(0);

    const stale = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: bearer(token)
    });
    expect(stale.statusCode).toBe(401);

    const oldLogin = await login(app, "Reset CLI", TEST_PIN);
    expect(oldLogin.statusCode).toBe(401);
    expect(oldLogin.body).not.toContain(CLI_PIN);

    const newLogin = await login(app, "Reset CLI", CLI_PIN);
    expect(newLogin.statusCode).toBe(201);

    const bootstrap = await app.inject({
      method: "GET",
      url: "/v1/bootstrap",
      headers: bearer(newLogin.json().token)
    });
    expect(bootstrap.statusCode).toBe(200);
    expect(bootstrap.json().commitments).toHaveLength(1);
    expect(bootstrap.json().commitments[0].title).toBe("Komitmen CLI");
  });

  it("refuses to run when no local account exists", async () => {
    const { app } = await setup();

    await expect(resetPinInDb(app.db, CLI_PIN)).rejects.toThrow(/tepat 1 akun/);
    expect(countRows(app.db, "users")).toBe(0);
  });

  it("refuses to run when more than one local account exists", async () => {
    const { app } = await setup();
    const { body } = await registerAccount(app, { display_name: "Akun Satu" });
    const createdAt = new Date().toISOString();
    app.db
      .prepare(
        `INSERT INTO users
           (id, display_name, pin_hash, timezone, onboarding_completed, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run("usr_second_test", "Akun Kedua", "bukan-hash", TEST_TIMEZONE, 0, 1, createdAt, createdAt);

    const originalHash = pinHashOf(app.db, body.account.id);
    await expect(resetPinInDb(app.db, CLI_PIN)).rejects.toThrow(/tepat 1 akun/);
    expect(pinHashOf(app.db, body.account.id)).toBe(originalHash);
    expect((await login(app, "Akun Satu", TEST_PIN)).statusCode).toBe(201);
  });
});
