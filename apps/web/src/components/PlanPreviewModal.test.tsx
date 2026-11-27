import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@malamin/core";

const { harness } = vi.hoisted(() => ({
  harness: {
    active: false,
    hookIndex: 0,
    states: [] as unknown[],
    refs: [] as Array<{ current: unknown }>,
    memos: [] as Array<{ deps: unknown[] | undefined; value: unknown }>
  }
}));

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
    useRef<T>(initial: T) {
      if (!harness.active) return actual.useRef(initial);
      const idx = harness.hookIndex++;
      if (!(idx in harness.refs)) {
        harness.refs[idx] = { current: initial };
      }
      return harness.refs[idx] as { current: T };
    },
    useMemo<T>(factory: () => T, deps?: unknown[]) {
      if (!harness.active) return actual.useMemo(factory, deps ?? []);
      const idx = harness.hookIndex++;
      const prev = harness.memos[idx];
      const unchanged =
        prev &&
        deps &&
        prev.deps &&
        deps.length === prev.deps.length &&
        deps.every((d, i) => Object.is(d, prev.deps![i]));
      if (!unchanged) {
        harness.memos[idx] = { deps, value: factory() };
      }
      return harness.memos[idx]!.value as T;
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      if (!harness.active) return actual.useEffect(effect, deps);
      // Skip side effects during synchronous unit-render harness; state is seeded directly.
    }
  };
});

import { PlanPreviewModal } from "./PlanPreviewModal";

const sampleTask: Task = {
  id: "tsk_1",
  account_id: "usr_1",
  origin_draft_id: "drf_1",
  tags: ["kuliah"],
  title: "Presentasi Etika Profesi",
  deadline: "2026-11-28T10:00:00Z",
  estimate_minutes: 60,
  progress: 0,
  priority: "high",
  energy_requirement: "medium",
  commitment_id: null,
  notes: "",
  source: "manual",
  status: "draft",
  version: 1,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

describe("PlanPreviewModal audit polish", () => {
  beforeEach(() => {
    harness.active = false;
    harness.hookIndex = 0;
    harness.states = [];
    harness.refs = [];
    harness.memos = [];
  });

  it("renders flex-col sticky footer, visible step labels/mnt, textarea, 24h summary, and min-session hint", () => {
    // Seed useState slots in exact hook declaration order of PlanPreviewModal:
    // 0: stage, 1: steps, 2: loadingProposal, 3: windowStartLocal, 4: windowEndLocal, 5: currentEnergy
    harness.states[0] = "prepare";
    harness.states[1] = [
      {
        id: "step_1",
        task_id: sampleTask.id,
        title: "Susun kerangka slide presentasi etika profesi yang sangat panjang",
        estimated_minutes: 15,
        order: 1,
        energy_requirement: "medium"
      }
    ];
    harness.states[2] = false;
    harness.states[3] = "2026-11-27T09:00";
    harness.states[4] = "2026-11-27T13:00";
    harness.states[5] = "medium";

    harness.active = true;
    harness.hookIndex = 0;
    const html = renderToStaticMarkup(
      <PlanPreviewModal
        open
        task={sampleTask}
        timezone="Asia/Jakarta"
        currentContextVersion={1}
        onClose={() => undefined}
        onPlanApplied={() => undefined}
      />
    );
    harness.active = false;

    // C2: flex-col dialog + mobile full-screen + sticky footer
    expect(html).toContain("flex flex-col w-full h-full sm:h-auto");
    expect(html).toContain("flex-1 overflow-y-auto");
    expect(html).toContain("shrink-0 flex flex-wrap items-center justify-end gap-2 border-t");
    expect(html).toContain("Hitung Pratinjau Rencana");

    // M1: visible labels, mnt unit, textarea for step title
    expect(html).toContain("Judul langkah");
    expect(html).toContain("Durasi");
    expect(html).toContain("Energi");
    expect(html).toContain(">mnt<");
    expect(html).toContain("<textarea");

    // H5: inline hint when step duration < 25 min
    expect(html).toContain("Di bawah durasi sesi minimum planner (25 menit)");

    // L1: 24-hour local window summary
    expect(html).toContain('data-testid="plan-window-summary-24h"');
    expect(html).toContain("09.00–13.00");

    // Tags displayed cleanly
    expect(html).toContain("#kuliah");
  });
});
