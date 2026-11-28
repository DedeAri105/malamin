import { expect, type Page } from "@playwright/test";

const RUN_USER = process.env.E2E_RUN_USER ?? `E2E User ${Date.now().toString(36)}`;
const RUN_PIN = "246810";

export async function signInOrRegister(page: Page, isMobile: boolean) {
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
  if (isMobile) {
    await expect(page.getByRole("navigation", { name: "Navigasi bawah" })).toBeVisible();
  }
}
