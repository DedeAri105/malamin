import type * as ClientModule from "../src/api/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Availability } from "@malamin/core";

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
    updateAvailabilityProfile: vi.fn()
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

import { RoutineCommitmentsScreen } from "../src/screens/RoutineCommitmentsScreen";
import { updateAvailabilityProfile } from "../src/api/client";

const availability: Availability = {
  id: "avl_1",
  account_id: "usr_1",
  timezone: "Asia/Jakarta",
  sleep_start: "22:30",
  sleep_end: "06:00",
  quiet_hours_start: "22:00",
  quiet_hours_end: "06:00",
  weekly_windows: [],
  focus_start: "08:00",
  focus_end: "17:00",
  preferred_session_minutes: 45,
  preferred_break_minutes: 10,
  version: 2,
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

function focusForm(tree: unknown): TestElement {
  const form = findElement(
    tree,
    (element) =>
      element.type === "form" &&
      element.props?.["aria-label"] === "Profil fokus dan ritme kerja"
  );
  expect(form).not.toBeNull();
  return form!;
}

async function submit(form: TestElement) {
  const onSubmit = form.props?.onSubmit as (event: {
    preventDefault: () => void;
  }) => Promise<void>;
  await onSubmit({ preventDefault: vi.fn() });
}

function renderTree(props: Partial<Parameters<typeof RoutineCommitmentsScreen>[0]> = {}) {
  harness.active = true;
  harness.hookIndex = 0;
  const tree = RoutineCommitmentsScreen({
    accountTimezone: "Asia/Jakarta",
    availability: null,
    onAvailabilitySaved: vi.fn(),
    onCommitmentsChanged: async () => {},
    ...props
  });
  harness.active = false;
  return tree;
}

function seedFocusValues(values: {
  focusStart?: string;
  focusEnd?: string;
  session?: string;
  breakMinutes?: string;
}) {
  harness.states[7] = values.focusStart ?? "";
  harness.states[8] = values.focusEnd ?? "";
  harness.states[9] = values.session ?? "";
  harness.states[10] = values.breakMinutes ?? "";
}

describe("RoutineCommitmentsScreen focus profile", () => {
  beforeEach(() => {
    harness.active = false;
    harness.hookIndex = 0;
    harness.states = [];
    vi.clearAllMocks();
  });

  it("renders the saved focus profile and no longer renders the dead commitments block", () => {
    harness.active = true;
    harness.hookIndex = 0;
    const html = renderToStaticMarkup(
      <RoutineCommitmentsScreen
        accountTimezone="Asia/Jakarta"
        availability={availability}
        onAvailabilitySaved={vi.fn()}
        onCommitmentsChanged={async () => {}}
      />
    );
    harness.active = false;

    expect(html).toContain("Profil Fokus &amp; Ritme Kerja");
    expect(html).toContain('value="08:00"');
    expect(html).toContain('value="45"');
    expect(html).not.toContain("Tambah Komitmen Tetap");
    expect(html).not.toContain("Daftar Komitmen");
  });

  it("saves the focus profile through the contract wrapper and syncs the saved availability", async () => {
    const onAvailabilitySaved = vi.fn();
    vi.mocked(updateAvailabilityProfile).mockResolvedValue(availability);
    seedFocusValues({
      focusStart: "19:00",
      focusEnd: "22:00",
      session: "50",
      breakMinutes: "10"
    });
    const tree = renderTree({ onAvailabilitySaved });

    await submit(focusForm(tree));

    expect(updateAvailabilityProfile).toHaveBeenCalledWith({
      focus_start: "19:00",
      focus_end: "22:00",
      preferred_session_minutes: 50,
      preferred_break_minutes: 10
    });
    expect(onAvailabilitySaved).toHaveBeenCalledWith(availability);
    expect(harness.states[13]).toEqual("Profil fokus dan ritme kerja berhasil disimpan.");
  });

  it("rejects an out-of-range session duration without calling the API", async () => {
    seedFocusValues({ session: "500", breakMinutes: "10" });
    const tree = renderTree();

    await submit(focusForm(tree));

    expect(updateAvailabilityProfile).not.toHaveBeenCalled();
    expect(String(harness.states[12])).toContain("5-240 menit");
  });
});
