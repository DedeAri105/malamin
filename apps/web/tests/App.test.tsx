import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, PlanDraft, SessionResponse, TodayResponse } from "@malamin/core";

const { harness, apiMocks, clearAuthTokenMock } = vi.hoisted(() => ({
  harness: {
    hookIndex: 0,
    states: [] as unknown[],
    refs: [] as Array<{ current: unknown }>,
    memos: [] as Array<{ deps: unknown[] | undefined; value: unknown }>,
    callbacks: [] as Array<{ deps: unknown[] | undefined; value: unknown }>
  },
  apiMocks: {
    logout: vi.fn(),
    getBootstrap: vi.fn(),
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

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  const unchanged = (deps: unknown[] | undefined, previous: unknown[] | undefined) =>
    Boolean(
      previous &&
        deps &&
        previous.length === deps.length &&
        previous.every((dependency, index) => Object.is(dependency, deps[index]))
    );
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      const index = harness.hookIndex++;
      if (!(index in harness.states)) {
        harness.states[index] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((previous: T) => T)) => {
        const previous = harness.states[index] as T;
        harness.states[index] = typeof next === "function" ? (next as (value: T) => T)(previous) : next;
      };
      return [harness.states[index] as T, setState] as const;
    },
    useRef<T>(initial: T) {
      const index = harness.hookIndex++;
      if (!(index in harness.refs)) harness.refs[index] = { current: initial };
      return harness.refs[index] as { current: T };
    },
    useMemo<T>(factory: () => T, deps?: unknown[]) {
      const index = harness.hookIndex++;
      const previous = harness.memos[index];
      if (!previous || !unchanged(deps, previous.deps)) {
        harness.memos[index] = { deps, value: factory() };
      }
      return harness.memos[index]!.value as T;
    },
    useCallback<T extends (...args: never[]) => unknown>(callback: T, deps?: unknown[]) {
      const index = harness.hookIndex++;
      const previous = harness.callbacks[index];
      if (!previous || !unchanged(deps, previous.deps)) {
        harness.callbacks[index] = { deps, value: callback };
      }
      return harness.callbacks[index]!.value as T;
    },
    useEffect() {
      harness.hookIndex++;
    }
  };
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
  harness.hookIndex = 0;
  return App();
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

function renderAuthenticatedApp() {
  let view = renderApp();
  harness.states[3] = false;
  view = renderApp();
  findElement(view, AuthScreen).props.onAuthenticated(session);
  harness.states[4] = false;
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
  harness.hookIndex = 0;
  harness.states = [];
  harness.refs = [];
  harness.memos = [];
  harness.callbacks = [];
  vi.resetAllMocks();
  const pending = new Promise<never>(() => undefined);
  for (const mock of Object.values(apiMocks)) mock.mockReturnValue(pending);
});

describe("App logout", () => {
  it("keeps the authenticated screen on failure and resets only after a successful retry", async () => {
    apiMocks.logout
      .mockRejectedValueOnce(new TypeError("network unavailable"))
      .mockResolvedValueOnce(undefined);
    let view = renderAuthenticatedApp();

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
    let view = renderAuthenticatedApp();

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
    harness.states[3] = false;
    harness.states[4] = false;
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
    let view = renderAuthenticatedApp();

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
