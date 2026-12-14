import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CredentialStore, MutableModels } from "@earendil-works/pi-ai";
import type { FastifyInstance } from "fastify";
import type { SessionResponse } from "@malamin/core";
import type { AgentLimits } from "../src/config";
import { createApp } from "../src/app";
import { EncryptedCredentialStore } from "../src/ai/credential-store";
import { createEnvMasterKeyProtector } from "../src/ai/env-key-protector";

export type TestApp = {
  app: FastifyInstance;
  databasePath: string;
  credentialsDir: string;
  close: () => Promise<void>;
};

export const TEST_PIN = "123456";
export const TEST_TIMEZONE = "Asia/Jakarta";
/** 32-byte base64 key used only by tests; never a real credential. */
export const TEST_MASTER_KEY = Buffer.alloc(32, 7).toString("base64");

export async function createTestApp(
  options: {
    clock?: () => Date;
    credentials?: CredentialStore;
    models?: MutableModels;
    agentLimits?: Partial<AgentLimits>;
    allowedHosts?: Set<string>;
    allowedOrigins?: Set<string>;
    secureCookies?: boolean;
    trustProxy?: boolean | string | string[];
    apiDocs?: boolean;
    webDir?: string;
  } = {}
): Promise<TestApp> {
  const directory = mkdtempSync(join(tmpdir(), "malamin-test-"));
  const databasePath = join(directory, "test.sqlite");
  const credentialsDir = join(directory, "credentials");
  const app = await createApp({
    databasePath,
    credentialsDir,
    credentials:
      options.credentials ??
      new EncryptedCredentialStore(
        credentialsDir,
        createEnvMasterKeyProtector(TEST_MASTER_KEY)
      ),
    models: options.models,
    agentLimits: options.agentLimits,
    clock: options.clock,
    allowedHosts: options.allowedHosts,
    allowedOrigins: options.allowedOrigins,
    secureCookies: options.secureCookies,
    trustProxy: options.trustProxy,
    apiDocs: options.apiDocs,
    webDir: options.webDir
  });
  await app.ready();

  let closed = false;
  return {
    app,
    databasePath,
    credentialsDir,
    close: async () => {
      if (closed) return;
      closed = true;
      await app.close();
      try {
        rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EBUSY")) throw error;
      }
    }
  };
}

export function uniqueDisplayName(): string {
  return `Pengguna ${crypto.randomUUID().slice(0, 8)}`;
}

export async function registerAccount(
  app: FastifyInstance,
  overrides: Partial<{ display_name: string; timezone: string; pin: string }> = {}
): Promise<{ token: string; body: SessionResponse }> {
  const response = await app.inject({
    method: "POST",
    url: "/v1/auth/register",
    payload: {
      display_name: overrides.display_name ?? uniqueDisplayName(),
      timezone: overrides.timezone ?? TEST_TIMEZONE,
      pin: overrides.pin ?? TEST_PIN
    }
  });

  if (response.statusCode !== 201) {
    throw new Error(`register failed: ${response.statusCode} ${response.body}`);
  }

  const body = response.json() as SessionResponse;
  return { token: body.token, body };
}

export function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

let idempotencyCounter = 0;

export function idempotencyKey(prefix = "key"): string {
  idempotencyCounter += 1;
  return `${prefix}-${idempotencyCounter}-${crypto.randomUUID().slice(0, 8)}`;
}
