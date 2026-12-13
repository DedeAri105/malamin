// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Account } from "@malamin/core";

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return { ...actual };
});

import { SettingsScreen, type SettingsScreenProps, type SettingsTab } from "../src/screens/SettingsScreen";

afterEach(cleanup);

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
    commitments: [],
    activeRevision: null,
    onAvailabilitySaved: vi.fn(),
    onCommitmentsChanged: async () => {},
    onRestartOnboarding: vi.fn(),
    restartingOnboarding: false,
    onLogout: vi.fn(),
    loggingOut: false,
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
});
