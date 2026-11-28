import { expect, test, type Page } from "@playwright/test";

const RUN_USER = process.env.E2E_RUN_USER ?? `E2E Lifecycle ${Date.now().toString(36)}`;
const RUN_PIN = "246810";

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

test.describe("M3 Task lifecycle", () => {
  test("edit then complete a task stays consistent across Tugas, Hari Ini, and Kalender", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await signInOrRegister(page, isMobile);

    const originalTitle = `Catatan Rapat ${testInfo.project.name} ${Date.now().toString(36)}`;
    const updatedTitle = `${originalTitle} Revisi`;

    const deadlineDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const deadlineLocal = `${deadlineDate.getFullYear()}-${pad(deadlineDate.getMonth() + 1)}-${pad(deadlineDate.getDate())}T17:00`;

    await openComposer(page, isMobile);
    await page.getByLabel("Judul kegiatan").fill(originalTitle);
    await page.getByLabel(/Target \/ Deadline/i).fill(deadlineLocal);
    await page.getByLabel("Estimasi durasi (menit)").fill("30");
    await page.getByRole("button", { name: "Simpan Kegiatan" }).click();
    await expect(page.getByRole("dialog", { name: "Tambah Kegiatan" })).toBeHidden();

    await navigateTo(page, "Tugas", isMobile);
    await page.getByRole("button", { name: new RegExp(originalTitle) }).first().click();

    const detail = page.getByRole("complementary", {
      name: "Detail kegiatan dan langkah persiapan"
    });
    await expect(detail.getByText("Belum Dijadwalkan")).toBeVisible();

    // Edit: only backend-supported fields, wait for server + shared refresh.
    await detail.getByRole("button", { name: "Ubah Kegiatan" }).click();
    const editForm = page.getByRole("form", { name: "Ubah kegiatan" });
    await editForm.getByLabel("Judul kegiatan").fill(updatedTitle);
    await editForm.getByLabel("Estimasi durasi (menit)").fill("60");
    await editForm.getByRole("button", { name: "Simpan Perubahan" }).click();
    await expect(page.getByText(`Kegiatan "${updatedTitle}" diperbarui.`)).toBeVisible();
    await expect(detail.getByText(updatedTitle)).toBeVisible();

    // Updated title reaches Hari Ini.
    await navigateTo(page, "Hari Ini", isMobile);
    await expect(page.getByText(updatedTitle).first()).toBeVisible();

    // Updated title stays unscheduled (draft) on Kalender, never a commitment.
    await navigateTo(page, "Kalender", isMobile);
    const unscheduledSection = page.getByRole("region", { name: "Kegiatan Belum Terjadwal" });
    await expect(unscheduledSection.getByText(updatedTitle)).toBeVisible();
    const scheduledSection = page.getByRole("region", {
      name: isMobile ? "Agenda Harian Kalender" : /Grid Kalender/i
    });
    await expect(scheduledSection.getByText(updatedTitle)).toHaveCount(0);

    // Complete directly from the card with explicit confirmation.
    await navigateTo(page, "Tugas", isMobile);
    await page.getByRole("button", { name: `Tandai selesai ${updatedTitle}` }).click();
    const confirmDialog = page.getByRole("dialog", { name: "Selesaikan kegiatan ini?" });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Ya, Selesaikan" }).click();
    await expect(page.getByText(`Kegiatan "${updatedTitle}" diselesaikan.`)).toBeVisible();
    await page.getByLabel("Status", { exact: true }).selectOption("completed");
    await expect(detail.getByText("Selesai", { exact: true })).toBeVisible();
    await expect(detail.getByRole("button", { name: "Ubah Kegiatan" })).toHaveCount(0);
    await expect(detail.getByRole("button", { name: "Selesaikan" })).toHaveCount(0);

    // Completed task leaves Hari Ini priorities and Kalender unscheduled list.
    await navigateTo(page, "Hari Ini", isMobile);
    await expect(page.getByText(updatedTitle)).toHaveCount(0);

    await navigateTo(page, "Kalender", isMobile);
    await expect(unscheduledSection.getByText(updatedTitle)).toHaveCount(0);

    // History remains visible in Tugas through the completed filter.
    await navigateTo(page, "Tugas", isMobile);
    await page.getByLabel("Status", { exact: true }).selectOption("completed");
    await page.getByRole("button", { name: new RegExp(updatedTitle) }).first().click();
    await expect(detail.getByText("Selesai", { exact: true })).toBeVisible();
  });
});
