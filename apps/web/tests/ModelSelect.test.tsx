// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModelSelect, type ModelOption } from "../src/components/ModelSelect";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const OPTIONS: ModelOption[] = [
  { id: "gpt-5-mini", label: "GPT-5 Mini", reasoning: true, contextWindow: 128_000 },
  { id: "claude-sonnet", label: "Claude Sonnet" },
  { id: "deepseek-chat" }
];

function renderSelect(
  overrides: Partial<{
    value: string;
    options: ModelOption[];
    disabled: boolean;
    loading: boolean;
    emptyMessage: string;
  }> = {}
) {
  const onChange = vi.fn();
  const utils = render(
    <ModelSelect
      value={overrides.value ?? ""}
      options={overrides.options ?? OPTIONS}
      onChange={onChange}
      ariaLabel="Model"
      disabled={overrides.disabled}
      loading={overrides.loading}
      emptyMessage={overrides.emptyMessage}
    />
  );
  const trigger = screen.getByLabelText("Model") as HTMLButtonElement;
  return { onChange, trigger, ...utils };
}

describe("ModelSelect", () => {
  it("shows the placeholder on the trigger when value is empty and opens the popover on click", () => {
    const { trigger } = renderSelect();

    expect(trigger.textContent).toContain("Pilih model...");
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.click(trigger);

    const listbox = screen.getByRole("listbox", { name: "Daftar model" });
    expect(listbox).toBeTruthy();
    // Default direction is downwards (zero rects in happy-dom never flip up).
    expect(listbox.parentElement?.className).toContain("top-full");
    expect(screen.getByRole("option", { name: /GPT-5 Mini/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /Claude Sonnet/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /deepseek-chat/ })).toBeTruthy();
    // Reasoning badge and context window are shown when present.
    expect(screen.getByText("Reasoning")).toBeTruthy();
    expect(screen.getByText("128k konteks")).toBeTruthy();
  });

  it("shows the selected option label (label ?? id) on the trigger and marks it aria-selected", () => {
    const { trigger } = renderSelect({ value: "gpt-5-mini" });

    expect(trigger.textContent).toContain("GPT-5 Mini");
    expect(trigger.textContent).not.toContain("gpt-5-mini");

    fireEvent.click(trigger);

    expect(screen.getByRole("option", { name: /GPT-5 Mini/ }).getAttribute("aria-selected")).toBe(
      "true"
    );
    expect(screen.getByRole("option", { name: /Claude Sonnet/ }).getAttribute("aria-selected")).toBe(
      "false"
    );
  });

  it("still shows a custom value that is not in options on the trigger", () => {
    const { trigger } = renderSelect({ value: "model-kustom-xyz" });

    expect(trigger.textContent).toContain("model-kustom-xyz");
  });

  it("filters options in real time, case-insensitively over id and label", () => {
    const { trigger } = renderSelect();

    fireEvent.click(trigger);
    const search = screen.getByPlaceholderText("Cari model...") as HTMLInputElement;

    fireEvent.change(search, { target: { value: "SONNET" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option", { name: /Claude Sonnet/ })).toBeTruthy();

    fireEvent.change(search, { target: { value: "deepseek" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option", { name: /deepseek-chat/ })).toBeTruthy();

    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });

  it("calls onChange with the option id and closes the popover on selection", () => {
    const { trigger, onChange } = renderSelect();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: /Claude Sonnet/ }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("claude-sonnet");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("shows the default empty message when options is empty", () => {
    const { trigger } = renderSelect({ options: [] });

    fireEvent.click(trigger);

    expect(screen.getByText("Belum ada model")).toBeTruthy();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("shows the custom emptyMessage when options is empty", () => {
    const { trigger } = renderSelect({
      options: [],
      emptyMessage: "Hubungkan provider dulu"
    });

    fireEvent.click(trigger);

    expect(screen.getByText("Hubungkan provider dulu")).toBeTruthy();
  });

  it('shows "Tidak ada model yang cocok" when the search filter matches nothing', () => {
    const { trigger } = renderSelect();

    fireEvent.click(trigger);
    fireEvent.change(screen.getByPlaceholderText("Cari model..."), {
      target: { value: "tidak-ada-model-ini" }
    });

    expect(screen.getByText("Tidak ada model yang cocok")).toBeTruthy();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("closes the popover on Escape", () => {
    const { trigger } = renderSelect();

    fireEvent.click(trigger);
    expect(screen.getByRole("listbox")).toBeTruthy();

    fireEvent.keyDown(screen.getByPlaceholderText("Cari model..."), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("closes the popover on outside mousedown", () => {
    const { trigger } = renderSelect();

    fireEvent.click(trigger);
    expect(screen.getByRole("listbox")).toBeTruthy();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("does not open the popover when disabled", () => {
    const { trigger, onChange } = renderSelect({ disabled: true });

    expect(trigger.disabled).toBe(true);

    fireEvent.click(trigger);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows a loading status on the trigger and in the popover instead of an empty list", () => {
    const { trigger } = renderSelect({ options: [], loading: true });

    expect(trigger.textContent).toContain("Memuat model...");

    fireEvent.click(trigger);

    // Once on the trigger, once as the popover status.
    expect(screen.getAllByText("Memuat model...")).toHaveLength(2);
    expect(screen.queryByText("Belum ada model")).toBeNull();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("works with getByLabelText via id plus a label htmlFor", () => {
    render(
      <div>
        <label htmlFor="model-select">Pilih Model AI</label>
        <ModelSelect id="model-select" value="claude-sonnet" options={OPTIONS} onChange={vi.fn()} />
      </div>
    );

    const trigger = screen.getByLabelText("Pilih Model AI") as HTMLButtonElement;
    expect(trigger.id).toBe("model-select");
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger.textContent).toContain("Claude Sonnet");
  });
});
