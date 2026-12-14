// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TimePicker } from "../src/components/TimePicker";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderPicker(value = "06:00") {
  const onChange = vi.fn();
  const utils = render(<TimePicker value={value} onChange={onChange} ariaLabel="Waktu mulai" />);
  const input = screen.getByLabelText("Waktu mulai") as HTMLInputElement;
  return { onChange, input, ...utils };
}

function hourGroup(): HTMLElement {
  return screen.getByRole("group", { name: "Jam" });
}

function minuteGroup(): HTMLElement {
  return screen.getByRole("group", { name: "Menit" });
}

describe("TimePicker", () => {
  it("opens the popover when clicking directly on the text/number area, with hours 00-23 and minutes 00/05/10/15/20/25/30/35/40/45/50/55", () => {
    const { input } = renderPicker("06:00");

    expect(input.type).toBe("text");
    expect(input.value).toBe("06:00");
    expect(screen.queryByRole("group", { name: "Jam" })).toBeNull();

    fireEvent.click(input);

    const jam = hourGroup();
    const menit = minuteGroup();
    expect(within(jam).getAllByRole("button")).toHaveLength(24);
    for (let hour = 0; hour < 24; hour += 1) {
      expect(within(jam).getByText(String(hour).padStart(2, "0"))).toBeTruthy();
    }
    expect(within(menit).getAllByRole("button")).toHaveLength(12);
    for (const minute of ["00", "05", "10", "15", "20", "25", "30", "35", "40", "45", "50", "55"]) {
      expect(within(menit).getByText(minute)).toBeTruthy();
    }

    // Active hour/minute are highlighted.
    expect(within(jam).getByText("06").getAttribute("aria-current")).toBe("true");
    expect(within(menit).getByText("00").getAttribute("aria-current")).toBe("true");
    expect(within(jam).getByText("06").getAttribute("aria-selected")).toBe("true");
  });

  it('calls onChange with "22:35" after clicking hour 22 then minute 35, with no AM/PM text anywhere', () => {
    const { input, onChange } = renderPicker("06:00");

    fireEvent.click(input);
    fireEvent.click(within(hourGroup()).getByText("22"));
    expect(onChange).toHaveBeenCalledWith("22:00");

    fireEvent.click(within(minuteGroup()).getByText("35"));
    expect(onChange).toHaveBeenLastCalledWith("22:35");
    expect(onChange.mock.calls).toEqual([["22:00"], ["22:35"]]);

    // The text input follows the picked value even before the parent re-renders it.
    expect(input.value).toBe("22:35");
    expect(document.body.textContent ?? "").not.toMatch(/\bAM\b|\bPM\b|A\.M\.|P\.M\./);
    expect(screen.queryByText(/AM|PM/)).toBeNull();
  });

  it("calls onChange on Enter after typing a valid manual time", () => {
    const { input, onChange } = renderPicker("06:00");

    fireEvent.change(input, { target: { value: "07:20" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("07:20");
    expect(input.value).toBe("07:20");
  });

  it("calls onChange on blur after typing a valid manual time", () => {
    const { input, onChange } = renderPicker("06:00");

    fireEvent.change(input, { target: { value: "08:45" } });
    fireEvent.blur(input);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("08:45");
    expect(input.value).toBe("08:45");
  });

  it("rejects 25:99 on Enter without calling onChange and restores the last valid text", () => {
    const { input, onChange } = renderPicker("06:00");

    fireEvent.change(input, { target: { value: "25:99" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe("06:00");
  });

  it("rejects an invalid manual time on blur without calling onChange and restores the last valid text", () => {
    const { input, onChange } = renderPicker("06:00");

    fireEvent.change(input, { target: { value: "99:99" } });
    fireEvent.blur(input);

    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe("06:00");
  });

  it("closes the popover on Escape", () => {
    const { input } = renderPicker("06:00");

    fireEvent.click(input);
    expect(hourGroup()).toBeTruthy();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Jam" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Menit" })).toBeNull();
  });

  it("closes the popover on outside mousedown", () => {
    const { input } = renderPicker("06:00");

    fireEvent.click(input);
    expect(hourGroup()).toBeTruthy();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("group", { name: "Jam" })).toBeNull();
  });

  it("closes the popover on outside click", () => {
    const { input } = renderPicker("06:00");

    fireEvent.click(input);
    expect(hourGroup()).toBeTruthy();

    fireEvent.click(document.body);
    expect(screen.queryByRole("group", { name: "Jam" })).toBeNull();
  });

  it("does not open the popover when disabled", () => {
    const onChange = vi.fn();
    render(<TimePicker value="06:00" onChange={onChange} ariaLabel="Waktu mulai" disabled />);
    const input = screen.getByLabelText("Waktu mulai") as HTMLInputElement;

    expect(input.disabled).toBe(true);

    fireEvent.click(input);
    fireEvent.focus(input);
    expect(screen.queryByRole("group", { name: "Jam" })).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("works with getByLabelText via id plus a label htmlFor", () => {
    render(
      <div>
        <label htmlFor="mulai">Mulai</label>
        <TimePicker id="mulai" value="19:00" onChange={vi.fn()} />
      </div>
    );

    const input = screen.getByLabelText("Mulai") as HTMLInputElement;
    expect(input.id).toBe("mulai");
    expect(input.value).toBe("19:00");
  });

  it("uses minute 00 when only the hour is picked from an empty value", () => {
    const onChange = vi.fn();
    render(
      <TimePicker value="" onChange={onChange} ariaLabel="Waktu mulai" placeholder="Pilih waktu" />
    );
    const input = screen.getByLabelText("Waktu mulai") as HTMLInputElement;

    expect(screen.getByPlaceholderText("Pilih waktu")).toBeTruthy();
    expect(input.value).toBe("");

    fireEvent.click(input);
    fireEvent.click(within(hourGroup()).getByText("09"));

    expect(onChange).toHaveBeenCalledWith("09:00");
    expect(input.value).toBe("09:00");
  });

  it("follows an external controlled value change and resets an unvalidated draft", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <TimePicker value="06:00" onChange={onChange} ariaLabel="Waktu mulai" />
    );
    const input = screen.getByLabelText("Waktu mulai") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "25:99" } });
    expect(input.value).toBe("25:99");

    rerender(<TimePicker value="11:11" onChange={onChange} ariaLabel="Waktu mulai" />);
    expect(input.value).toBe("11:11");
    expect(onChange).not.toHaveBeenCalled();
  });
});
