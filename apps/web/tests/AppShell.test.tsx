// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Account } from "@malamin/core";
import { AppShell, type AppShellProps } from "../src/components/AppShell";

const account: Account = {
  id: "usr_1",
  display_name: "Pengguna Lokal",
  timezone: "Asia/Jakarta",
  onboarding_completed: true,
  version: 1,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

function makeProps(overrides: Partial<AppShellProps> = {}): AppShellProps {
  return {
    activeSection: "today",
    onNavigate: vi.fn(),
    onQuickCreateActivity: vi.fn(),
    account,
    activeTimezone: "Asia/Jakarta",
    syncing: false,
    onRefresh: vi.fn(),
    onLogout: vi.fn(),
    loggingOut: false,
    children: <p>Konten uji</p>,
    ...overrides
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AppShell sidebar", () => {
  it("shows the Tambah Manual quick-create button and no reset-onboarding button", () => {
    render(<AppShell {...makeProps()} />);

    expect(screen.getByRole("button", { name: /Tambah Manual/i })).toBeTruthy();
    expect(screen.queryByText(/Tambah Kegiatan/i)).toBeNull();
    expect(screen.queryByText(/Ulangi Pengaturan Awal/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Ulangi Pengaturan Awal/i })).toBeNull();
  });

  it("calls onQuickCreateActivity when Tambah Manual is clicked", () => {
    const onQuickCreateActivity = vi.fn();
    render(<AppShell {...makeProps({ onQuickCreateActivity })} />);

    fireEvent.click(screen.getByRole("button", { name: /Tambah Manual/i }));

    expect(onQuickCreateActivity).toHaveBeenCalledTimes(1);
  });
});

describe("AppShell sync pill", () => {
  it("shows Menyinkronkan... and disables Muat Ulang while syncing, then Tersinkron after", () => {
    const onRefresh = vi.fn();
    const { rerender } = render(<AppShell {...makeProps({ syncing: true, onRefresh })} />);

    expect(screen.getByText("Menyinkronkan...")).toBeTruthy();
    expect(screen.queryByText("Tersinkron")).toBeNull();
    const refreshButton = screen.getByRole("button", { name: /Muat ulang data dari server lokal/i });
    expect(refreshButton).toHaveProperty("disabled", true);

    rerender(<AppShell {...makeProps({ syncing: false, onRefresh })} />);

    expect(screen.getByText("Tersinkron")).toBeTruthy();
    expect(screen.queryByText("Menyinkronkan...")).toBeNull();
    const enabledButton = screen.getByRole("button", { name: /Muat ulang data dari server lokal/i });
    expect(enabledButton).toHaveProperty("disabled", false);

    fireEvent.click(enabledButton);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});

describe("AppShell content width", () => {
  it("uses the widened max-width on main content by default", () => {
    const { container } = render(<AppShell {...makeProps()} />);

    const main = container.querySelector("#main-content");
    expect(main).toBeTruthy();
    expect(main?.className).toContain("max-w-[1440px]");
    expect(main?.className).not.toContain("max-w-6xl");
  });

  it("keeps max-w-none in wide mode", () => {
    const { container } = render(<AppShell {...makeProps({ wide: true })} />);

    const main = container.querySelector("#main-content");
    expect(main?.className).toContain("max-w-none");
    expect(main?.className).not.toContain("max-w-[1440px]");
  });
});
