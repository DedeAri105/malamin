import type * as ClientModule from "../src/api/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Account } from "@malamin/core";

const { harness } = vi.hoisted(() => ({
  harness: {
    active: false,
    hookIndex: 0,
    states: [] as unknown[]
  }
}));

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return {
    ...actual,
    updateAiSelectionSettings: vi.fn().mockResolvedValue({}),
    updateAvailabilityProfile: vi.fn().mockResolvedValue({}),
    createPairingToken: vi.fn()
  };
});

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      if (!harness.active) return actual.useState(initial);
      const idx = harness.hookIndex++;
      if (!(idx in harness.states)) {
        harness.states[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const current = harness.states[idx] as T;
        harness.states[idx] =
          typeof next === "function" ? (next as (prev: T) => T)(current) : next;
      };
      return [harness.states[idx] as T, setState] as const;
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      if (!harness.active) return actual.useEffect(effect, deps);
    }
  };
});

import { SettingsScreen, type SettingsScreenProps, type SettingsTab } from "../src/screens/SettingsScreen";

const account: Account = {
  id: "usr_1",
  display_name: "Ayu",
  timezone: "Asia/Jakarta",
  onboarding_completed: true,
  version: 1,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z"
};

interface TestElement {
  type?: unknown;
  props?: Record<string, unknown>;
}

function findElement(
  node: unknown,
  predicate: (element: TestElement) => boolean
): TestElement | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
    return null;
  }
  const element = node as TestElement;
  if (predicate(element)) return element;
  const children = element.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
  } else if (children) {
    return findElement(children, predicate);
  }
  return null;
}

function props(overrides: Partial<SettingsScreenProps> = {}): SettingsScreenProps {
  return {
    account,
    availability: null,
    commitments: [],
    activeRevision: null,
    onAvailabilitySaved: vi.fn(),
    onCommitmentsChanged: async () => {},
    onRestartOnboarding: vi.fn(),
    restartingOnboarding: false,
    onLogout: vi.fn(),
    loggingOut: false,
    ...overrides
  };
}

function renderStatic(tab: SettingsTab): string {
  harness.active = true;
  harness.hookIndex = 0;
  const html = renderToStaticMarkup(<SettingsScreen {...props({ activeTab: tab })} />);
  harness.active = false;
  return html;
}

describe("SettingsScreen", () => {
  beforeEach(() => {
    harness.active = false;
    harness.hookIndex = 0;
    harness.states = [];
  });

  it("renders the mobile pairing section on the account tab", () => {
    const html = renderStatic("account");

    expect(html).toContain('id="settings-panel-account"');
    expect(html).toContain("Hubungkan Perangkat HP (QR Pairing)");
    expect(html).toContain("Buat Kode QR Pairing");
  });

  it("renders the focus profile on the routine tab without the dead commitments block", () => {
    const html = renderStatic("routine");

    expect(html).toContain("Rutinitas &amp; Ketersediaan Mingguan");
    expect(html).toContain("Profil Fokus &amp; Ritme Kerja");
    expect(html).not.toContain("Tambah Komitmen Tetap");
    expect(html).not.toContain("Daftar Komitmen");
  });

  it("reports tab changes to the coordinator while keeping the internal tab", () => {
    const onTabChange = vi.fn();
    harness.active = true;
    harness.hookIndex = 0;
    const tree = SettingsScreen(props({ activeTab: "routine", onTabChange }));
    harness.active = false;

    const aiTab = findElement(
      tree,
      (element) => element.type === "button" && element.props?.id === "settings-tab-ai"
    );
    expect(aiTab).not.toBeNull();
    (aiTab!.props?.onClick as () => void)();

    expect(onTabChange).toHaveBeenCalledWith("ai");
    expect(harness.states[0]).toBe("ai");
  });
});
