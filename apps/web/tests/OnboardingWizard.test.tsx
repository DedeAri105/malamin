// @vitest-environment happy-dom
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, Availability } from "@malamin/core";
import type * as ClientModule from "../src/api/client";

const {
  registerMock,
  saveAvailabilityMock,
  updateAvailabilityProfileMock,
  completeOnboardingMock,
  listAiModelsMock,
  saveAiCredentialMock,
  saveAiSelectionMock,
  testAiConnectionMock
} = vi.hoisted(() => ({
  registerMock: vi.fn(),
  saveAvailabilityMock: vi.fn(),
  updateAvailabilityProfileMock: vi.fn(),
  completeOnboardingMock: vi.fn(),
  listAiModelsMock: vi.fn(),
  saveAiCredentialMock: vi.fn(),
  saveAiSelectionMock: vi.fn(),
  testAiConnectionMock: vi.fn()
}));

vi.mock("../src/api/client", async () => {
  const actual = await vi.importActual<typeof ClientModule>("../src/api/client");
  return {
    ...actual,
    api: {
      ...actual.api,
      register: registerMock,
      saveAvailability: saveAvailabilityMock,
      updateAvailabilityProfile: updateAvailabilityProfileMock,
      completeOnboarding: completeOnboardingMock,
      listAiModels: listAiModelsMock,
      saveAiCredential: saveAiCredentialMock,
      saveAiSelection: saveAiSelectionMock,
      putAiSelection: saveAiSelectionMock,
      putAiCredential: saveAiCredentialMock,
      testConnection: testAiConnectionMock,
      testAiConnection: testAiConnectionMock
    }
  };
});

import {
  OnboardingWizard,
  type OnboardingProgressState,
  type OnboardingWizardProps
} from "../src/screens/OnboardingWizard";

afterEach(cleanup);

