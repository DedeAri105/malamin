import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";

const E2E_API_PORT = process.env.E2E_API_PORT ?? "3045";
const E2E_WEB_PORT = process.env.E2E_WEB_PORT ?? "5175";
// Never inherit MALAMIN_DB_PATH from the ambient .env: the E2E run owns a throwaway
// database so it cannot read or mutate the developer's real workspace.
const RUN_ID = `${process.pid}-${Date.now()}`;
const E2E_DB_PATH =
  process.env.E2E_DB_PATH ?? join(tmpdir(), `malamin-e2e-${RUN_ID}.sqlite`);
const E2E_CREDENTIALS_DIR =
  process.env.E2E_CREDENTIALS_DIR ?? join(tmpdir(), `malamin-e2e-credentials-${RUN_ID}`);
// Test-only 32-byte key; a real MALAMIN_MASTER_KEY from .env still wins when present.
const E2E_MASTER_KEY = process.env.MALAMIN_MASTER_KEY ?? Buffer.alloc(32, 7).toString("base64");

process.env.E2E_RUN_USER = process.env.E2E_RUN_USER ?? `E2E User ${Date.now().toString(36)}`;
process.env.E2E_API_URL = `http://127.0.0.1:${E2E_API_PORT}`;
const E2E_AUTH_STATE =
  process.env.E2E_AUTH_STATE ?? join("test-results", ".auth", "user.json");
process.env.E2E_AUTH_STATE = E2E_AUTH_STATE;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: {
    timeout: 10_000
  },
  use: {
    baseURL: `http://127.0.0.1:${E2E_WEB_PORT}`,
    trace: "retain-on-failure"
  },
  projects: [
    {
      name: "setup",
      testMatch: /auth\.setup\.ts/
    },
    {
      name: "desktop",
      dependencies: ["setup"],
      testIgnore: /auth\.setup\.ts/,
      use: {
        viewport: { width: 1440, height: 900 },
        storageState: E2E_AUTH_STATE
      }
    },
    {
      name: "mobile",
      dependencies: ["setup"],
      testIgnore: /auth\.setup\.ts/,
      use: {
        viewport: { width: 390, height: 844 },
        storageState: E2E_AUTH_STATE
      }
    }
  ],
  webServer: [
    {
      command: "bun run --cwd apps/server dev",
      url: `http://127.0.0.1:${E2E_API_PORT}/healthz`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        PORT: E2E_API_PORT,
        MALAMIN_DB_PATH: E2E_DB_PATH,
        MALAMIN_CREDENTIALS_DIR: E2E_CREDENTIALS_DIR,
        MALAMIN_MASTER_KEY: E2E_MASTER_KEY,
        MALAMIN_SECURE_COOKIES: "false"
      }
    },
    {
      command: "bun run --cwd apps/web dev",
      url: `http://127.0.0.1:${E2E_WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        VITE_PORT: E2E_WEB_PORT,
        VITE_API_TARGET: `http://127.0.0.1:${E2E_API_PORT}`
      }
    }
  ]
});
