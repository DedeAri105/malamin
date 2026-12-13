import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanRevision } from "@malamin/core";

const { harness, listPlanRevisionsMock } = vi.hoisted(() => ({
  harness: {
    states: [] as unknown[],
    stateIndex: 0,
    effects: [] as Array<{ deps: unknown[] | undefined; runs: number }>,
    effectIndex: 0
  },
  listPlanRevisionsMock: vi.fn()
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      const idx = harness.stateIndex++;
      if (!(idx in harness.states)) {
        harness.states[idx] =
          typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const current = harness.states[idx] as T;
        harness.states[idx] =
          typeof next === "function" ? (next as (prev: T) => T)(current) : next;
      };
      return [harness.states[idx] as T, setState] as const;
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      const idx = harness.effectIndex++;
      const prev = harness.effects[idx];
      const unchanged =
        prev &&
        deps &&
        prev.deps &&
        deps.length === prev.deps.length &&
        deps.every((dep, i) => Object.is(dep, prev.deps![i]));
      if (unchanged) return;
      effect();
      harness.effects[idx] = { deps, runs: (prev?.runs ?? 0) + 1 };
    }
  };
});

vi.mock("../src/api/client", async () => {
  const actual = await vi.importActual<typeof import("../src/api/client")>(
    "../src/api/client"
  );
  return {
    ...actual,
    api: { ...actual.api, listPlanRevisions: listPlanRevisionsMock }
  };
});

import { PlanRevisionHistory } from "../src/components/PlanRevisionHistory";

const revision = {
  id: "rev_1",
  revision_number: 1,
  sessions: [],
  status: "active",
  created_at: "2026-11-26T00:00:00Z"
} as unknown as PlanRevision;

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}

function renderHistory(refreshKey: string) {
  harness.stateIndex = 0;
  harness.effectIndex = 0;
  return renderToStaticMarkup(<PlanRevisionHistory timezone="Asia/Jakarta" refreshKey={refreshKey} />);
}

describe("PlanRevisionHistory", () => {
  beforeEach(() => {
    harness.states = [];
    harness.stateIndex = 0;
    harness.effects = [];
    harness.effectIndex = 0;
    listPlanRevisionsMock.mockReset();
  });

  it("clears a previous load error when a refresh succeeds", async () => {
    listPlanRevisionsMock.mockRejectedValueOnce(new Error("offline"));
    renderHistory("a");
    await flushPromises();
    expect(renderHistory("a")).toContain("Gagal memuat riwayat rencana.");

    listPlanRevisionsMock.mockResolvedValueOnce({
      items: [revision, { ...revision, id: "rev_2", revision_number: 2 }],
      next_cursor: null
    });
    renderHistory("b");
    await flushPromises();

    const html = renderHistory("b");
    expect(html).not.toContain("Gagal memuat riwayat rencana.");
    expect(html).toContain("Rev #1");
  });
});
