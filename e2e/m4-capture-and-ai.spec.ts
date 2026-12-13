import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { navigateTo, openApp } from "./helpers";

const SCREENSHOT_DIR = join(process.cwd(), "apps", "web", "screenshots", "m4");

mkdirSync(SCREENSHOT_DIR, { recursive: true });

test.describe("M4 NL Capture on Hari Ini & AI BYOK Settings", () => {
  test("capture without a provider stays honest and AI BYOK settings roundtrip", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    const suffix = isMobile ? "mobile-390" : "desktop";
    await openApp(page, isMobile);

    const composerSection = page.getByRole("region", {
      name: "Tangkap kegiatan dengan bahasa alami"
    });
    const textarea = composerSection.getByLabel("Tangkap kegiatan dengan bahasa alami");
    await expect(textarea).toBeVisible();
    await expect(composerSection.getByText("AI belum dikonfigurasi (BYOK)")).toBeVisible();
    await expect(
      composerSection.getByRole("button", { name: "Hubungkan di Pengaturan" })
    ).toBeVisible();

    await page.screenshot({
      path: join(SCREENSHOT_DIR, `hari-ini-composer-${suffix}.png`),
      fullPage: true
    });

    // Strict BYOK: capture is AI-backed, so without a provider the request
    // fails visibly and no draft is fabricated.
    await textarea.fill("Besok senin saya ada presentasi jam 10 pagi untuk matakuliah spk");
    await composerSection.getByRole("button", { name: "Buat Draft" }).click();
    await expect(composerSection.getByRole("alert")).toBeVisible();
    await expect(
      composerSection.getByRole("button", { name: "Coba Kirim Lagi" })
    ).toBeVisible();
    await expect(
      page.getByRole("status", { name: "Konfirmasi draft hasil tangkapan" })
    ).toHaveCount(0);

    // AI BYOK settings on Pengaturan -> tab AI (unsaved -> save key -> delete key)
    await navigateTo(page, "Pengaturan", isMobile);
    await page.getByRole("tab", { name: "AI", exact: true }).click();
    const aiSection = page.getByRole("region", { name: "Pengaturan AI dan BYOK" });
    await expect(aiSection).toBeVisible();
    await expect(aiSection.getByText("Belum ada API key")).toBeVisible();

    await page.screenshot({
      path: join(SCREENSHOT_DIR, `ai-settings-unsaved-${suffix}.png`),
      fullPage: true
    });

    const dummySecret = "sk-m4-test-secret-never-render";
    const keyInput = aiSection.getByLabel(/API Key/i);
    await keyInput.fill(dummySecret);
    await aiSection.getByRole("button", { name: "Simpan Kunci" }).click();

    await expect(aiSection.getByText("Terkonfigurasi · belum diuji")).toBeVisible();
    await expect(keyInput).toHaveValue("");
    await expect(page.getByText(dummySecret)).toHaveCount(0);
    expect(page.url()).not.toContain(dummySecret);
    const storageDump = await page.evaluate(() => ({
      local: JSON.stringify(window.localStorage),
      session: JSON.stringify(window.sessionStorage)
    }));
    expect(storageDump.local).not.toContain(dummySecret);
    expect(storageDump.session).not.toContain(dummySecret);

    await aiSection.getByRole("button", { name: "Simpan Pilihan Model" }).click();
    await expect(aiSection.getByText(/Model aktif disetel ke/)).toBeVisible();

    await page.screenshot({
      path: join(SCREENSHOT_DIR, `ai-settings-saved-${suffix}.png`),
      fullPage: true
    });

    // Verify Hari Ini composer shows configured AI selection without claiming a live connection
    await navigateTo(page, "Hari Ini", isMobile);
    await expect(composerSection.getByText(/AI dipilih:\s+.+\s+·\s+.+/)).toBeVisible();
    await expect(page.getByText(dummySecret)).toHaveCount(0);

    // Return to Pengaturan -> tab AI and delete key
    await navigateTo(page, "Pengaturan", isMobile);
    const aiTab = page.getByRole("tab", { name: "AI", exact: true });
    if ((await aiTab.getAttribute("aria-selected")) !== "true") {
      await aiTab.click();
    }
    await aiSection.getByRole("button", { name: "Hapus Kunci" }).first().click();
    const confirmDialog = page.getByRole("dialog", { name: "Hapus kunci API ini?" });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Ya, Hapus Kunci" }).click();

    await expect(aiSection.getByText("Belum ada API key")).toBeVisible();
  });

  test("keeps the local session across a page reload", async ({ page }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await openApp(page, isMobile);

    await page.reload();

    await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" })).toBeVisible({
      timeout: 10000
    });
    await expect(page.getByRole("button", { name: "Masuk", exact: true })).toHaveCount(0);
  });
});
