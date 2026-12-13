import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { test as setup } from "@playwright/test";
import { AUTH_STATE_PATH, signInOrRegister } from "./helpers";

setup("authenticate once and store the session", async ({ page }) => {
  await signInOrRegister(page);
  mkdirSync(dirname(AUTH_STATE_PATH), { recursive: true });
  await page.context().storageState({ path: AUTH_STATE_PATH });
});
