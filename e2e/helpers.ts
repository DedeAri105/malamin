import { expect, type Page } from "@playwright/test";

const RUN_USER = process.env.E2E_RUN_USER ?? `E2E User ${Date.now().toString(36)}`;
const RUN_PIN = "246810";

export type SectionLabel = "Hari Ini" | "Kalender" | "Tugas" | "Asisten" | "Pengaturan";

export const AUTH_STATE_PATH =
  process.env.E2E_AUTH_STATE ?? "test-results/.auth/user.json";

/**
 * Registers (first run) or logs into the single local account and stores the
 * session for every spec. The E2E database allows exactly one local account, so
 * specs share it; isolation comes from unique data per test plus a throwaway
 * database per Playwright run (see playwright.config.ts).
 */
export async function signInOrRegister(page: Page) {
  await page.goto("/");

  const registerHeading = page.getByRole("heading", { level: 2, name: "Buat Akun Lokal" });
  const loginHeading = page.getByRole("heading", { level: 2, name: "Masuk ke Akun Lokal" });
  await expect(registerHeading.or(loginHeading)).toBeVisible();

  await page.getByLabel("Nama tampilan").fill(RUN_USER);
  await page.getByLabel("PIN lokal (6–12 digit)").fill(RUN_PIN);

  if (await registerHeading.isVisible()) {
    await page.getByLabel("Konfirmasi PIN lokal").fill(RUN_PIN);
    await page.getByRole("button", { name: "Buat Akun & Masuk" }).click();

    await expect(
      page.getByRole("heading", { level: 1, name: "Pengaturan Awal MalamIn" })
    ).toBeVisible();
    await page.getByRole("button", { name: "Lewati semua & masuk" }).click();
  } else {
    await page.getByRole("button", { name: "Masuk" }).click();
  }

  await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" })).toBeVisible();
  // Reload once so the workspace bootstrap runs without racing the calendar-range
  // effect: that race can leave the sync indicator stuck, and the first write
  // then fails with a stale context version.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" })).toBeVisible();
  await expect(page.getByText("Tersinkron", { exact: true })).toBeVisible();
}

/** Opens the app with the stored session and waits until its workspace is synced. */
export async function openApp(page: Page, isMobile: boolean) {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" })).toBeVisible();
  await expect(page.getByText("Tersinkron", { exact: true })).toBeVisible();
  if (isMobile) {
    await expect(page.getByRole("navigation", { name: "Navigasi bawah" })).toBeVisible();
  }
}

export async function navigateTo(page: Page, label: SectionLabel, isMobile: boolean) {
  if (isMobile) {
    await page
      .getByRole("navigation", { name: "Navigasi bawah" })
      .getByRole("button", { name: label })
      .click();
  } else {
    await page
      .getByRole("navigation", { name: "Navigasi utama" })
      .getByRole("button", { name: label })
      .click();
  }
  await expect(page.getByRole("heading", { level: 1, name: label })).toBeVisible();
  await expect(page.getByText("Tersinkron", { exact: true })).toBeVisible();
}

export async function openComposer(page: Page, isMobile: boolean) {
  if (isMobile) {
    await page.getByRole("button", { name: "Buka menu navigasi" }).click();
    await page
      .getByRole("dialog", { name: "Menu navigasi MalamIn" })
      .getByRole("button", { name: "Tambah Kegiatan" })
      .click();
  } else {
    await page.locator("aside").getByRole("button", { name: "Tambah Kegiatan" }).click();
  }
  await expect(page.getByRole("dialog", { name: "Tambah Kegiatan" })).toBeVisible();
}

/** Unique per-test label: timestamp plus randomness avoids collisions in shared runs. */
export function uniqueSuffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
