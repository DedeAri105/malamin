// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  WeeklyScheduleEditor,
  coreDayForUiIndex,
  uiIndexForCoreDay,
  type WeeklyWindow
} from "../src/components/WeeklyScheduleEditor";

afterEach(cleanup);

function renderEditor(value: WeeklyWindow[], onChange = vi.fn()) {
  const result = render(<WeeklyScheduleEditor value={value} onChange={onChange} />);
  return { ...result, onChange };
}

describe("WeeklyScheduleEditor day conversion", () => {
  it("maps Senin..Minggu to core days 1..6,0 (Luxon weekday % 7)", () => {
    expect(coreDayForUiIndex(0)).toBe(1); // Senin
    expect(coreDayForUiIndex(5)).toBe(6); // Sabtu
    expect(coreDayForUiIndex(6)).toBe(0); // Minggu
    expect(uiIndexForCoreDay(1)).toBe(0);
    expect(uiIndexForCoreDay(6)).toBe(5);
    expect(uiIndexForCoreDay(0)).toBe(6);
  });
});

describe("WeeklyScheduleEditor", () => {
  it("toggling a day On adds one default slot with the core day number", () => {
    const { onChange } = renderEditor([]);

    fireEvent.click(screen.getByLabelText("Aktif Selasa"));

    expect(onChange).toHaveBeenCalledWith([{ day: 2, start: "19:00", end: "21:00" }]);
  });

  it("toggling Minggu On uses core day 0, and toggling it Off removes its windows", () => {
    const { onChange } = renderEditor([{ day: 0, start: "09:00", end: "11:00" }]);

    fireEvent.click(screen.getByLabelText("Aktif Minggu"));

    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("renders existing windows under the matching day with labeled time inputs", () => {
    renderEditor([{ day: 1, start: "08:00", end: "10:00" }]);

    expect((screen.getByLabelText("Aktif Senin") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Mulai Senin slot 1") as HTMLInputElement).value).toBe("08:00");
    expect((screen.getByLabelText("Selesai Senin slot 1") as HTMLInputElement).value).toBe("10:00");
    expect((screen.getByLabelText("Aktif Rabu") as HTMLInputElement).checked).toBe(false);
  });

  it("adds slots up to the maximum of 3 per day, then disables + slot", () => {
    const { onChange } = renderEditor([
      { day: 3, start: "08:00", end: "09:00" },
      { day: 3, start: "10:00", end: "11:00" }
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Tambah slot Rabu" }));
    expect(onChange).toHaveBeenCalledWith([
      { day: 3, start: "08:00", end: "09:00" },
      { day: 3, start: "10:00", end: "11:00" },
      { day: 3, start: "11:00", end: "12:00" }
    ]);

    cleanup();
    const full = renderEditor([
      { day: 3, start: "08:00", end: "09:00" },
      { day: 3, start: "10:00", end: "11:00" },
      { day: 3, start: "19:00", end: "21:00" }
    ]);
    expect(
      (screen.getByRole("button", { name: "Tambah slot Rabu" }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(full.onChange).not.toHaveBeenCalled();
  });

  it("adding a slot continues the last slot instead of duplicating it", () => {
    const { onChange } = renderEditor([{ day: 2, start: "19:00", end: "21:00" }]);

    fireEvent.click(screen.getByRole("button", { name: "Tambah slot Selasa" }));

    expect(onChange).toHaveBeenCalledWith([
      { day: 2, start: "19:00", end: "21:00" },
      { day: 2, start: "21:00", end: "23:00" }
    ]);
  });

  it("adding a slot clamps the continuation end to 23:59", () => {
    const { onChange } = renderEditor([{ day: 2, start: "22:00", end: "23:30" }]);

    fireEvent.click(screen.getByRole("button", { name: "Tambah slot Selasa" }));

    expect(onChange).toHaveBeenCalledWith([
      { day: 2, start: "22:00", end: "23:30" },
      { day: 2, start: "23:30", end: "23:59" }
    ]);
  });

  it("adding a slot falls back to the default when no room remains after 23:59", () => {
    const { onChange } = renderEditor([{ day: 2, start: "22:30", end: "23:59" }]);

    fireEvent.click(screen.getByRole("button", { name: "Tambah slot Selasa" }));

    expect(onChange).toHaveBeenCalledWith([
      { day: 2, start: "19:00", end: "21:00" },
      { day: 2, start: "22:30", end: "23:59" }
    ]);
  });

  it("deleting the last slot turns the day Off", () => {
    const { onChange } = renderEditor([{ day: 5, start: "19:00", end: "21:00" }]);

    fireEvent.click(screen.getByRole("button", { name: "Hapus slot Jumat 1" }));

    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("preset Samakan hari kerja sets one default slot Senin-Jumat only", () => {
    const { onChange } = renderEditor([{ day: 0, start: "08:00", end: "09:00" }]);

    fireEvent.click(screen.getByRole("button", { name: "Samakan hari kerja" }));

    expect(onChange).toHaveBeenCalledWith([
      { day: 1, start: "19:00", end: "21:00" },
      { day: 2, start: "19:00", end: "21:00" },
      { day: 3, start: "19:00", end: "21:00" },
      { day: 4, start: "19:00", end: "21:00" },
      { day: 5, start: "19:00", end: "21:00" }
    ]);
  });

  it("preset Setiap hari sets all seven days including Minggu as day 0 last", () => {
    const { onChange } = renderEditor([]);

    fireEvent.click(screen.getByRole("button", { name: "Setiap hari" }));

    const next = onChange.mock.calls[0][0] as WeeklyWindow[];
    expect(next).toHaveLength(7);
    expect(next.map((w) => w.day)).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  it("editing a time input emits the updated slot", () => {
    const { onChange } = renderEditor([{ day: 4, start: "19:00", end: "21:00" }]);
    const input = screen.getByLabelText("Mulai Kamis slot 1");

    fireEvent.change(input, {
      target: { value: "18:30" }
    });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onChange).toHaveBeenCalledWith([{ day: 4, start: "18:30", end: "21:00" }]);
  });
});
