import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, Availability } from "@malamin/core";

const { harness, saveAvailabilityMock, completeOnboardingMock } = vi.hoisted(() => ({
  harness: {
    hookIndex: 0,
    states: [] as unknown[]
  },
  saveAvailabilityMock: vi.fn(),
  completeOnboardingMock: vi.fn()
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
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
    }
  };
});

vi.mock("../src/api/client", async () => {
  const actual = await vi.importActual<typeof import("../src/api/client")>("../src/api/client");
  return {
    ...actual,
    api: {
      ...actual.api,
      saveAvailability: saveAvailabilityMock,
      completeOnboarding: completeOnboardingMock
    }
  };
});

import { Button } from "../src/components/ui";
import { OnboardingWizard, type OnboardingWizardProps } from "../src/screens/OnboardingWizard";

const account: Account = {
  id: "usr_1",
  display_name: "Pengguna Lokal",
  timezone: "Asia/Jakarta",
  onboarding_completed: false,
  version: 3,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

const availability: Availability = {
  id: "avl_1",
  account_id: account.id,
  timezone: "Asia/Jakarta",
  sleep_start: "22:45",
  sleep_end: "06:15",
  quiet_hours_start: "22:30",
  quiet_hours_end: "06:30",
  weekly_windows: [{ day: 2, start: "18:00", end: "20:00" }],
  version: 4,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

function renderWizard(overrides: Partial<OnboardingWizardProps> = {}) {
  harness.hookIndex = 0;
  return OnboardingWizard({
    account,
    availability,
    progress: { step: 0, routineSkipped: false, mobileSkipped: false },
    onProgressChange: vi.fn(),
    onAvailabilitySaved: vi.fn(),
    onCompleted: vi.fn(),
    onLogout: vi.fn(),
    logoutError: null,
    loggingOut: false,
    onRetryLogout: vi.fn(),
    onDismissLogoutError: vi.fn(),
    ...overrides
  });
}

function elements(node: ReactNode): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, any>>(node)) return [];
  return [node, ...elements(node.props.children)];
}

function text(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  if (isValidElement<Record<string, ReactNode>>(node)) return text(node.props.children);
  return "";
}

function button(node: ReactNode, label: string): ReactElement<any> {
  const match = elements(node).find(
    (element) => element.type === Button && text(element.props.children).trim() === label
  );
  if (!match) throw new Error(`Button not found: ${label}`);
  return match;
}

beforeEach(() => {
  harness.hookIndex = 0;
  harness.states = [];
  saveAvailabilityMock.mockReset();
  completeOnboardingMock.mockReset();
});

describe("Onboarding timezone persistence", () => {
  it("persists the chosen timezone with saved routine values when routine is skipped", async () => {
    const saved = { ...availability, timezone: "Asia/Makassar", version: 5 };
    const onProgressChange = vi.fn();
    const onAvailabilitySaved = vi.fn();
    saveAvailabilityMock.mockResolvedValue(saved);

    let view = renderWizard({
      progress: { step: 2, routineSkipped: false, mobileSkipped: false },
      onProgressChange,
      onAvailabilitySaved
    });
    elements(view).find((element) => element.props.id === "onb-tz")!.props.onChange({
      target: { value: "Asia/Makassar" }
    });
    elements(view).find((element) => element.props.id === "onb-sleep-start")!.props.onChange({
      target: { value: "20:00" }
    });

    view = renderWizard({
      progress: { step: 2, routineSkipped: false, mobileSkipped: false },
      onProgressChange,
      onAvailabilitySaved
    });
    await button(view, "Lewati").props.onClick();

    expect(saveAvailabilityMock).toHaveBeenCalledWith(
      {
        timezone: "Asia/Makassar",
        sleep_start: availability.sleep_start,
        sleep_end: availability.sleep_end,
        quiet_hours_start: availability.quiet_hours_start,
        quiet_hours_end: availability.quiet_hours_end,
        weekly_windows: availability.weekly_windows
      },
      availability.version
    );
    expect(onAvailabilitySaved).toHaveBeenCalledWith(saved);
    expect(onProgressChange).toHaveBeenCalledWith({
      step: 3,
      routineSkipped: true,
      mobileSkipped: false
    });
    expect(completeOnboardingMock).not.toHaveBeenCalled();
  });

  it("waits for timezone persistence before completing onboarding", async () => {
    const saved = { ...availability, timezone: "Asia/Makassar", version: 1 };
    saveAvailabilityMock.mockImplementation(async () => {
      await Promise.resolve();
      return saved;
    });
    const completedAccount = { ...account, onboarding_completed: true, version: 4 };
    completeOnboardingMock.mockResolvedValue(completedAccount);
    const onCompleted = vi.fn();
    const props = {
      availability: null,
      onCompleted,
      onAvailabilitySaved: vi.fn()
    };

    let view = renderWizard(props);
    elements(view).find((element) => element.props.id === "onb-welcome-tz")!.props.onChange({
      target: { value: "Asia/Makassar" }
    });
    view = renderWizard(props);

    const finishing = button(view, "Lewati semua & masuk").props.onClick();
    expect(saveAvailabilityMock).toHaveBeenCalledWith(
      expect.objectContaining({ timezone: "Asia/Makassar" }),
      undefined
    );
    expect(completeOnboardingMock).not.toHaveBeenCalled();

    await finishing;

    expect(completeOnboardingMock).toHaveBeenCalledWith(account.version);
    expect(onCompleted).toHaveBeenCalledWith(completedAccount);
  });
});
