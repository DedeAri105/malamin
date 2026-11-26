import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SCREENSHOT_DIR = join(process.cwd(), "apps", "web", "screenshots", "m4");
const RUN_USER = process.env.E2E_RUN_USER ?? `E2E User ${Date.now().toString(36)}`;
const RUN_PIN = "246810";

mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function signInOrRegister(page: Page, isMobile: boolean) {
  await page.goto("/");

  await page.getByLabel("Nama tampilan").fill(RUN_USER);
  await page.getByLabel("PIN lokal (6–12 digit)").fill(RUN_PIN);
  await page.getByRole("button", { name: "Masuk" }).click();

  const signedIn = await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" }))
    .toBeVisible({ timeout: 8000 })
    .then(() => true)
    .catch(() => false);

  if (!signedIn) {
    await page.getByRole("tab", { name: "Buat Akun Lokal" }).click();
    await page.getByLabel("Nama tampilan").fill(RUN_USER);
    await page.getByLabel("PIN lokal (6–12 digit)").fill(RUN_PIN);
    await page.getByLabel("Konfirmasi PIN lokal").fill(RUN_PIN);
    await page.getByRole("button", { name: "Buat Akun & Masuk" }).click();

    await expect(
      page.getByRole("heading", { level: 1, name: "Pengaturan Awal MalamIn" })
    ).toBeVisible();
    await page.getByRole("button", { name: "Lewati semua & masuk" }).click();
  }

  await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" })).toBeVisible();
  if (isMobile) {
    await expect(page.getByRole("navigation", { name: "Navigasi bawah" })).toBeVisible();
  }
}

async function navigateTo(
  page: Page,
  label: "Hari Ini" | "Kalender" | "Tugas" | "Pengaturan",
  isMobile: boolean
) {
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
}

