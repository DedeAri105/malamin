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
      composerSection.getByText("Mode lokal — belum ada provider AI yang dipilih")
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

    // Stays on Hari Ini with an actionable confirmation, then opens the selected draft in Tugas
    await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" })).toBeVisible();
    const confirmRegion = page.getByRole("status", {
      name: "Konfirmasi draft hasil tangkapan"
    });
    await expect(confirmRegion).toBeVisible();
    await expect(confirmRegion.getByText(/parser lokal MalamIn/)).toBeVisible();
    await confirmRegion.getByRole("button", { name: "Buka Draft" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Tugas" })).toBeVisible();

    const selectedDraftItem = page.locator("li[aria-current='true']").first();
    await expect(selectedDraftItem).toBeVisible();
    await expect(selectedDraftItem.getByText("Terpilih")).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "Filter status draft" }).locator("option[value='ready']")
    ).toHaveText("Draft Siap");
    await expect(
      page.getByRole("status", { name: "Konfirmasi draft hasil tangkapan" })
    ).toHaveCount(0);

    // 3. Direct draft_created without clarification stays on Hari Ini with confirmation
    await navigateTo(page, "Hari Ini", isMobile);
    await textarea.fill("Presentasi Etika Profesi minggu depan jam 10 pagi, butuh 90 menit");
    await composerSection.getByRole("button", { name: "Buat Draft" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" })).toBeVisible();
    const directConfirm = page.getByRole("status", {
      name: "Konfirmasi draft hasil tangkapan"
    });
    await expect(directConfirm.getByText(/Belum dijadwalkan/)).toBeVisible();
    let preparationProposalCalls = 0;
    await page.route("**/v1/preparation-proposals", async (route) => {
      preparationProposalCalls += 1;
      await route.continue();
    });
    await directConfirm.getByRole("button", { name: "Planning Plan" }).click();
    await expect(page.getByRole("heading", { name: "Usulan Rencana" })).toBeVisible();
    await expect(page.getByText("Tanpa langkah persiapan — dijadwalkan sebagai satu blok")).toBeVisible();
    expect(preparationProposalCalls).toBe(0);

    await page.getByRole("button", { name: "Gunakan template standar" }).click();
    await expect.poll(() => preparationProposalCalls).toBe(1);
    await expect(page.getByRole("textbox", { name: "Judul langkah 1" })).toHaveValue(
      "Siapkan bahan & rencana kerja"
    );
    await page.getByRole("button", { name: "Tutup panel pratinjau rencana" }).click();
    await navigateTo(page, "Tugas", isMobile);
    const stagedTask = page.getByText("Presentasi Etika Profesi", { exact: true }).first();
    await expect(stagedTask).toBeVisible();
    await expect(page.getByText(/90m/).first()).toBeVisible();

    // 4. AI BYOK settings on Pengaturan -> tab AI (unsaved -> save key -> delete key)
    await navigateTo(page, "Pengaturan", isMobile);
    await page.getByRole("tab", { name: "AI", exact: true }).click();
    const aiSection = page.getByRole("region", { name: "Pengaturan AI dan BYOK" });
    await expect(aiSection).toBeVisible();
    await expect(aiSection.getByText("Mode lokal aktif")).toBeVisible();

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

    await expect(aiSection.getByText("Mode lokal aktif")).toBeVisible();
  });

  test("auto-saves an explicit scheduled goal and links its preparation deadline", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await signInOrRegister(page, isMobile);

    const composerSection = page.getByRole("region", {
      name: "Tangkap kegiatan dengan bahasa alami"
    });
    const textarea = composerSection.getByLabel("Tangkap kegiatan dengan bahasa alami");
    const goalTitle = `Ujian Arsitektur ${testInfo.project.name} ${Date.now().toString(36)}`;
    const range = isMobile ? "17.00 - 18.30" : "14.30 - 16.00";
    await textarea.fill(`${goalTitle} besok jam ${range}`);
    await composerSection.getByRole("button", { name: "Buat Draft" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" })).toBeVisible();
    const confirmRegion = page.getByRole("status", {
      name: "Konfirmasi draft hasil tangkapan"
    });
    await expect(confirmRegion.getByText(/sudah masuk Kalender/)).toBeVisible();
    await expect(confirmRegion.getByText(/Persiapan harus selesai sebelum acara dimulai/)).toBeVisible();

    // Explicit scheduled goals open Planning Plan automatically; the prep schedule still needs approval.
    await expect(
      page.getByRole("heading", { name: "Usulan Rencana" })
    ).toBeVisible();
    await page.getByRole("button", { name: "Tutup panel pratinjau rencana" }).click();
    await expect(confirmRegion).toBeVisible();

    await page.getByRole("button", { name: "Undo blok kalender" }).click();
    await expect(confirmRegion).toHaveCount(0);
    await expect(page.getByText(/Blok kalender dibatalkan/)).toBeVisible();

    // Keep the shared E2E account's Today priorities clean for later tests.
    await navigateTo(page, "Tugas", isMobile);
    await page.getByRole("button", { name: new RegExp(goalTitle) }).first().click();
    const detail = page.getByRole("complementary", {
      name: "Detail kegiatan dan langkah persiapan"
    });
    await detail.getByRole("button", { name: "Selesaikan" }).click();
    const confirmDialog = page.getByRole("dialog", { name: "Selesaikan kegiatan ini?" });
    await confirmDialog.getByRole("button", { name: "Ya, Selesaikan" }).click();
    await expect(detail.getByText("Selesai", { exact: true })).toBeVisible();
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

  test("keeps in-flight capture alive when navigating away from Hari Ini and shows completion on return", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await signInOrRegister(page, isMobile);

    let releaseCapture!: () => void;
    const captureGate = new Promise<void>((resolve) => {
      releaseCapture = resolve;
    });

    await page.route("**/v1/captures*", async (route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      const realResponse = await route.fetch();
      await captureGate;
      await route.fulfill({ response: realResponse });
    });

    const composerSection = page.getByRole("region", {
      name: "Tangkap kegiatan dengan bahasa alami"
    });
    const textarea = composerSection.getByLabel("Tangkap kegiatan dengan bahasa alami");
    const taskTitle = `Review Materi ${testInfo.project.name} ${Date.now().toString(36)}`;
    await textarea.fill(`${taskTitle} minggu depan jam 9 pagi, butuh 45 menit`);
    await composerSection.getByRole("button", { name: "Buat Draft" }).click();

    // Navigate away while the capture request is still pending
    await navigateTo(page, "Tugas", isMobile);

    const indicator = page.getByTestId("background-capture-indicator");
    await expect(indicator).toBeVisible();
    await expect(indicator).toContainText("MalamIn sedang menyusun draft…");
    await expect(indicator.getByRole("button", { name: "Lihat" })).toBeVisible();

    // Let the server response finish while still on Tugas
    releaseCapture();

    await expect(indicator).toBeHidden();
    const backgroundBanner = page
      .getByRole("status")
      .filter({ hasText: new RegExp(`Draft “${taskTitle}” siap ditinjau di Hari Ini\\.`) });
    await expect(backgroundBanner).toBeVisible();

    // Return to Hari Ini: background banner clears and CaptureConfirmationCard is visible
    await navigateTo(page, "Hari Ini", isMobile);
    await expect(backgroundBanner).toHaveCount(0);

    const confirmRegion = page.getByRole("status", {
      name: "Konfirmasi draft hasil tangkapan"
    });
    await expect(confirmRegion).toBeVisible();
    await expect(confirmRegion).toContainText(taskTitle);
  });
});
