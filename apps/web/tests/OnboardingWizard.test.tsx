// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, Availability } from "@malamin/core";

const { saveAvailabilityMock, completeOnboardingMock } = vi.hoisted(() => ({
  saveAvailabilityMock: vi.fn(),
  completeOnboardingMock: vi.fn()
}));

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

import { OnboardingWizard, type OnboardingWizardProps } from "../src/screens/OnboardingWizard";

afterEach(cleanup);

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
  account_id: "usr_1",
  timezone: "Asia/Jakarta",
  sleep_start: "22:30",
  sleep_end: "06:00",
  quiet_hours_start: "22:00",
  quiet_hours_end: "06:00",
  weekly_windows: [],
  version: 2,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

function renderWizard(overrides: Partial<OnboardingWizardProps> = {}) {
  return render(
    <OnboardingWizard
      account={account}
      availability={availability}
      progress={{ step: 0, routineSkipped: false, mobileSkipped: false }}
      onProgressChange={vi.fn()}
      onAvailabilitySaved={vi.fn()}
      onCompleted={vi.fn()}
      onLogout={vi.fn()}
      logoutError={null}
      loggingOut={false}
      onRetryLogout={vi.fn()}
      onDismissLogoutError={vi.fn()}
      {...overrides}
    />
  );
}

beforeEach(() => {
  saveAvailabilityMock.mockReset();
  completeOnboardingMock.mockReset();
});

describe("Onboarding timezone persistence", () => {
  it("persists the chosen timezone with saved routine values when routine is skipped", async () => {
    const saved = { ...availability, timezone: "Asia/Makassar", version: 5 };
    const onProgressChange = vi.fn();
    const onAvailabilitySaved = vi.fn();
    saveAvailabilityMock.mockResolvedValue(saved);

    renderWizard({
      progress: { step: 2, routineSkipped: false, mobileSkipped: false },
      onProgressChange,
      onAvailabilitySaved
    });

    fireEvent.change(document.getElementById("onb-tz")!, { target: { value: "Asia/Makassar" } });
    fireEvent.change(document.getElementById("onb-sleep-start")!, {
      target: { value: "20:00" }
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Lewati" }));
    });

    expect(saveAvailabilityMock).toHaveBeenCalledWith(
      expect.objectContaining({
        timezone: "Asia/Makassar",
        sleep_start: availability.sleep_start,
        sleep_end: availability.sleep_end,
        quiet_hours_start: availability.quiet_hours_start,
        quiet_hours_end: availability.quiet_hours_end,
        weekly_windows: availability.weekly_windows
      }),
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

    renderWizard({
      availability: null,
      onCompleted,
      onAvailabilitySaved: vi.fn()
    });

    fireEvent.change(document.getElementById("onb-welcome-tz")!, {
      target: { value: "Asia/Makassar" }
    });

    fireEvent.click(screen.getByRole("button", { name: "Lewati semua & masuk" }));

    expect(saveAvailabilityMock).toHaveBeenCalledWith(
      expect.objectContaining({ timezone: "Asia/Makassar" }),
      undefined
    );
    expect(completeOnboardingMock).not.toHaveBeenCalled();

    await act(async () => {});
    expect(completeOnboardingMock).toHaveBeenCalledWith(account.version);
    expect(onCompleted).toHaveBeenCalledWith(completedAccount);
  });
});
