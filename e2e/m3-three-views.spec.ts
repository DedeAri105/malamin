import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SCREENSHOT_DIR = join(process.cwd(), "apps", "web", "screenshots", "m3");
const RUN_USER = process.env.E2E_RUN_USER ?? `E2E User ${Date.now().toString(36)}`;
const RUN_PIN = "246810";

mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function signInOrRegister(page: Page, isMobile: boolean) {
  await page.goto("/");

  await page.getByLabel("Nama tampilan").fill(RUN_USER);
  await page.getByLabel("PIN lokal (6–12 digit)").fill(RUN_PIN);
  await page.getByRole("button", { name: "Masuk" }).click();

  const signedIn = await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" }))
    .toBeVisible({ timeout: 3000 })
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

async function navigateTo(page: Page, label: "Hari Ini" | "Kalender" | "Tugas", isMobile: boolean) {
  if (isMobile) {
    await page.getByRole("navigation", { name: "Navigasi bawah" }).getByRole("button", { name: label }).click();
  } else {
    await page.getByRole("navigation", { name: "Navigasi utama" }).getByRole("button", { name: label }).click();
  }
  await expect(page.getByRole("heading", { level: 1, name: label })).toBeVisible();
}

async function openComposer(page: Page, isMobile: boolean) {
  if (isMobile) {
    await page.getByRole("button", { name: "Buka menu navigasi" }).click();
    await page.getByRole("dialog", { name: "Menu navigasi MalamIn" }).getByRole("button", { name: "Tambah Kegiatan" }).click();
  } else {
    await page.locator("aside").getByRole("button", { name: "Tambah Kegiatan" }).click();
  }
  await expect(page.getByRole("dialog", { name: "Tambah Kegiatan" })).toBeVisible();
}

test.describe("M3 Three-View Web & Plan Preview/Approval", () => {
  test("1. create a task and see it consistently in Tugas, Hari Ini, and Kalender", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await signInOrRegister(page, isMobile);

    const taskTitle = `Makalah Sistem ${testInfo.project.name} ${Date.now().toString(36)}`;
    await openComposer(page, isMobile);

    await page.getByLabel("Judul kegiatan").fill(taskTitle);
    await page.getByLabel("Estimasi durasi (menit)").fill("45");
    await page.getByRole("button", { name: "Simpan Kegiatan" }).click();
    await expect(page.getByRole("dialog", { name: "Tambah Kegiatan" })).toBeHidden();

    // Visible in Hari Ini (Prioritas Utama)
    await expect(page.getByText(taskTitle).first()).toBeVisible();

    // Visible in Tugas
    await navigateTo(page, "Tugas", isMobile);
    await expect(page.getByText(taskTitle).first()).toBeVisible();

    // Visible in Kalender (Belum terjadwal)
    await navigateTo(page, "Kalender", isMobile);
    const unscheduledSection = page.getByRole("region", { name: "Kegiatan Belum Terjadwal" });
    await expect(unscheduledSection.getByText(taskTitle)).toBeVisible();
  });

  test("2. unscheduled task never renders as a commitment on Kalender", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await signInOrRegister(page, isMobile);

    const unscheduledTitle = `Ide Tanpa Jam ${testInfo.project.name} ${Date.now().toString(36)}`;
    await openComposer(page, isMobile);

    await page.getByLabel("Judul kegiatan").fill(unscheduledTitle);
    // Leave deadline blank
    await page.getByRole("button", { name: "Simpan Kegiatan" }).click();
    await expect(page.getByRole("dialog", { name: "Tambah Kegiatan" })).toBeHidden();

    await navigateTo(page, "Kalender", isMobile);

    // Must appear in Belum terjadwal section
    const unscheduledSection = page.getByRole("region", { name: "Kegiatan Belum Terjadwal" });
    await expect(unscheduledSection.getByText(unscheduledTitle)).toBeVisible();

    // Must NOT appear inside the time grid / day agenda as a commitment or active session
    const scheduledSection = page.getByRole("region", {
      name: isMobile ? "Agenda Harian Kalender" : /Grid Kalender/i
    });
    await expect(scheduledSection.getByText(unscheduledTitle)).toHaveCount(0);
  });

  test("3. plan preview -> approve -> active revision visible across views (+ screenshots)", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    const suffix = isMobile ? "mobile-390" : "desktop";
    await signInOrRegister(page, isMobile);

    const plannedTitle = `Presentasi Etika ${testInfo.project.name} ${Date.now().toString(36)}`;
    // Set deadline 2 days from now so deterministic planner can schedule today's window cleanly
    const deadlineDate = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const deadlineLocal = `${deadlineDate.getFullYear()}-${pad(deadlineDate.getMonth() + 1)}-${pad(deadlineDate.getDate())}T17:00`;

    await openComposer(page, isMobile);
    await page.getByLabel("Judul kegiatan").fill(plannedTitle);
    await page.getByLabel(/Target \/ Deadline/i).fill(deadlineLocal);
    await page.getByLabel("Estimasi durasi (menit)").fill("45");
    await page.getByRole("button", { name: "Simpan Kegiatan" }).click();
    await expect(page.getByRole("dialog", { name: "Tambah Kegiatan" })).toBeHidden();

    // Go to Tugas, select the task, screenshot Tugas, then open Plan Preview
    await navigateTo(page, "Tugas", isMobile);
    await page.getByRole("button", { name: new RegExp(plannedTitle) }).first().click();
    await page.screenshot({
      path: join(SCREENSHOT_DIR, `tugas-${suffix}.png`),
      fullPage: true
    });

    await page.getByRole("button", { name: "Planning Plan & Pratinjau" }).click();
    const previewDialog = page.getByRole("dialog", { name: "Usulan Rencana" });
    await expect(previewDialog).toBeVisible();

    await expect(previewDialog.getByRole("button", { name: "Susun Jadwal" })).toBeEnabled();
    await previewDialog.getByRole("button", { name: "Susun Jadwal" }).click();

    await expect(previewDialog.getByText("Menunggu persetujuan")).toBeVisible();
    await expect(previewDialog.getByText("Alasan & asumsi")).toBeVisible();

    const distribution = previewDialog.locator("#plan-distribution");
    const redistribute = previewDialog.getByRole("button", { name: "Sebar ulang" });
    await expect(distribution).toBeEnabled();
    await distribution.selectOption("same_day");
    await redistribute.click();
    await expect(distribution).toHaveValue("same_day");
    await expect(redistribute).toBeDisabled();

    // Screenshot Plan Preview
    await page.screenshot({
      path: join(SCREENSHOT_DIR, `plan-preview-${suffix}.png`),
      fullPage: false
    });

    // Approve & apply
    await previewDialog.getByRole("button", { name: "Terapkan Perubahan" }).click();
    await expect(previewDialog).toBeHidden();

    // Verify active revision is visible in Hari Ini
    await navigateTo(page, "Hari Ini", isMobile);
    await expect(page.getByText(/Rencana Aktif · Rev #/)).toBeVisible();
    await expect(page.getByText(plannedTitle).first()).toBeVisible();
    await page.screenshot({
      path: join(SCREENSHOT_DIR, `hari-ini-${suffix}.png`),
      fullPage: true
    });

    // Verify active session is visible on Kalender (mobile defaults to Agenda Harian)
    await navigateTo(page, "Kalender", isMobile);
    if (isMobile) {
      const dayAgenda = page.getByRole("region", { name: "Agenda Harian Kalender" });
      await expect(dayAgenda).toBeVisible();
      const visibleToday = await dayAgenda
        .getByText(plannedTitle)
        .first()
        .isVisible()
        .catch(() => false);
      if (!visibleToday) {
        await page.getByRole("button", { name: "Hari berikutnya" }).click();
      }
      await expect(dayAgenda.getByText(plannedTitle).first()).toBeVisible();
      await dayAgenda.getByRole("button", { name: new RegExp(plannedTitle) }).first().click();
    } else {
      const gridSection = page.getByRole("region", { name: /Grid Kalender/i });
      await expect(gridSection.getByText(plannedTitle).first()).toBeVisible();
      await gridSection.getByRole("button", { name: new RegExp(plannedTitle) }).first().click();
    }

    const detailDialog = page.getByRole("dialog", { name: "Detail item kalender" });
    await expect(detailDialog).toBeVisible();
    await expect(detailDialog.getByRole("heading", { name: plannedTitle })).toBeVisible();
    await detailDialog.getByRole("button", { name: "Tutup detail item kalender" }).click();
    await expect(detailDialog).toBeHidden();

    await page.screenshot({
      path: join(SCREENSHOT_DIR, `kalender-${suffix}.png`),
      fullPage: true
    });
  });

  test("4. focus, outcome, and replan require a new approval", async ({ page }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await signInOrRegister(page, isMobile);

    const taskTitle = `Latihan Wawancara ${testInfo.project.name} ${Date.now().toString(36)}`;
    const deadlineDate = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const deadlineLocal = `${deadlineDate.getFullYear()}-${pad(deadlineDate.getMonth() + 1)}-${pad(deadlineDate.getDate())}T17:00`;

    await openComposer(page, isMobile);
    await page.getByLabel("Judul kegiatan").fill(taskTitle);
    await page.getByLabel(/Target \/ Deadline/i).fill(deadlineLocal);
    await page.getByLabel("Estimasi durasi (menit)").fill("45");
    await page.getByRole("button", { name: "Simpan Kegiatan" }).click();
    await expect(page.getByRole("dialog", { name: "Tambah Kegiatan" })).toBeHidden();

    await navigateTo(page, "Tugas", isMobile);
    await page.getByRole("button", { name: new RegExp(taskTitle) }).first().click();
    await page.getByRole("button", { name: "Planning Plan & Pratinjau" }).click();
    const previewDialog = page.getByRole("dialog", { name: "Usulan Rencana" });
    await previewDialog.getByRole("button", { name: "Susun Jadwal" }).click();
    await expect(previewDialog.getByText("Menunggu persetujuan")).toBeVisible();
    await previewDialog.getByRole("button", { name: "Terapkan Perubahan" }).click();
    await expect(previewDialog).toBeHidden();

    await navigateTo(page, "Hari Ini", isMobile);
    await expect(page.getByText(/Rencana Aktif · Rev #/)).toBeVisible();
    const revisionBefore = await page.getByText(/Rencana Aktif · Rev #/).innerText();
    const sessionStart = page.getByRole("button", { name: "Mulai fokus sekarang" });
    if (!(await sessionStart.isVisible().catch(() => false))) {
      await page.getByRole("button", { name: "Mulai fokus", exact: true }).first().click();
    }
    await sessionStart.click();
    await expect(page.getByText(/Berjalan ·/)).toBeVisible();

    const reminderRegion = page.getByRole("region", { name: "Pengingat" });
    await expect(reminderRegion).toBeVisible();
    await reminderRegion.getByRole("button", { name: "Tunda 10 mnt" }).first().click();
    await expect(reminderRegion.getByText(/ditunda/)).toBeVisible();

    await page.getByRole("button", { name: "Selesai & catat hasil" }).click();
    await page.getByRole("radio", { name: /Sebagian/ }).check();
    await page.getByLabel("Durasi aktual (menit)").fill("20");
    await page.getByRole("textbox", { name: "Hambatan" }).fill("Masih perlu menyiapkan contoh jawaban");
    await page.getByRole("button", { name: "Simpan hasil" }).click();
    await expect(page.getByText(/Hasil tercatat: Sebagian/)).toBeVisible();

    await page.getByRole("button", { name: "Susun ulang rencana" }).click();
    const replanDialog = page.getByRole("dialog", { name: "Susun ulang rencana" });
    await expect(replanDialog).toBeVisible();
    await replanDialog
      .getByLabel("Apa yang berubah?")
      .fill("Sesi tadi baru sebagian dan perlu menyiapkan contoh jawaban.");
    await replanDialog.getByRole("button", { name: "Buat draft baru" }).click();

    await expect(replanDialog).toBeHidden();
    await expect(previewDialog).toBeVisible();
    await expect(previewDialog.getByText("Menunggu persetujuan")).toBeVisible();
    await previewDialog.getByRole("button", { name: "Terapkan Perubahan" }).click();
    await expect(previewDialog).toBeHidden();
    await expect(page.getByText(/Rencana Aktif · Rev #/)).not.toHaveText(revisionBefore);
  });
});