test.describe("M4 NL Capture on Hari Ini & AI BYOK Settings", () => {
  test("capture from Hari Ini -> Tugas with draft selected, out-of-scope, clarification, and AI BYOK settings", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    const suffix = isMobile ? "mobile-390" : "desktop";
    await signInOrRegister(page, isMobile);

    const composerSection = page.getByRole("region", {
      name: "Tangkap kegiatan dengan bahasa alami"
    });
    const textarea = composerSection.getByLabel("Tangkap kegiatan dengan bahasa alami");
    await expect(textarea).toBeVisible();
    await expect(
      composerSection.getByText("Mode deterministik — belum ada provider AI terhubung")
    ).toBeVisible();
    await expect(
      composerSection.getByRole("button", { name: "Hubungkan di Pengaturan" })
    ).toBeVisible();

    // Screenshot 1: Hari Ini with idle NL composer
    await page.screenshot({
      path: join(SCREENSHOT_DIR, `hari-ini-composer-${suffix}.png`),
      fullPage: true
    });

    // 1. Out-of-scope intent (sentence 3) stays on Hari Ini, shows nearest action, and creates no draft
    await textarea.fill("tolong tulis makalah saya lalu kirim ke LMS");
    await composerSection.getByRole("button", { name: "Buat Draft" }).click();
    const oosRegion = composerSection.getByRole("status", {
      name: "Permintaan di luar batas MalamIn"
    });
    await expect(oosRegion).toBeVisible();
    await expect(oosRegion.getByText("Di luar cakupan MalamIn")).toBeVisible();
    await expect(oosRegion.getByText(/Aksi terdekat yang didukung:/)).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" })).toBeVisible();

    await page.screenshot({
      path: join(SCREENSHOT_DIR, `out-of-scope-${suffix}.png`),
      fullPage: false
    });

    // 2. Needs clarification inline flow -> answer -> land on Tugas with draft selected
    const clarifyTitle = `Rapat Mingguan ${testInfo.project.name} ${Date.now().toString(36)}`;
    await textarea.fill(`Siapkan ${clarifyTitle} malam ini`);
    await composerSection.getByRole("button", { name: "Buat Draft" }).click();

    const clarifyRegion = composerSection.getByRole("region", {
      name: "Pertanyaan klarifikasi"
    });
    await expect(clarifyRegion).toBeVisible();
    const clarifyInputs = clarifyRegion.locator("input[type='text']");
    const questionCount = await clarifyInputs.count();
    expect(questionCount).toBeGreaterThan(0);
    expect(questionCount).toBeLessThanOrEqual(3);

    await page.screenshot({
      path: join(SCREENSHOT_DIR, `clarification-${suffix}.png`),
      fullPage: false
    });

    for (let i = 0; i < questionCount; i++) {
      const input = clarifyInputs.nth(i);
      const placeholder = (await input.getAttribute("placeholder")) ?? "";
      if (placeholder.includes("2026") || placeholder.includes("jam")) {
        await input.fill("2026-11-28 17:00");
      } else if (placeholder.includes("menit")) {
        await input.fill("60 menit");
      } else {
        await input.fill("Catatan tambahan");
      }
    }

    await clarifyRegion.getByRole("button", { name: "Kirim Jawaban & Buat Draft" }).click();

    // Lands on Tugas with newly created draft selected & confirmation banner
    await expect(page.getByRole("heading", { level: 1, name: "Tugas" })).toBeVisible();
    const confirmRegion = page.getByRole("status", {
      name: "Konfirmasi draft hasil tangkapan"
    });
    await expect(confirmRegion).toBeVisible();
    await expect(confirmRegion.getByText(/Mode deterministik lokal/)).toBeVisible();

    const selectedDraftItem = page.locator("li[aria-current='true']").first();
    await expect(selectedDraftItem).toBeVisible();
    await expect(selectedDraftItem.getByText("Terpilih")).toBeVisible();

    // 3. Direct draft_created without clarification (sentence 1) from Hari Ini -> Tugas
    await navigateTo(page, "Hari Ini", isMobile);
    await textarea.fill("Presentasi Etika Profesi minggu depan jam 10 pagi, butuh 45 menit");
    await composerSection.getByRole("button", { name: "Buat Draft" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Tugas" })).toBeVisible();
    const s1DraftItem = page.locator("li[aria-current='true']").first();
    await expect(s1DraftItem).toBeVisible();
    await expect(s1DraftItem.getByText("Presentasi Etika Profesi", { exact: true })).toBeVisible();
    await expect(s1DraftItem.getByText(/45m/)).toBeVisible();

    // 4. AI BYOK settings on Pengaturan (unsaved -> save key -> delete key)
    await navigateTo(page, "Pengaturan", isMobile);
    const aiSection = page.getByRole("region", { name: "Pengaturan AI dan BYOK" });
    await expect(aiSection).toBeVisible();
    await expect(aiSection.getByText("Mode deterministik lokal aktif")).toBeVisible();

    await page.screenshot({
      path: join(SCREENSHOT_DIR, `ai-settings-unsaved-${suffix}.png`),
      fullPage: true
    });

    const dummySecret = "sk-m4-test-secret-never-render";
    const keyInput = aiSection.getByLabel(/API Key/i);
    await keyInput.fill(dummySecret);
    await aiSection.getByRole("button", { name: "Simpan Kunci" }).click();

    await expect(aiSection.getByText("BYOK Terkonfigurasi")).toBeVisible();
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

    // Verify Hari Ini composer shows configured Provider · Model indicator
    await navigateTo(page, "Hari Ini", isMobile);
    await expect(composerSection.getByText(/Provider:\s+.+\s+·\s+.+/)).toBeVisible();
    await expect(page.getByText(dummySecret)).toHaveCount(0);

    // Return to Pengaturan and delete key
    await navigateTo(page, "Pengaturan", isMobile);
    await aiSection.getByRole("button", { name: "Hapus Kunci" }).first().click();
    const confirmDialog = page.getByRole("dialog", { name: "Hapus kunci API ini?" });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Ya, Hapus Kunci" }).click();

    await expect(aiSection.getByText("Mode deterministik lokal aktif")).toBeVisible();
  });

  test("keeps the local session across a page reload", async ({ page }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await signInOrRegister(page, isMobile);

    await page.reload();

    await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" })).toBeVisible({
      timeout: 10000
    });
    await expect(page.getByRole("button", { name: "Masuk", exact: true })).toHaveCount(0);
  });
});
