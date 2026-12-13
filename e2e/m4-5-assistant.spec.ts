import { expect, test } from "@playwright/test";
import { navigateTo, openApp } from "./helpers";

test.describe("M4.5 Phase B — Besok <hari>, Clarification Options & Asisten", () => {
  test("keeps Asisten honest without a provider and never mutates settings", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await openApp(page, isMobile);

    // Strict BYOK: without a provider the Asisten explains what is missing,
    // stages no diff, and never mutates settings.
    await navigateTo(page, "Asisten", isMobile);
    await page.getByRole("button", { name: "Sesi Baru" }).first().click();

    const threadRegion = page.getByRole("region", { name: "Percakapan Asisten MalamIn" });
    await expect(threadRegion.getByRole("button", { name: "Atur AI di Pengaturan" })).toBeVisible();

    const assistantInput = page.getByLabel("Tulis pesan untuk Asisten MalamIn");
    await assistantInput.fill("Atur jam tidur 23:15 bangun 06:45 jam tenang 22:15-06:45");
    await page.getByRole("button", { name: "Kirim", exact: true }).click();

    const providerAlert = threadRegion.getByRole("alert");
    await expect(providerAlert.getByText("MalamIn membutuhkan API key AI (BYOK)")).toBeVisible();
    await expect(threadRegion.getByRole("button", { name: "Setujui Perubahan" })).toHaveCount(0);
    await expect(threadRegion.getByText("Menunggu Persetujuan")).toHaveCount(0);

    // The alert routes straight to the AI settings tab.
    await providerAlert.getByRole("button", { name: "Buka Pengaturan → AI" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Pengaturan" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Pengaturan AI dan BYOK" })).toBeVisible();

    // The rejected provider state left the routine untouched.
    await page.getByRole("tab", { name: "Rutinitas & Jam Sibuk" }).click();
    await expect(page.locator("#routine-sleep-start")).toHaveValue("22:30");
  });

  test("submits Asisten message with Enter, keeps newline on Shift+Enter, and keeps the composer visible", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await openApp(page, isMobile);

    await navigateTo(page, "Asisten", isMobile);
    await page.getByRole("button", { name: "Sesi Baru" }).first().click();

    const threadRegion = page.getByRole("region", { name: "Percakapan Asisten MalamIn" });
    const assistantInput = page.getByLabel("Tulis pesan untuk Asisten MalamIn");
    await expect(assistantInput).toBeVisible();

    // Shift+Enter inserts a newline without submitting.
    await assistantInput.focus();
    await assistantInput.fill("Baris pertama");
    await assistantInput.press("Shift+Enter");
    await assistantInput.type("Baris kedua");
    expect(await assistantInput.inputValue()).toContain("\n");
    await expect(threadRegion.getByLabel("Riwayat pesan konsultasi")).toHaveCount(0);

    // Enter sends immediately; without BYOK the request is answered with the
    // provider-required alert instead of a fabricated assistant reply.
    await assistantInput.fill("Ringkas jadwal saya hari ini");
    await assistantInput.press("Enter");
    await expect(
      threadRegion.getByRole("alert").getByText("MalamIn membutuhkan API key AI (BYOK)")
    ).toBeVisible();

    await expect(assistantInput).toBeInViewport();
    await expect(threadRegion.getByRole("button", { name: "Kirim", exact: true })).toBeInViewport();
    if (!isMobile) {
      await expect(
        page
          .getByRole("complementary", { name: "Sesi Konsultasi" })
          .getByRole("button", { name: "Sesi Baru", exact: true })
      ).toBeInViewport();
    }
  });
});
