// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TodayFocusItem } from "@malamin/core";
import { FocusSessionPanel } from "../src/components/FocusSessionPanel";

const { finishFocusSessionMock } = vi.hoisted(() => ({
  finishFocusSessionMock: vi.fn()
}));

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      finishFocusSession: finishFocusSessionMock
    }
  };
});

const START_MS = Date.parse("2026-12-15T01:00:00Z");

function activeFocusFixture(): TodayFocusItem {
  const startedAt = new Date(START_MS).toISOString();
  return {
    id: "focus_1",
    account_id: "acc_1",
    task_id: "task_1",
    preparation_step_id: null,
    plan_session_id: null,
    status: "active",
    started_at: startedAt,
    ended_at: null,
    notes: "",
    version: 3,
    created_at: startedAt,
    updated_at: startedAt,
    task_title: "Belajar SPK",
    tags: ["ujian"]
  };
}

describe("FocusSessionPanel wall-clock minutes", () => {
  beforeEach(() => {
    finishFocusSessionMock.mockReset();
    finishFocusSessionMock.mockResolvedValue({
      focus_session: activeFocusFixture(),
      outcome: {
        id: "outcome_1",
        account_id: "acc_1",
        task_id: "task_1",
        focus_session_id: "focus_1",
        result: "completed",
        actual_minutes: 25,
        notes: "",
        barriers: "",
        occurred_at: new Date(START_MS + 25 * 60_000).toISOString(),
        version: 1,
        created_at: new Date(START_MS + 25 * 60_000).toISOString(),
        updated_at: new Date(START_MS + 25 * 60_000).toISOString()
      }
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("finish submits fresh wall-clock minutes even when the display interval never ticked", async () => {
    let nowMs = START_MS + 5 * 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);

    render(
      <FocusSessionPanel
        activeFocus={activeFocusFixture()}
        startTarget={null}
        onChanged={async () => undefined}
        onRequestReplan={() => undefined}
      />
    );

    // Wall clock advances while the tab is throttled: no interval tick fires
    // before the user opens the finish form and saves.
    nowMs = START_MS + 25 * 60_000;
    fireEvent.click(screen.getByRole("button", { name: /Selesai & catat hasil/ }));

    const minutesInput = document.querySelector<HTMLInputElement>('input[type="number"]');
    expect(minutesInput?.placeholder).toBe("25");

    fireEvent.submit(minutesInput!.closest("form")!);
    await waitFor(() => expect(finishFocusSessionMock).toHaveBeenCalledTimes(1));
    expect(finishFocusSessionMock.mock.calls[0]?.[2]).toMatchObject({ actual_minutes: 25 });
  });

  it("refreshes the displayed elapsed time when the tab becomes visible again", () => {
    let nowMs = START_MS + 5 * 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true
    });

    render(
      <FocusSessionPanel
        activeFocus={activeFocusFixture()}
        startTarget={null}
        onChanged={async () => undefined}
        onRequestReplan={() => undefined}
      />
    );
    expect(screen.getByText(/Berjalan · 05:00/)).toBeTruthy();

    nowMs = START_MS + 35 * 60_000;
    fireEvent(document, new Event("visibilitychange"));

    expect(screen.getByText(/Berjalan · 35:00/)).toBeTruthy();
  });
});
