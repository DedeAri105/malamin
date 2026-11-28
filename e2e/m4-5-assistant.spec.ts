import { expect, test, type Page } from "@playwright/test";

const RUN_USER = process.env.E2E_RUN_USER ?? `E2E PhaseB ${Date.now().toString(36)}`;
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

async function navigateTo(
  page: Page,
  label: "Hari Ini" | "Kalender" | "Tugas" | "Asisten" | "Pengaturan",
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

test.describe("M4.5 Phase B — Besok <hari>, Clarification Options & Asisten", () => {
  test("resolves 'besok senin' without ambiguity and enforces diff approval in Asisten", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await signInOrRegister(page, isMobile);

    // 1. "Besok senin saya ada presentasi jam 10 pagi untuk matakuliah spk" -> direct draft, zero conflict clarification
    const composerSection = page.getByRole("region", {
      name: "Tangkap kegiatan dengan bahasa alami"
    });
    const textarea = composerSection.getByLabel("Tangkap kegiatan dengan bahasa alami");
    await textarea.fill("Besok senin saya ada presentasi jam 10 pagi untuk matakuliah spk");
    await composerSection.getByRole("button", { name: "Buat Draft" }).click();

    await expect(
      composerSection.getByRole("region", { name: "Pertanyaan klarifikasi" })
    ).toHaveCount(0);
    const confirmRegion = page.getByRole("status", {
      name: "Konfirmasi draft hasil tangkapan"
    });
    await expect(confirmRegion).toBeVisible();
    await expect(confirmRegion).toContainText(/10\.00/);
    await expect(confirmRegion).toContainText(/presentasi/i);

    // 2. Test Asisten diff approval (reject routine change, approve draft creation) without leaving availability mutated for subsequent specs
    const threadRegion = page.getByRole("region", { name: "Percakapan Asisten MalamIn" });
    await navigateTo(page, "Asisten", isMobile);
    await page.getByRole("button", { name: "Sesi Baru" }).first().click();

    const assistantInput = page.getByLabel("Tulis pesan untuk Asisten MalamIn");
    await expect(assistantInput).toBeVisible();
    await assistantInput.fill("Atur jam tidur 23:15 bangun 06:45 jam tenang 22:15-06:45");
    await page.getByRole("button", { name: "Kirim", exact: true }).click();

    // Verify Rutinitas diff approval card is staged ("Menunggu Persetujuan") inside the visible thread
    await expect(threadRegion.getByRole("button", { name: "Setujui Perubahan" }).first()).toBeVisible();
    await expect(threadRegion.getByText("Menunggu Persetujuan").first()).toBeVisible();
    await expect(threadRegion.getByText("23:15").first()).toBeVisible();
    await expect(threadRegion.getByText("06:45").first()).toBeVisible();

    // Verify Pengaturan (Rutinitas & Komitmen) was NOT mutated before approval, then Reject cleanly
    await navigateTo(page, "Pengaturan", isMobile);
    await expect(page.locator("#routine-sleep-start")).toHaveValue("22:30");

    await navigateTo(page, "Asisten", isMobile);
    await threadRegion.getByRole("button", { name: "Tolak" }).first().click();
    await expect(threadRegion.getByText("Ditolak").first()).toBeVisible();

    // 3. Test approval-gated draft creation in Asisten
    await page.getByLabel("Mode eksekusi").selectOption("confirm_all");
    const assistantDraftTitle = `Draf Asisten ${testInfo.project.name} ${Date.now().toString(36)}`;
    await assistantInput.fill(`Buatkan draf tugas ${assistantDraftTitle} besok jam 14:00 butuh 45 menit`);
    await page.getByRole("button", { name: "Kirim", exact: true }).click();

    await expect(threadRegion.getByRole("button", { name: "Setujui Perubahan" }).first()).toBeVisible();
    await expect(threadRegion.getByText("Draft Kegiatan").first()).toBeVisible();

    // Verify Tugas does NOT contain the draft before approval
    await navigateTo(page, "Tugas", isMobile);
    await expect(page.getByText(assistantDraftTitle)).toHaveCount(0);

    // 4. Return to Asisten, approve diff card -> "Disetujui & Diterapkan"
    await navigateTo(page, "Asisten", isMobile);
    await threadRegion.getByRole("button", { name: "Setujui Perubahan" }).first().click();
    await expect(threadRegion.getByText("Disetujui & Diterapkan").first()).toBeVisible();
    await expect(threadRegion.getByRole("button", { name: "Setujui Perubahan" })).toHaveCount(0);

    // 5. Reload page -> confirm SQLite persistence on Asisten & applied draft in Tugas
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Hari Ini" })).toBeVisible({
      timeout: 10000
    });

    await navigateTo(page, "Tugas", isMobile);
    await expect(page.getByText(assistantDraftTitle).first()).toBeVisible();

    await navigateTo(page, "Asisten", isMobile);
    await expect(threadRegion.getByText("Disetujui & Diterapkan").first()).toBeVisible();

    // 6. Export JSON triggers clean download
    const downloadPromise = page.waitForEvent("download");
    await threadRegion.getByRole("button", { name: "Ekspor JSON" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^malamin-asisten-.*\.json$/);

    // 7. Delete session with explicit confirmation
    await threadRegion.getByRole("button", { name: "Hapus", exact: true }).click();
    const confirmDialog = page.getByRole("dialog", { name: "Hapus sesi konsultasi ini?" });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Ya, Hapus Sesi" }).click();
    await expect(confirmDialog).toBeHidden();
    await expect(threadRegion.getByText("Disetujui & Diterapkan")).toHaveCount(0);
  });

  test("auto-applies a free explicit block with Smart Auto and supports Undo", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await signInOrRegister(page, isMobile);
    await navigateTo(page, "Asisten", isMobile);
    await page.getByRole("button", { name: "Sesi Baru" }).first().click();

    const threadRegion = page.getByRole("region", { name: "Percakapan Asisten MalamIn" });
    const assistantInput = page.getByLabel("Tulis pesan untuk Asisten MalamIn");
    await expect(page.getByLabel("Mode eksekusi")).toHaveValue("smart_auto");
    await assistantInput.fill("Saya ingin bermain game hari Minggu jam 20.00 sampai jam 21.00");
    await page.getByRole("button", { name: "Kirim", exact: true }).click();

    await expect(threadRegion.getByText("Diterapkan Otomatis").first()).toBeVisible();
    await expect(threadRegion.getByText("Bermain game").first()).toBeVisible();
    await expect(threadRegion.getByRole("button", { name: "Setujui Perubahan" })).toHaveCount(0);
    await threadRegion.getByRole("button", { name: "Batalkan (Undo)" }).click();
    await expect(threadRegion.getByText("Dibatalkan (Undo)").first()).toBeVisible();
    await expect(threadRegion.getByRole("button", { name: "Batalkan (Undo)" })).toHaveCount(0);
  });

  test("submits Asisten message with Enter, keeps newline on Shift+Enter, and keeps composer visible in long threads", async ({
    page
  }, testInfo) => {
    const isMobile = testInfo.project.name === "mobile";
    await signInOrRegister(page, isMobile);

    await navigateTo(page, "Asisten", isMobile);
    await page.getByRole("button", { name: "Sesi Baru" }).first().click();

    const threadRegion = page.getByRole("region", { name: "Percakapan Asisten MalamIn" });
    const assistantInput = page.getByLabel("Tulis pesan untuk Asisten MalamIn");
    await expect(assistantInput).toBeVisible();

    // Shift+Enter inserts newline without submitting
    await assistantInput.focus();
    await assistantInput.fill("Baris pertama");
    await assistantInput.press("Shift+Enter");
    await assistantInput.type("Baris kedua");
    expect(await assistantInput.inputValue()).toContain("\n");
    await expect(threadRegion.getByLabel("Riwayat pesan konsultasi")).toHaveCount(0);

    // Enter sends the message immediately
    const historyList = threadRegion.getByLabel("Riwayat pesan konsultasi");
    await assistantInput.fill("Ringkas jadwal saya hari ini");
    await assistantInput.press("Enter");
    await expect(historyList.getByText("Ringkas jadwal saya hari ini")).toBeVisible();
    await expect(historyList.getByRole("button", { name: "Coba lagi" }).first()).toBeVisible();

    // Build a longer thread so the inner message list scrolls while composer stays pinned in viewport
    for (let i = 1; i <= 4; i += 1) {
      const prompt = `Cek ringkasan agenda ke-${i} minggu ini\nDengan detail jam kosong dan komitmen harian`;
      await assistantInput.fill(prompt);
      await assistantInput.press("Enter");
      await expect(historyList.getByText(`Cek ringkasan agenda ke-${i} minggu ini`)).toBeVisible();
    }

    await expect(assistantInput).toBeInViewport();
    await expect(threadRegion.getByRole("button", { name: "Kirim", exact: true })).toBeInViewport();
    if (!isMobile) {
      await expect(
        page.getByRole("complementary", { name: "Sesi Konsultasi" }).getByRole("button", {
          name: "Sesi Baru"
        })
      ).toBeInViewport();
    }
  });
});
