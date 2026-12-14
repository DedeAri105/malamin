import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, PlanDraft, SessionResponse, TodayResponse } from "@malamin/core";
import { hookHarness, renderWithHooks, resetHookHarness } from "./helpers/hooks";
import { ApiError } from "../src/api/client";

const { apiMocks, clearAuthTokenMock } = vi.hoisted(() => ({
  apiMocks: {
    logout: vi.fn(),
    getBootstrap: vi.fn(),
    getAuthStatus: vi.fn(),
    listTags: vi.fn(),
    listCommitments: vi.fn(),
    listTaskDrafts: vi.fn(),
    listTasks: vi.fn(),
    listPlanRevisions: vi.fn(),
    getToday: vi.fn(),
    getCalendar: vi.fn()
  },
  clearAuthTokenMock: vi.fn()
}));

// Dynamic import: vi.mock factories run before the file's static imports.
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  const { installReactHookMock } = await import("./helpers/hooks");
  return { ...actual, ...installReactHookMock(actual) };
});

vi.mock("../src/api/client", async () => {
  const actual = await vi.importActual<typeof import("../src/api/client")>("../src/api/client");
  return {
    ...actual,
    api: { ...actual.api, ...apiMocks },
    clearAuthToken: clearAuthTokenMock,
    onSessionExpired: vi.fn()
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

import { App } from "../src/App";
import { AppShell } from "../src/components/AppShell";
import { ErrorBanner } from "../src/components/ui";
import { AuthScreen } from "../src/screens/AuthScreen";
import { TodayScreen } from "../src/screens/TodayScreen";
import { PlanPreviewModal } from "../src/components/PlanPreviewModal";
import { ReplanModal } from "../src/components/ReplanModal";

const account: Account = {
  id: "usr_1",
  display_name: "Pengguna Lokal",
  timezone: "Asia/Jakarta",
  onboarding_completed: true,
  version: 1,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

const session: SessionResponse = {
  token: "session-token",
  expires_at: "2026-11-27T00:00:00Z",
  account
};

function renderApp() {
  return renderWithHooks(hookHarness, () => App());
}

function elements(node: ReactNode): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, any>>(node)) return [];
  return [node, ...elements(node.props.children)];
}

function findElement<T>(node: ReactNode, type: T): ReactElement<any> {
  const match = elements(node).find((element) => element.type === type);
  if (!match) throw new Error("Expected element not found");
  return match;
}

async function renderAuthenticatedApp() {
  // A rejected bootstrap settles the post-auth load without touching other mocks.
  apiMocks.getBootstrap.mockRejectedValue(
    new ApiError({
      status: 401,
      code: "AUTH_REQUIRED",
      message: "Tidak ada sesi lokal.",
      retryable: false,
      requestId: "req_test"
    })
  );
  apiMocks.getAuthStatus.mockResolvedValue({ account_exists: true });
  let view = renderApp();
  await flushAsyncUpdates();
  await flushAsyncUpdates();
  view = renderApp();
  findElement(view, AuthScreen).props.onAuthenticated(session);
  await flushAsyncUpdates();
  return renderApp();
}

async function flushAsyncUpdates() {
  await Promise.resolve();
  await Promise.resolve();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  resetHookHarness(hookHarness);
  vi.resetAllMocks();
  const pending = new Promise<never>(() => undefined);
  for (const mock of Object.values(apiMocks)) mock.mockReturnValue(pending);
});

describe("App logout", () => {
  it("keeps the authenticated screen on failure and resets only after a successful retry", async () => {
    apiMocks.logout
      .mockRejectedValueOnce(new TypeError("network unavailable"))
      .mockResolvedValueOnce(undefined);
    let view = await renderAuthenticatedApp();

    findElement(view, AppShell).props.onLogout();
    await flushAsyncUpdates();
    view = renderApp();

    expect(findElement(view, AppShell)).toBeTruthy();
    const error = elements(view).find(
      (element) => element.type === ErrorBanner && element.props.error
    );
    expect(error?.props.error).toContain("Sesi server masih aktif");
    expect(clearAuthTokenMock).not.toHaveBeenCalled();

    error!.props.onRetry();
    await flushAsyncUpdates();
    view = renderApp();

    expect(findElement(view, AuthScreen)).toBeTruthy();
    expect(clearAuthTokenMock).toHaveBeenCalledTimes(1);
    expect(apiMocks.logout).toHaveBeenCalledTimes(2);
  });
});

describe("App replan state", () => {
  it("clears replan state on logout so it cannot reopen after re-authentication", async () => {
    apiMocks.logout.mockResolvedValue(undefined);
    let view = await renderAuthenticatedApp();

    findElement(view, TodayScreen).props.onOpenReplan();
    view = renderApp();
    expect(findElement(view, ReplanModal).props.open).toBe(true);

    findElement(view, ReplanModal).props.onDraft({} as PlanDraft);
    view = renderApp();
    expect(findElement(view, PlanPreviewModal).props.open).toBe(true);

    findElement(view, AppShell).props.onLogout();
    await flushAsyncUpdates();
    view = renderApp();
    expect(findElement(view, AuthScreen)).toBeTruthy();

    findElement(view, AuthScreen).props.onAuthenticated(session);
    await flushAsyncUpdates();
    view = renderApp();
    expect(findElement(view, ReplanModal).props.open).toBe(false);
    expect(findElement(view, PlanPreviewModal).props.open).toBe(false);
  });
});

describe("App loader sequencing", () => {
  it("ignores stale Today responses, errors, and finally blocks while a newer load is pending", async () => {
    const first = deferred<TodayResponse>();
    const second = deferred<TodayResponse>();
    const third = deferred<TodayResponse>();
    apiMocks.getToday
      .mockReset()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    let view = await renderAuthenticatedApp();

    findElement(view, TodayScreen).props.onRetry();
    findElement(view, TodayScreen).props.onRetry();
    findElement(view, TodayScreen).props.onRetry();

    first.resolve({ context_version: 1 } as TodayResponse);
    await flushAsyncUpdates();
    view = renderApp();
    expect(findElement(view, TodayScreen).props.today).toBeNull();
    expect(findElement(view, TodayScreen).props.loading).toBe(true);

    second.reject(new Error("stale failure"));
    await flushAsyncUpdates();
    view = renderApp();
    expect(findElement(view, TodayScreen).props.error).toBeNull();
    expect(findElement(view, TodayScreen).props.loading).toBe(true);

    const fresh = { context_version: 3 } as TodayResponse;
    third.resolve(fresh);
    await flushAsyncUpdates();
    view = renderApp();
    expect(findElement(view, TodayScreen).props.today).toBe(fresh);
    expect(findElement(view, TodayScreen).props.error).toBeNull();
    expect(findElement(view, TodayScreen).props.loading).toBe(false);
  });
});
