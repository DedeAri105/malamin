import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { SessionResponse } from "@malamin/core";
import { createApp } from "./app";

export type TestApp = {
  app: FastifyInstance;
  databasePath: string;
  close: () => Promise<void>;
};

export const TEST_PIN = "123456";
export const TEST_TIMEZONE = "Asia/Jakarta";

export async function createTestApp(): Promise<TestApp> {
  const directory = mkdtempSync(join(tmpdir(), "malamin-test-"));
  const databasePath = join(directory, "test.sqlite");
  const app = await createApp({ databasePath });
  await app.ready();

  let closed = false;
  return {
    app,
    databasePath,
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