const account: Account = {
  id: "usr_1",
  display_name: "Pengguna Lokal",
  timezone: "Asia/Jakarta",
  onboarding_completed: false,
  version: 3,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

const availability: Availability = {
  id: "avl_1",
  account_id: "usr_1",
  timezone: "Asia/Jakarta",
  sleep_start: "22:30",
  sleep_end: "06:00",
  quiet_hours_start: "22:30",
  quiet_hours_end: "06:00",
  weekly_windows: [],
  focus_start: "08:00",
  focus_end: "17:00",
  version: 2,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

function WizardHarness(overrides: Partial<OnboardingWizardProps> = {}) {
  const [progress, setProgress] = useState<OnboardingProgressState>({
    step: 0,
    routineSkipped: false,
    mobileSkipped: false
  });
  const [currentAccount, setCurrentAccount] = useState<Account | null>(account);
  return (
    <OnboardingWizard
      account={currentAccount}
      availability={availability}
      progress={progress}
      onProgressChange={setProgress}
      onAvailabilitySaved={vi.fn()}
      onCompleted={vi.fn()}
      onLogout={vi.fn()}
      logoutError={null}
      loggingOut={false}
      onRetryLogout={vi.fn()}
      onDismissLogoutError={vi.fn()}
      {...overrides}
      onRegistered={(session) => {
        setCurrentAccount(session.account);
        overrides.onRegistered?.(session);
      }}
    />
  );
}

async function goToStep3() {
  fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
  await screen.findByRole("heading", { name: "Rutinitas & Fokus" });
  fireEvent.click(screen.getByRole("button", { name: "Simpan Rutinitas & Lanjut" }));
  await screen.findByRole("heading", { name: "Asisten AI / BYOK (Opsional)" });
}

beforeEach(() => {
  vi.clearAllMocks();
  listAiModelsMock.mockResolvedValue({ models: [{ id: "model-a" }, { id: "model-b" }] });
  saveAiCredentialMock.mockResolvedValue({ provider: "opencode-go", configured: true });
  saveAiSelectionMock.mockImplementation(async (payload: { provider: string; model: string }) => ({
    provider: payload.provider,
    model: payload.model
  }));
  testAiConnectionMock.mockResolvedValue({
    status: "connected",
    provider: "opencode-go",
    model: "model-a",
    category: "ok",
    latency_ms: 250,
    verified: true
  });
  saveAvailabilityMock.mockImplementation(async (payload: Record<string, unknown>) => ({
    ...availability,
    ...payload,
    version: 3
  }));
  updateAvailabilityProfileMock.mockResolvedValue(availability);
  completeOnboardingMock.mockResolvedValue({ ...account, onboarding_completed: true, version: 4 });
});

describe("Onboarding wizard Step 1 (Akun)", () => {
  it("first run: registers with name, timezone and confirmed PIN, then shows Step 2", async () => {
    const sessionAccount = { ...account, display_name: "Nadia", timezone: "Asia/Makassar" };
    registerMock.mockResolvedValue({
      token: "tok",
      account: sessionAccount,
      session: {},
      expires_at: "2026-11-26T01:00:00Z"
    });
    const onRegistered = vi.fn();

    render(
      <WizardHarness account={null} accountExists={false} onRegistered={onRegistered} />
    );

    expect(screen.getByText("Buat Akun Lokal")).toBeTruthy();
    expect(screen.queryByText(/Bahasa antarmuka/)).toBeNull();

    fireEvent.change(screen.getByLabelText("Nama tampilan"), { target: { value: "Nadia" } });
    fireEvent.change(screen.getByLabelText("Zona Waktu (IANA)"), {
      target: { value: "Asia/Makassar" }
    });
    fireEvent.change(screen.getByLabelText("PIN lokal (6–12 digit)"), {
      target: { value: "123456" }
    });
    fireEvent.change(screen.getByLabelText("Konfirmasi PIN lokal"), {
      target: { value: "123456" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Buat Akun & Lanjut" }));

    expect(await screen.findByRole("heading", { name: "Rutinitas & Fokus" })).toBeTruthy();
    expect(registerMock).toHaveBeenCalledWith({
      display_name: "Nadia",
      timezone: "Asia/Makassar",
      pin: "123456"
    });
    expect(onRegistered).toHaveBeenCalledWith(
      expect.objectContaining({ account: sessionAccount })
    );
  });

  it("first run: rejects a mismatched PIN confirmation without calling register", async () => {
    render(<WizardHarness account={null} accountExists={false} />);

    fireEvent.change(screen.getByLabelText("Nama tampilan"), { target: { value: "Nadia" } });
    fireEvent.change(screen.getByLabelText("PIN lokal (6–12 digit)"), {
      target: { value: "123456" }
    });
    fireEvent.change(screen.getByLabelText("Konfirmasi PIN lokal"), {
      target: { value: "654321" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Buat Akun & Lanjut" }));

    expect(await screen.findByText(/Konfirmasi PIN tidak cocok/)).toBeTruthy();
    expect(registerMock).not.toHaveBeenCalled();
  });

  it("restart with an existing account: shows current name/timezone, no PIN or register, Lanjut advances", async () => {
    render(<WizardHarness />);

    expect(screen.getByText("Pengguna Lokal")).toBeTruthy();
    expect(
      (screen.getByLabelText("Zona Waktu (IANA)") as HTMLSelectElement).value
    ).toBe("Asia/Jakarta");
    expect(screen.queryByLabelText(/PIN lokal/)).toBeNull();
    expect(screen.queryByLabelText("Konfirmasi PIN lokal")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    expect(await screen.findByRole("heading", { name: "Rutinitas & Fokus" })).toBeTruthy();
    expect(registerMock).not.toHaveBeenCalled();
  });
});

describe("Onboarding wizard Step 2 (Rutinitas & Fokus wajib)", () => {
  it("berjudul Rutinitas & Fokus tanpa tombol Lewati, heading Profil Fokus (Opsional)", async () => {
    render(<WizardHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
    expect(await screen.findByRole("heading", { name: "Rutinitas & Fokus" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /\(Opsional\)/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Lewati" })).toBeNull();
    expect(screen.queryByText(/Jika dilewati/)).toBeNull();
    expect(screen.getByText(/Jam Tenang notifikasi mengikuti Jam Tidur/)).toBeTruthy();
    expect(screen.getByText("Profil Fokus (Opsional)")).toBeTruthy();
  });

  it("memblokir simpan saat slot menabrak jam tidur 22:30–06:00", async () => {
    render(<WizardHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
    await screen.findByRole("heading", { name: "Rutinitas & Fokus" });

    fireEvent.click(screen.getByLabelText("Aktif Senin"));
    const slotStart = screen.getByLabelText("Mulai Senin slot 1");
    fireEvent.change(slotStart, { target: { value: "05:00" } });
    fireEvent.keyDown(slotStart, { key: "Enter" });

    const warnings = await screen.findAllByText(/menabrak jam tidur \(22:30–06:00\)/);
    expect(warnings.length).toBeGreaterThan(0);
    const saveButton = screen.getByRole("button", {
      name: "Simpan Rutinitas & Lanjut"
    }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);
    expect(saveAvailabilityMock).not.toHaveBeenCalled();

    // Memperbaiki slot mengaktifkan kembali tombol simpan. Input di-query ulang
    // karena editor me-remount slot saat jamnya berubah (key berisi jam mulai).
    const slotStartFixed = screen.getByLabelText("Mulai Senin slot 1");
    fireEvent.change(slotStartFixed, { target: { value: "08:00" } });
    fireEvent.keyDown(slotStartFixed, { key: "Enter" });
    expect(saveButton.disabled).toBe(false);

    fireEvent.click(saveButton);
    expect(await screen.findByRole("heading", { name: "Asisten AI / BYOK (Opsional)" })).toBeTruthy();
    expect(saveAvailabilityMock).toHaveBeenCalledWith(
      expect.objectContaining({ weekly_windows: [{ day: 1, start: "08:00", end: "21:00" }] }),
      availability.version
    );
  });

  it("saving the mandatory routine advances to the AI step, AI can be deferred, and HP step completes onboarding", async () => {
    const onCompleted = vi.fn();
    render(<WizardHarness onCompleted={onCompleted} />);

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
    await screen.findByRole("heading", { name: "Rutinitas & Fokus" });
    expect(screen.queryByRole("button", { name: "Lewati" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Simpan Rutinitas & Lanjut" }));
    expect(await screen.findByRole("heading", { name: "Asisten AI / BYOK (Opsional)" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Atur Nanti" }));
    expect(await screen.findByText(/Sambungkan HP & Selesai/)).toBeTruthy();
    expect(screen.getByText(/Hubungkan Perangkat HP/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Mulai Gunakan MalamIn/ }));

    await act(async () => {});
    expect(completeOnboardingMock).toHaveBeenCalledWith(account.version);
    expect(onCompleted).toHaveBeenCalledWith(
      expect.objectContaining({ onboarding_completed: true })
    );
  });

  it("saving routine writes quiet hours equal to sleep hours, shows no focus time inputs, and preserves the saved focus window", async () => {
    render(<WizardHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
    await screen.findByRole("heading", { name: "Rutinitas & Fokus" });

    expect(screen.queryByLabelText("Jam tenang mulai")).toBeNull();
    expect(screen.queryByLabelText(/Zona Waktu/)).toBeNull();
    expect(screen.queryByText(/Jendela ketersediaan mingguan/)).toBeNull();
    expect(screen.queryByLabelText("Mulai fokus")).toBeNull();
    expect(screen.queryByLabelText("Selesai fokus")).toBeNull();
    expect(
      screen.getByText(/Ritme kerja & jeda agar AI memecah tugas panjang menjadi blok yang nyaman/)
    ).toBeTruthy();
    expect(screen.getByLabelText("Durasi sesi fokus (menit)")).toBeTruthy();
    expect(screen.getByLabelText("Durasi istirahat (menit)")).toBeTruthy();

    const sleepStartInput = screen.getByLabelText("Mulai tidur");
    fireEvent.change(sleepStartInput, { target: { value: "23:00" } });
    fireEvent.keyDown(sleepStartInput, { key: "Enter" });
    const sleepEndInput = screen.getByLabelText("Bangun");
    fireEvent.change(sleepEndInput, { target: { value: "05:30" } });
    fireEvent.keyDown(sleepEndInput, { key: "Enter" });
    fireEvent.click(screen.getByLabelText("Aktif Senin"));
    fireEvent.change(screen.getByLabelText("Durasi sesi fokus (menit)"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan Rutinitas & Lanjut" }));

    expect(await screen.findByRole("heading", { name: "Asisten AI / BYOK (Opsional)" })).toBeTruthy();
    expect(saveAvailabilityMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sleep_start: "23:00",
        sleep_end: "05:30",
        quiet_hours_start: "23:00",
        quiet_hours_end: "05:30",
        weekly_windows: [{ day: 1, start: "08:00", end: "21:00" }]
      }),
      availability.version
    );
    expect(updateAvailabilityProfileMock).toHaveBeenCalledWith({
      focus_start: "08:00",
      focus_end: "17:00",
      preferred_session_minutes: 50,
      preferred_break_minutes: null
    });
  });
});

describe("Onboarding wizard Step 3 (BYOK) tiga tahap", () => {
  it("Simpan Kunci & Muat Model tidak menguji koneksi; tanpa pre-select, Simpan & Uji terkunci sampai model dipilih via ModelSelect lalu menguji model terpilih", async () => {
    render(<WizardHarness />);
    await goToStep3();

    const modelTrigger = screen.getByRole("button", { name: "Model" });
    const testButton = screen.getByRole("button", {
      name: "Simpan & Uji Koneksi"
    }) as HTMLButtonElement;
    expect(testButton.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Kunci API"), { target: { value: "sk-test" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan Kunci & Muat Model" }));

    expect(await screen.findByText(/Kunci API tersimpan/)).toBeTruthy();
    expect(saveAiCredentialMock).toHaveBeenCalledWith("opencode-go", { api_key: "sk-test" });
    expect(listAiModelsMock).toHaveBeenCalledWith("opencode-go", true);
    expect(testAiConnectionMock).not.toHaveBeenCalled();
    expect(saveAiSelectionMock).not.toHaveBeenCalled();
    // Daftar model termuat, tetapi tidak ada yang terpilih (tanpa pre-select).
    expect(modelTrigger.textContent).toContain("Pilih model");
    expect(testButton.disabled).toBe(true);

    fireEvent.click(modelTrigger);
    fireEvent.click(await screen.findByRole("option", { name: "model-b" }));
    expect(testButton.disabled).toBe(false);

    fireEvent.click(testButton);

    expect(await screen.findByText(/Koneksi terverifikasi/)).toBeTruthy();
    expect(screen.getByText(/latensi 250 ms/)).toBeTruthy();
    expect(saveAiSelectionMock).toHaveBeenCalledWith({
      provider: "opencode-go",
      model: "model-b"
    });
    expect(testAiConnectionMock).toHaveBeenCalledWith({
      provider: "opencode-go",
      model: "model-b"
    });
  });

  it("custom provider: Base URL wajib di tahap kunci, kunci API opsional, lalu uji dengan Custom Model ID", async () => {
    render(<WizardHarness />);
    await goToStep3();

    fireEvent.change(screen.getByLabelText("Provider"), {
      target: { value: "custom-openai" }
    });
    expect(screen.getByLabelText("Base URL")).toBeTruthy();
    expect(screen.getByLabelText("Kunci API (opsional)")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Custom Model ID"), {
      target: { value: "my-model" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan Kunci & Muat Model" }));

    expect(await screen.findByText(/Base URL wajib diisi/)).toBeTruthy();
    expect(saveAiCredentialMock).not.toHaveBeenCalled();
    expect(testAiConnectionMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Base URL"), {
      target: { value: "https://api.example.com/v1" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan Kunci & Muat Model" }));

    expect(await screen.findByText(/Kunci API tersimpan/)).toBeTruthy();
    expect(saveAiCredentialMock).toHaveBeenCalledWith("custom-openai", {
      base_url: "https://api.example.com/v1"
    });
    expect(testAiConnectionMock).not.toHaveBeenCalled();

    const testButton = screen.getByRole("button", {
      name: "Simpan & Uji Koneksi"
    }) as HTMLButtonElement;
    expect(testButton.disabled).toBe(false);

    fireEvent.click(testButton);

    expect(await screen.findByText(/Koneksi terverifikasi/)).toBeTruthy();
    expect(saveAiSelectionMock).toHaveBeenCalledWith({
      provider: "custom-openai",
      model: "my-model"
    });
    expect(testAiConnectionMock).toHaveBeenCalledWith({
      provider: "custom-openai",
      model: "my-model"
    });
  });
});
