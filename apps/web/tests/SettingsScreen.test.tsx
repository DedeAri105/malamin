// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Account } from "@malamin/core";

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return { ...actual };
});

import { api } from "../src/api/client";
import { SettingsScreen, type SettingsScreenProps, type SettingsTab } from "../src/screens/SettingsScreen";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const account: Account = {
  id: "usr_1",
  display_name: "Ayu",
  timezone: "Asia/Jakarta",
  onboarding_completed: true,
  version: 1,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z"
};

function props(overrides: Partial<SettingsScreenProps> = {}): SettingsScreenProps {
  return {
    account,
    availability: null,
    onAvailabilitySaved: vi.fn(),
    onCommitmentsChanged: async () => {},
    onRestartOnboarding: vi.fn(),
    restartingOnboarding: false,
    onLogout: vi.fn(),
    loggingOut: false,
    onAccountReset: vi.fn(),
    ...overrides
  };
}

function renderTab(tab: SettingsTab, overrides: Partial<SettingsScreenProps> = {}) {
  return render(<SettingsScreen {...props({ activeTab: tab, ...overrides })} />);
}

describe("SettingsScreen", () => {
  it("renders the mobile pairing section on the account tab", () => {
    renderTab("account");

    expect(document.getElementById("settings-panel-account")).toBeTruthy();
    expect(screen.getByText("Hubungkan Perangkat HP (QR Pairing)")).toBeTruthy();
    expect(screen.getByText("Buat Kode QR Pairing")).toBeTruthy();
  });

  it("renders the focus profile on the routine tab without the dead commitments block", () => {
    renderTab("routine");

    expect(screen.getByText(/Rutinitas & Ketersediaan Mingguan/)).toBeTruthy();
    expect(screen.getByText(/Profil Fokus & Ritme Kerja/)).toBeTruthy();
    expect(screen.queryByText("Tambah Komitmen Tetap")).toBeNull();
    expect(screen.queryByText("Daftar Komitmen")).toBeNull();
  });

  it("reports tab changes to the coordinator while keeping the internal tab", () => {
    const onTabChange = vi.fn();
    renderTab("routine", { onTabChange });

    fireEvent.click(document.getElementById("settings-tab-ai")!);

    expect(onTabChange).toHaveBeenCalledWith("ai");
  });

  it("shows the local account section with an explicit data-kept note and no technical cards", () => {
    renderTab("account");

    expect(screen.getByText("Akun Lokal & Pengaturan Awal")).toBeTruthy();
    expect(screen.getByText(/data tidak dihapus/)).toBeTruthy();
    expect(screen.queryByText(/Alat diagnostik/)).toBeNull();
    expect(screen.queryByText(/Uji Resolusi Waktu/)).toBeNull();
    expect(screen.queryByText("Revisi Rencana Aktif")).toBeNull();
  });

  it("changes the PIN through api.changePin with the entered values", async () => {
    const changePin = vi.spyOn(api, "changePin").mockResolvedValue(undefined);
    renderTab("account");

    fireEvent.change(screen.getByLabelText("PIN Lama"), { target: { value: "123456" } });
    fireEvent.change(screen.getByLabelText("PIN Baru"), { target: { value: "654321" } });
    fireEvent.change(screen.getByLabelText("Konfirmasi PIN Baru"), {
      target: { value: "654321" }
    });
    fireEvent.submit(screen.getByLabelText("PIN Lama").closest("form")!);

    expect(await screen.findByText(/PIN berhasil diubah/)).toBeTruthy();
    expect(changePin).toHaveBeenCalledTimes(1);
    expect(changePin).toHaveBeenCalledWith("123456", "654321");
    expect(screen.getByText(/bun run reset-pin/)).toBeTruthy();
  });

  it("does not call api.changePin when the PIN confirmation differs", async () => {
    const changePin = vi.spyOn(api, "changePin").mockResolvedValue(undefined);
    renderTab("account");

    fireEvent.change(screen.getByLabelText("PIN Lama"), { target: { value: "123456" } });
    fireEvent.change(screen.getByLabelText("PIN Baru"), { target: { value: "654321" } });
    fireEvent.change(screen.getByLabelText("Konfirmasi PIN Baru"), {
      target: { value: "111111" }
    });
    fireEvent.submit(screen.getByLabelText("PIN Lama").closest("form")!);

    expect(await screen.findByText(/Konfirmasi PIN baru tidak sama/)).toBeTruthy();
    expect(changePin).not.toHaveBeenCalled();
  });

  it("requires the account PIN and the exact confirmation text before resetting", async () => {
    const resetAccount = vi.spyOn(api, "resetAccount").mockResolvedValue({ reset: true });
    const onAccountReset = vi.fn();
    renderTab("account", { onAccountReset });

    const resetButton = screen.getByRole("button", {
      name: /Reset Akun & Hapus Semua Data/
    }) as HTMLButtonElement;
    const form = screen.getByLabelText("PIN Akun").closest("form")!;

    expect(resetButton.disabled).toBe(true);
    fireEvent.submit(form);

    fireEvent.change(screen.getByLabelText("PIN Akun"), { target: { value: "123456" } });
    expect(resetButton.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/HAPUS SEMUA DATA/), {
      target: { value: "hapus semua data" }
    });
    expect(resetButton.disabled).toBe(true);
    fireEvent.submit(form);
    expect(resetAccount).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/HAPUS SEMUA DATA/), {
      target: { value: "HAPUS SEMUA DATA" }
    });
    expect(resetButton.disabled).toBe(false);
    fireEvent.submit(form);

    await vi.waitFor(() => {
      expect(resetAccount).toHaveBeenCalledWith("123456", "HAPUS SEMUA DATA");
    });
    expect(onAccountReset).toHaveBeenCalledTimes(1);
  });
});
