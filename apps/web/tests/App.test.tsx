// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Account,
  Bootstrap,
  CalendarResponse,
  PlanDraft,
  SessionResponse,
  TodayResponse
} from "@malamin/core";

const { clearAuthTokenMock } = vi.hoisted(() => ({ clearAuthTokenMock: vi.fn() }));

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return {
    ...actual,
    clearAuthToken: clearAuthTokenMock,
    onSessionExpired: vi.fn(() => () => {})
  };
});

vi.mock("../src/hooks/useCaptureController", () => ({
  useCaptureController: () => ({ submitting: false, activity: null, reset: vi.fn() })
}));

vi.mock("../src/hooks/useAssistantController", () => ({
  useAssistantController: () => ({
    proposals: [],
    sending: false,
    decidingProposalId: null,
    revisingProposalId: null,
    error: null,
    loadSessions: vi.fn(),
    sendMessage: vi.fn(),
    reset: vi.fn()
  })
}));

// Leaf screens are stubbed at their boundary: these specs exercise App-level
// session/loader state, and the stubs surface the props App passes as text.
// vi.mock factories are hoisted above static imports, so react is loaded
// inside each factory rather than referenced from module scope.
vi.mock("../src/screens/TodayScreen", async () => {
  const React = await import("react");
  return {
    TodayScreen: (props: Record<string, unknown>) => {
      const errorText =
        props.error instanceof Error
          ? props.error.message
          : props.error
            ? String(props.error)
            : "";
      const versionText =
        typeof props.today === "object" &&
        props.today !== null &&
        "context_version" in props.today
          ? String(props.today.context_version)
          : "null";
      return React.createElement(
        "div",
        null,
        React.createElement("span", { "data-testid": "today-loading" }, String(props.loading)),
        React.createElement("span", { "data-testid": "today-error" }, errorText),
        React.createElement("span", { "data-testid": "today-version" }, versionText),
        React.createElement(
          "button",
          { type: "button", onClick: props.onRetry as () => void },
          "Muat Ulang Hari"
        ),
        React.createElement(
          "button",
          { type: "button", onClick: props.onOpenReplan as () => void },
          "Buka Replan"
        )
      );
    }
  };
});

vi.mock("../src/components/ReplanModal", async () => {
  const React = await import("react");
  return {
    ReplanModal: (props: { open: boolean; onDraft: (draft: PlanDraft) => void }) =>
      props.open
        ? React.createElement(
            "div",
            null,
            React.createElement("span", null, "Replan Terbuka"),
            React.createElement(
              "button",
              {
                type: "button",
                onClick: () => props.onDraft({} as PlanDraft)
              },
              "Buat Draft Replan"
            )
          )
        : React.createElement("span", null, "Replan Tertutup")
  };
});

vi.mock("../src/components/PlanPreviewModal", async () => {
  const React = await import("react");
  return {
    PlanPreviewModal: (props: { open: boolean }) =>
      React.createElement("span", null, props.open ? "Pratinjau Terbuka" : "Pratinjau Tertutup")
  };
});

vi.mock("../src/components/DraftComposerModal", () => ({
  DraftComposerModal: () => null
}));

vi.mock("../src/components/AgentCaptureModal", () => ({
  AgentCaptureModal: () => null
}));

import { App } from "../src/App";
import { api } from "../src/api/client";

