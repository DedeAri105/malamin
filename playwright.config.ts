import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";

const E2E_API_PORT = process.env.E2E_API_PORT ?? "3045";
const E2E_WEB_PORT = process.env.E2E_WEB_PORT ?? "5175";
const E2E_DB_PATH =
  process.env.MALAMIN_DB_PATH ??
  join(tmpdir(), `malamin-e2e-${process.pid}-${Date.now()}.sqlite`);

process.env.E2E_RUN_USER = process.env.E2E_RUN_USER ?? `E2E User ${Date.now().toString(36)}`;
process.env.E2E_API_URL = `http://127.0.0.1:${E2E_API_PORT}`;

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
      name: "desktop",
      use: {
        viewport: { width: 1440, height: 900 }
      }
    },
    {
      name: "mobile",
      use: {
        viewport: { width: 390, height: 844 }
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
        MALAMIN_DB_PATH: E2E_DB_PATH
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
