// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Availability } from "@malamin/core";

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return {
    ...actual,
    updateAvailabilityProfile: vi.fn(),
    api: { ...actual.api, saveAvailability: vi.fn() }
  };
});

import { RoutineCommitmentsScreen } from "../src/screens/RoutineCommitmentsScreen";
import { api, updateAvailabilityProfile } from "../src/api/client";

afterEach(cleanup);

const availability: Availability = {
  id: "avl_1",
  account_id: "usr_1",
  timezone: "Asia/Jakarta",
  sleep_start: "22:30",
  sleep_end: "06:00",
  quiet_hours_start: "22:00",
  quiet_hours_end: "06:00",
  weekly_windows: [],
  focus_start: "08:00",
  focus_end: "17:00",
  preferred_session_minutes: 45,
  preferred_break_minutes: 10,
  version: 2,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z"
};

function renderScreen(props: Partial<Parameters<typeof RoutineCommitmentsScreen>[0]> = {}) {
  return render(
    <RoutineCommitmentsScreen
      accountTimezone="Asia/Jakarta"
      availability={null}
      onAvailabilitySaved={vi.fn()}
      onCommitmentsChanged={async () => {}}
      {...props}
    />
  );
}

function focusForm() {
  return screen.getByRole("form", { name: "Profil fokus dan ritme kerja" });
}

describe("RoutineCommitmentsScreen focus profile", () => {
  it("renders the saved focus profile and no longer renders the dead commitments block", () => {
    renderScreen({ availability });

    expect(screen.getByText(/Profil Fokus & Ritme Kerja/)).toBeTruthy();
    expect(screen.getByText(/Jam Paling Produktif \(Opsional\)/)).toBeTruthy();
    expect(
      screen.getByText(
        /Rentang waktu favorit di dalam jam aktifmu agar AI memprioritaskan tugas berat di jam ini/
      )
    ).toBeTruthy();
    expect((screen.getByLabelText("Mulai fokus") as HTMLInputElement).value).toBe("08:00");
    expect((screen.getByLabelText("Durasi sesi fokus (menit)") as HTMLInputElement).value).toBe("45");
    expect(screen.queryByText("Tambah Komitmen Tetap")).toBeNull();
    expect(screen.queryByText("Daftar Komitmen")).toBeNull();
  });

  it("saves the focus profile through the contract wrapper and syncs the saved availability", async () => {
    const onAvailabilitySaved = vi.fn();
    vi.mocked(updateAvailabilityProfile).mockResolvedValue(availability);
    renderScreen({ onAvailabilitySaved });

    const focusStartInput = screen.getByLabelText("Mulai fokus");
    fireEvent.change(focusStartInput, { target: { value: "09:00" } });
    fireEvent.keyDown(focusStartInput, { key: "Enter" });
    const focusEndInput = screen.getByLabelText("Selesai fokus");
    fireEvent.change(focusEndInput, { target: { value: "16:00" } });
    fireEvent.keyDown(focusEndInput, { key: "Enter" });
    fireEvent.change(screen.getByLabelText("Durasi sesi fokus (menit)"), {
      target: { value: "50" }
    });
    fireEvent.change(screen.getByLabelText("Durasi istirahat (menit)"), {
      target: { value: "10" }
    });
    fireEvent.submit(focusForm());

    expect(updateAvailabilityProfile).toHaveBeenCalledWith({
      focus_start: "09:00",
      focus_end: "16:00",
      preferred_session_minutes: 50,
      preferred_break_minutes: 10
    });
    expect(await screen.findByText("Profil fokus dan ritme kerja berhasil disimpan.")).toBeTruthy();
    expect(onAvailabilitySaved).toHaveBeenCalledWith(availability);
  });

  it("rejects an out-of-range session duration without calling the API", async () => {
    renderScreen();

    fireEvent.change(screen.getByLabelText("Durasi sesi fokus (menit)"), {
      target: { value: "500" }
    });
    fireEvent.submit(focusForm());

    expect(updateAvailabilityProfile).not.toHaveBeenCalled();
    expect(await screen.findByText(/5-240 menit/)).toBeTruthy();
  });
});

describe("RoutineCommitmentsScreen quiet hours toggle", () => {
  it("hides separate quiet inputs by default and reveals them when the toggle is enabled", () => {
    renderScreen({ availability: null });

    const toggle = screen.getByLabelText(
      "Bedakan Jam Tenang notifikasi dari Jam Tidur"
    ) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(screen.queryByLabelText("Jam tenang mulai")).toBeNull();
    expect(screen.queryByLabelText("Jam tenang selesai")).toBeNull();

    fireEvent.click(toggle);

    expect(toggle.checked).toBe(true);
    expect(screen.getByLabelText("Jam tenang mulai")).toBeTruthy();
    expect(screen.getByLabelText("Jam tenang selesai")).toBeTruthy();
  });

  it("starts separated when saved quiet hours differ from sleep hours", () => {
    renderScreen({ availability });

    const toggle = screen.getByLabelText(
      "Bedakan Jam Tenang notifikasi dari Jam Tidur"
    ) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect((screen.getByLabelText("Jam tenang mulai") as HTMLInputElement).value).toBe("22:00");
  });

  it("renders the weekly schedule editor days instead of the old slot list", () => {
    renderScreen({ availability: null });

    expect(screen.getByLabelText("Aktif Senin")).toBeTruthy();
    expect(screen.getByLabelText("Aktif Minggu")).toBeTruthy();
    expect(screen.queryByText("Tambah Slot")).toBeNull();
    expect(screen.getByText("Jam Aktif Berkegiatan")).toBeTruthy();
    expect(screen.queryByText(/Jendela ketersediaan mingguan/)).toBeNull();
  });
});

describe("RoutineCommitmentsScreen routine save validation", () => {
  const overlappingAvailability: Availability = {
    ...availability,
    weekly_windows: [{ day: 1, start: "21:00", end: "23:00" }]
  };

  function saveButton() {
    return screen.getByRole("button", { name: "Simpan Rutinitas" }) as HTMLButtonElement;
  }

  it("disables Simpan Rutinitas with a summary when a slot overlaps sleep, then re-enables after fixing it", async () => {
    vi.mocked(api.saveAvailability).mockResolvedValue(overlappingAvailability);
    renderScreen({ availability: overlappingAvailability });

    expect(saveButton().disabled).toBe(true);
    expect(screen.getByText(/Perbaiki jam aktif berikut sebelum menyimpan/)).toBeTruthy();
    expect(screen.getAllByText(/menabrak jam tidur/).length).toBeGreaterThanOrEqual(1);

    const form = saveButton().closest("form") as HTMLFormElement;
    fireEvent.submit(form);
    expect(api.saveAvailability).not.toHaveBeenCalled();

    const endInput = screen.getByLabelText("Selesai Senin slot 1");
    fireEvent.change(endInput, { target: { value: "21:30" } });
    fireEvent.keyDown(endInput, { key: "Enter" });

    expect(saveButton().disabled).toBe(false);
    expect(screen.queryByText(/Perbaiki jam aktif berikut sebelum menyimpan/)).toBeNull();

    fireEvent.submit(form);

    expect(api.saveAvailability).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText(
        "Rutinitas, jam tenang, dan ketersediaan mingguan berhasil disimpan."
      )
    ).toBeTruthy();
    expect(screen.queryByText(/menabrak jam tidur/)).toBeNull();
  });
});