const account: Account = {
  id: "usr_1",
  display_name: "Pengguna Lokal",
  timezone: "Asia/Jakarta",
  onboarding_completed: true,
  version: 1,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

const bootstrap: Bootstrap = {
  account,
  availability: null,
  commitments: [],
  active_session: null
};

const session: SessionResponse = {
  token: "session-token",
  expires_at: "2026-11-27T00:00:00Z",
  account
};

const emptyPage = { items: [], next_cursor: null, has_more: false };

function todayStub(contextVersion: number): TodayResponse {
  return { context_version: contextVersion } as unknown as TodayResponse;
}

function calendarStub(): CalendarResponse {
  return {
    view: "week",
    start_at: "2026-11-24T00:00:00Z",
    end_at: "2026-12-01T00:00:00Z",
    timezone: "Asia/Jakarta",
    active_revision_id: null,
    commitments: [],
    sessions: [],
    deadlines: [],
    unscheduled: []
  } as unknown as CalendarResponse;
}

function mockApiDefaults() {
  vi.spyOn(api, "getAuthStatus").mockResolvedValue({ account_exists: true });
  vi.spyOn(api, "getBootstrap").mockResolvedValue(bootstrap);
  vi.spyOn(api, "listTags").mockResolvedValue(emptyPage);
  vi.spyOn(api, "listCommitments").mockResolvedValue(emptyPage);
  vi.spyOn(api, "listTaskDrafts").mockResolvedValue(emptyPage);
  vi.spyOn(api, "listTasks").mockResolvedValue(emptyPage);
  vi.spyOn(api, "listPlanRevisions").mockResolvedValue(emptyPage);
  vi.spyOn(api, "getCalendar").mockResolvedValue(calendarStub());
  vi.spyOn(api, "getToday").mockResolvedValue(todayStub(1));
  vi.spyOn(api, "login").mockResolvedValue(session);
}

async function renderAuthenticatedApp() {
  mockApiDefaults();
  render(<App />);
  await screen.findByRole("button", { name: /Keluar Sesi/i });
}

beforeEach(() => {
  clearAuthTokenMock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("App logout", () => {
  it("keeps the authenticated screen on failure and resets only after a successful retry", async () => {
    const logoutSpy = vi
      .spyOn(api, "logout")
      .mockRejectedValueOnce(new TypeError("network unavailable"))
      .mockResolvedValueOnce(undefined);
    await renderAuthenticatedApp();

    fireEvent.click(screen.getByRole("button", { name: /Keluar Sesi/i }));
    expect(
      await screen.findByRole("button", { name: /Coba Keluar Lagi/i })
    ).toBeTruthy();
    expect(screen.getByText(/Sesi server masih aktif/)).toBeTruthy();
    expect(clearAuthTokenMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Coba Keluar Lagi/i }));
    expect(await screen.findByText("Masuk ke Akun Lokal")).toBeTruthy();
    expect(clearAuthTokenMock).toHaveBeenCalledTimes(1);
    expect(logoutSpy).toHaveBeenCalledTimes(2);
  });
});

describe("App replan state", () => {
  it("clears replan state on logout so it cannot reopen after re-authentication", async () => {
    vi.spyOn(api, "logout").mockResolvedValue(undefined);
    await renderAuthenticatedApp();

    fireEvent.click(screen.getByRole("button", { name: "Buka Replan" }));
    expect(screen.getByText("Replan Terbuka")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Buat Draft Replan" }));
    expect(screen.getByText("Pratinjau Terbuka")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Keluar Sesi/i }));
    expect(await screen.findByText("Masuk ke Akun Lokal")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Nama tampilan"), {
      target: { value: "Pengguna Lokal" }
    });
    fireEvent.change(screen.getByLabelText(/PIN lokal/i), {
      target: { value: "123456" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Masuk" }));

    await screen.findByRole("button", { name: /Keluar Sesi/i });
    expect(screen.getByText("Replan Tertutup")).toBeTruthy();
    expect(screen.getByText("Pratinjau Tertutup")).toBeTruthy();
  });
});

describe("App loader sequencing", () => {
  it("ignores stale Today responses, errors, and finally blocks while a newer load is pending", async () => {
    await renderAuthenticatedApp();
    expect(screen.getByTestId("today-version").textContent).toBe("1");

    const first = Promise.withResolvers<TodayResponse>();
    const second = Promise.withResolvers<TodayResponse>();
    const third = Promise.withResolvers<TodayResponse>();
    vi.spyOn(api, "getToday")
      .mockReset()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);

    fireEvent.click(screen.getByRole("button", { name: "Muat Ulang Hari" }));
    fireEvent.click(screen.getByRole("button", { name: "Muat Ulang Hari" }));
    fireEvent.click(screen.getByRole("button", { name: "Muat Ulang Hari" }));

    await act(async () => {
      first.resolve(todayStub(1));
    });
    await waitFor(() => {
      expect(screen.getByTestId("today-version").textContent).toBe("1");
      expect(screen.getByTestId("today-loading").textContent).toBe("true");
    });

    await act(async () => {
      second.reject(new Error("stale failure"));
    });
    await waitFor(() => {
      expect(screen.getByTestId("today-error").textContent).toBe("");
      expect(screen.getByTestId("today-loading").textContent).toBe("true");
    });

    await act(async () => {
      third.resolve(todayStub(3));
    });
    await waitFor(() => {
      expect(screen.getByTestId("today-version").textContent).toBe("3");
      expect(screen.getByTestId("today-error").textContent).toBe("");
      expect(screen.getByTestId("today-loading").textContent).toBe("false");
    });
  });
});

describe("App syncing indicator", () => {
  it("clears Menyinkronkan even when an individual Today load interleaves with a full refresh", async () => {
    await renderAuthenticatedApp();

    const refreshToday = Promise.withResolvers<TodayResponse>();
    vi.spyOn(api, "getToday")
      .mockReset()
      .mockReturnValueOnce(refreshToday.promise)
      .mockReturnValueOnce(new Promise<TodayResponse>(() => {}));

    fireEvent.click(
      screen.getByRole("button", { name: /Muat ulang data dari server lokal/i })
    );
    expect(await screen.findByText("Menyinkronkan...")).toBeTruthy();

    // Interleaved loadToday increments todayRequestRef; the refresh finally
    // must still clear syncing (regression: over-strict isCurrent guard).
    fireEvent.click(screen.getByRole("button", { name: "Muat Ulang Hari" }));

    await act(async () => {
      refreshToday.resolve(todayStub(2));
    });

    expect(await screen.findByText("Tersinkron")).toBeTruthy();
    const refreshButton = screen.getByRole("button", {
      name: /Muat ulang data dari server lokal/i
    }) as HTMLButtonElement;
    expect(refreshButton.disabled).toBe(false);
  });
});
