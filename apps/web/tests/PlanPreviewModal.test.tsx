import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanDraft, Task } from "@malamin/core";

const { harness, createPlanDraftMock, decidePlanDraftMock } = vi.hoisted(() => ({
  harness: {
    active: false,
    hookIndex: 0,
    states: [] as unknown[],
    refs: [] as Array<{ current: unknown }>,
    memos: [] as Array<{ deps: unknown[] | undefined; value: unknown }>
  },
  createPlanDraftMock: vi.fn(),
  decidePlanDraftMock: vi.fn()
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

vi.mock("../src/api/client", async () => {
  const actual = await vi.importActual<typeof import("../src/api/client")>("../src/api/client");
  return {
    ...actual,
    api: {
      ...actual.api,
      createPlanDraft: createPlanDraftMock,
      decidePlanDraft: decidePlanDraftMock
    }
  };
});

import { PlanPreviewModal } from "../src/components/PlanPreviewModal";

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

function makePlanDraft(overrides: Partial<PlanDraft> = {}): PlanDraft {
  return {
    id: "pld_1",
    account_id: "usr_1",
    status: "awaiting_approval",
    planning_source: "deterministic",
    version: 1,
    plan_hash: "sha256:0000000000000000000000000000000000000000000000000000000000000001",
    expected_context_version: 1,
    window: {
      start_at: "2026-11-27T02:00:00Z",
      end_at: "2026-11-28T10:00:00Z",
      timezone: "Asia/Jakarta"
    },
    current_energy: "medium",
    task_ids: [sampleTask.id],
    distribution: "auto",
    session_overrides: [],
    preparation_steps: [],
    sessions: [
      {
        id: "ses_1",
        task_id: sampleTask.id,
        preparation_step_id: "step_1",
        title: "Presentasi Etika Profesi: Susun kerangka",
        start_at: "2026-11-27T02:00:00Z",
        end_at: "2026-11-27T02:45:00Z",
        duration_minutes: 45,
        chunk_index: 1,
        chunk_count: 1,
        energy_requirement: "medium",
        reason: "Dijadwalkan di slot kosong pagi sebelum deadline."
      },
      {
        id: "ses_2",
        task_id: sampleTask.id,
        preparation_step_id: "step_2",
        title: "Presentasi Etika Profesi: Latihan",
        start_at: "2026-11-28T02:00:00Z",
        end_at: "2026-11-28T02:45:00Z",
        duration_minutes: 45,
        chunk_index: 1,
        chunk_count: 1,
        energy_requirement: "medium",
        reason: "Dicicil ke hari berikutnya agar beban harian seimbang."
      }
    ],
    reasons: ["Langkah dicicil ke 2 hari agar ritme harian tetap seimbang."],
    assumptions: [],
    conflicts: [],
    alternatives: [],
    diff: {
      before: [],
      after: []
    },
    expires_at: "2099-11-27T03:00:00Z",
    created_at: "2026-11-27T01:00:00Z",
    updated_at: "2026-11-27T01:00:00Z",
    ...overrides
  };
}

function collectText(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join("");
  if (node && typeof node === "object") {
    const el = node as { props?: { children?: unknown } };
    return collectText(el.props?.children);
  }
  return "";
}

function findElementWithClick(
  node: unknown,
  label: string
): { props: { onClick?: () => unknown; disabled?: boolean } } | null {
  if (!node || typeof node !== "object") return null;
  const el = node as {
    type?: unknown;
    props?: { children?: unknown; onClick?: () => unknown; disabled?: boolean };
  };
  const children = el.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findElementWithClick(child, label);
      if (found) return found;
    }
  } else if (children) {
    const found = findElementWithClick(children, label);
    if (found) return found;
  }
  if (
    (el.type === "button" || typeof el.type === "function") &&
    el.props?.onClick &&
    collectText(el.props.children).includes(label)
  ) {
    return el as { props: { onClick?: () => unknown; disabled?: boolean } };
  }
  return null;
}

function collectLabelKeys(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(collectLabelKeys);
  if (!node || typeof node !== "object") return [];
  const element = node as {
    type?: unknown;
    key?: string | null;
    props?: { children?: unknown };
  };
  const own = element.type === "label" && element.key ? [element.key] : [];
  return [...own, ...collectLabelKeys(element.props?.children)];
}

describe("PlanPreviewModal W2 planner simplification and direct overrides", () => {
  beforeEach(() => {
    harness.active = false;
    harness.hookIndex = 0;
    harness.states = [];
    harness.refs = [];
    harness.memos = [];
    createPlanDraftMock.mockReset();
    decidePlanDraftMock.mockReset();
  });

  it("renders prepare stage without energy or scheduling pattern controls while keeping 24h summary and min-session hint", () => {
    // Seed useState slots in exact hook declaration order of PlanPreviewModal:
    // 0: stage, 1: steps, 2: loadingProposal, 3: windowStartLocal, 4: windowEndLocal
    harness.states[0] = "prepare";
    harness.states[1] = [
      {
        id: "step_1",
        task_id: sampleTask.id,
        title: "Susun kerangka slide presentasi etika profesi yang sangat panjang",
        estimated_minutes: 15,
        order: 1
      }
    ];
    harness.states[2] = false;
    harness.states[3] = "2026-11-27T09:00";
    harness.states[4] = "2026-11-27T13:00";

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

    expect(html).toContain("flex h-full max-h-full w-full flex-col");
    expect(html).toContain("bg-surface");
    expect(html).not.toContain("bg-paper");
    expect(html).toContain("min-h-0 flex-1 space-y-4 overflow-y-auto");
    expect(html).toContain("border-t border-border");
    expect(html).toContain("Susun Jadwal");

    expect(html).toContain("Judul langkah");
    expect(html).toContain("Estimasi menit langkah 1");
    expect(html).toContain('type="number"');
    expect(html).not.toContain("Energi");
    expect(html).not.toContain("Pola Penjadwalan");

    expect(html).toContain("AI menjadwalkan sebelum");
    expect(html).toContain("09.00–13.00");
    expect(html).toContain("#kuliah");
  });

  it("allows 0 preparation steps and submits the default auto distribution", async () => {
    harness.states[0] = "prepare";
    harness.states[1] = [];
    harness.states[2] = false;
    harness.states[3] = "2026-11-27T09:00";
    harness.states[4] = "2026-11-27T13:00";

    const draftResult = makePlanDraft({
      sessions: [
        {
          id: "ses_single",
          task_id: sampleTask.id,
          preparation_step_id: null,
          title: sampleTask.title,
          start_at: "2026-11-27T02:00:00Z",
          end_at: "2026-11-27T03:00:00Z",
          duration_minutes: 60,
          chunk_index: 1,
          chunk_count: 1,
          energy_requirement: "medium",
          reason: "Dijadwalkan sebagai satu blok kegiatan."
        }
      ]
    });
    createPlanDraftMock.mockResolvedValueOnce(draftResult);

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

    expect(html).toContain("Tanpa langkah persiapan — dijadwalkan sebagai satu blok");
    expect(html).toContain("Tambah langkah");

    harness.active = true;
    harness.hookIndex = 0;
    const tree = PlanPreviewModal({
      open: true,
      task: sampleTask,
      timezone: "Asia/Jakarta",
      currentContextVersion: 1,
      onClose: () => undefined,
      onPlanApplied: () => undefined
    });
    harness.active = false;

    const computeBtn = findElementWithClick(tree, "Susun Jadwal");
    expect(computeBtn).not.toBeNull();
    expect(computeBtn!.props.disabled).toBeFalsy();

    await computeBtn!.props.onClick!();
    expect(createPlanDraftMock).toHaveBeenCalledTimes(1);
    const payload = createPlanDraftMock.mock.calls[0]![0];
    expect(payload.preparation_steps).toEqual([]);
    expect(payload.planning_mode).toBe("auto");
    expect(payload).not.toHaveProperty("current_energy");
    expect(payload.distribution).toBe("auto");
  });

  it("asks AI to build a plan from the preparation prompt", async () => {
    harness.states[0] = "prepare";
    harness.states[1] = [];
    harness.states[3] = "2026-11-29T09:00";
    harness.states[4] = "2026-11-30T10:00";
    harness.states[6] = null;
    harness.states[19] = "Tolong buatkan rencananya";
    createPlanDraftMock.mockResolvedValueOnce(makePlanDraft({ planning_source: "ai" }));

    harness.active = true;
    harness.hookIndex = 0;
    const tree = PlanPreviewModal({
      open: true,
      task: sampleTask,
      timezone: "Asia/Jakarta",
      currentContextVersion: 1,
      onClose: () => undefined,
      onPlanApplied: () => undefined
    });
    harness.active = false;

    const requestBtn = findElementWithClick(tree, "Minta AI buatkan rencana");
    expect(requestBtn).not.toBeNull();
    await requestBtn!.props.onClick!();
    const payload = createPlanDraftMock.mock.calls[0]![0];
    expect(payload.planning_mode).toBe("ai");
    expect(payload.planning_note).toBe("Tolong buatkan rencananya");
  });

  it("expands the window and uses AI mode for an explicit revision request", async () => {
    harness.states[0] = "preview";
    const activePin = {
      task_id: sampleTask.id,
      preparation_step_id: "step_1",
      start_at: "2026-11-27T02:00:00Z"
    };
    harness.states[8] = { [`${sampleTask.id}::step_1`]: activePin };
    harness.states[1] = [];
    harness.states[2] = false;
    harness.states[3] = "2026-11-27T09:00";
    harness.states[4] = "2026-11-27T13:00";
    harness.states[5] = false;
    harness.states[6] = makePlanDraft({ planning_source: "ai" });
    harness.states[14] = null;
    harness.states[15] = "";
    createPlanDraftMock.mockResolvedValueOnce(
      makePlanDraft({ planning_source: "ai", session_overrides: [activePin] })
    );

    harness.active = true;
    harness.hookIndex = 0;
    const tree = PlanPreviewModal({
      open: true,
      task: sampleTask,
      timezone: "Asia/Jakarta",
      currentContextVersion: 1,
      onClose: () => undefined,
      onPlanApplied: () => undefined
    });
    harness.active = false;

    const chip = findElementWithClick(tree, "Bagi lebih merata");
    expect(chip).not.toBeNull();
    await chip!.props.onClick!();

    const payload = createPlanDraftMock.mock.calls[0]![0];
    expect(payload.planning_mode).toBe("ai");
    expect(payload.planning_note).toBe("Bagi lebih merata");
    expect(Date.parse(payload.window.end_at)).toBeGreaterThan(Date.parse("2026-11-27T06:00:00Z"));
    expect(payload.distribution).toBe("auto");
    expect(payload.session_overrides).toEqual([activePin]);
  });

  it("sends the typed revision note from the Minta AI ubah button", async () => {
    harness.states[0] = "preview";
    harness.states[1] = [];
    harness.states[2] = false;
    harness.states[3] = "2026-11-27T09:00";
    harness.states[4] = "2026-11-27T13:00";
    harness.states[5] = false;
    harness.states[6] = makePlanDraft();
    harness.states[14] = null;
    harness.states[15] = "Geser sesi kedua ke akhir pekan";
    createPlanDraftMock.mockResolvedValueOnce(makePlanDraft({ planning_source: "ai" }));

    harness.active = true;
    harness.hookIndex = 0;
    const tree = PlanPreviewModal({
      open: true,
      task: sampleTask,
      timezone: "Asia/Jakarta",
      currentContextVersion: 1,
      onClose: () => undefined,
      onPlanApplied: () => undefined
    });
    harness.active = false;

    const revisionButton = findElementWithClick(tree, "Minta AI ubah");
    expect(revisionButton).not.toBeNull();
    await revisionButton!.props.onClick!();

    const payload = createPlanDraftMock.mock.calls[0]![0];
    expect(payload.planning_mode).toBe("ai");
    expect(payload.planning_note).toBe("Geser sesi kedua ke akhir pekan");
  });

  it("rejects an empty revision note without requesting a new draft", async () => {
    harness.states[0] = "preview";
    harness.states[1] = [];
    harness.states[2] = false;
    harness.states[3] = "2026-11-27T09:00";
    harness.states[4] = "2026-11-27T13:00";
    harness.states[5] = false;
    harness.states[6] = makePlanDraft();
    harness.states[14] = null;
    harness.states[15] = "   ";

    harness.active = true;
    harness.hookIndex = 0;
    const tree = PlanPreviewModal({
      open: true,
      task: sampleTask,
      timezone: "Asia/Jakarta",
      currentContextVersion: 1,
      onClose: () => undefined,
      onPlanApplied: () => undefined
    });
    harness.active = false;

    const revisionButton = findElementWithClick(tree, "Minta AI ubah");
    expect(revisionButton).not.toBeNull();
    await revisionButton!.props.onClick!();

    expect(createPlanDraftMock).not.toHaveBeenCalled();
    expect(harness.states[14]).toBe("Tulis instruksi perubahan terlebih dahulu.");
  });

  it("renders auto-schedule multi-day summary, datetime-local inputs, manual override badge, and allows PINNED_CONFLICT approval", async () => {
    const overriddenDraft = makePlanDraft({
      planning_source: "ai",
      session_overrides: [
        {
          task_id: sampleTask.id,
          preparation_step_id: "step_1",
          start_at: "2026-11-27T02:00:00Z"
        },
        {
          task_id: sampleTask.id,
          preparation_step_id: "step_2",
          start_at: "2026-11-28T07:00:00Z"
        }
      ],
      conflicts: [
        {
          code: "PINNED_CONFLICT",
          message: "Sesi pilihanmu bertabrakan dengan komitmen Rapat Lab.",
          task_id: sampleTask.id,
          preparation_step_id: "step_1",
          severity: "warning",
          details: {}
        }
      ]
    });

    // 0: stage, 1: steps, 2: loadingProposal, 3: windowStartLocal, 4: windowEndLocal,
    // 5: computingDraft, 6: planDraft, 7: nowTick, 8: appliedOverrides, 9: editedSessionTimes
    harness.states[0] = "preview";
    harness.states[1] = [];
    harness.states[2] = false;
    harness.states[3] = "2026-11-27T09:00";
    harness.states[4] = "2026-11-28T17:00";
    harness.states[5] = false;
    harness.states[6] = overriddenDraft;
    harness.states[7] = Date.parse("2026-11-27T01:00:00Z");
    harness.states[8] = {
      [`${sampleTask.id}::step_1`]: {
        task_id: sampleTask.id,
        preparation_step_id: "step_1",
        start_at: "2026-11-27T02:00:00Z"
      }
    };
    harness.states[9] = {
      [`${sampleTask.id}::step_2`]: "2026-11-28T14:00"
    };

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

    expect(html).toContain("Rencana: dicicil di 2 hari");
    expect(html).toContain("Direncanakan AI");
    expect(html).toContain("Langkah dicicil ke 2 hari agar ritme harian tetap seimbang.");
    expect(html).toContain('type="datetime-local"');
    expect(html).toContain("Edit manual");
    expect(html).toContain("Kembalikan ke usulan AI");
    expect(html).toContain("Terapkan perubahan jam");
    expect(html).toContain("Jadwal pilihanmu bentrok");
    expect(html).toContain("Peringatan");

    // Verify "Terapkan perubahan jam" triggers request_changes with session_overrides
    decidePlanDraftMock.mockResolvedValueOnce({ draft: overriddenDraft, approval: null });
    harness.active = true;
    harness.hookIndex = 0;
    const treeWithEdit = PlanPreviewModal({
      open: true,
      task: sampleTask,
      timezone: "Asia/Jakarta",
      currentContextVersion: 1,
      onClose: () => undefined,
      onPlanApplied: () => undefined
    });
    harness.active = false;

    const applyTimesBtn = findElementWithClick(treeWithEdit, "Terapkan perubahan jam");
    expect(applyTimesBtn).not.toBeNull();
    await applyTimesBtn!.props.onClick!();
    expect(decidePlanDraftMock).toHaveBeenCalledWith(overriddenDraft.id, {
      decision: "request_changes",
      plan_hash: overriddenDraft.plan_hash,
      expected_context_version: overriddenDraft.expected_context_version,
      changes: {
        session_overrides: [
          {
            task_id: sampleTask.id,
            preparation_step_id: "step_1",
            start_at: "2026-11-27T02:00:00Z"
          },
          {
            task_id: sampleTask.id,
            preparation_step_id: "step_2",
            start_at: "2026-11-28T07:00:00Z"
          }
        ]
      }
    });

    // Clear pending edits and keep single override to test PINNED_CONFLICT approval + full revert to []
    const singleDayDraft = makePlanDraft({
      sessions: [overriddenDraft.sessions[0]!],
      conflicts: overriddenDraft.conflicts,
      session_overrides: [
        {
          task_id: sampleTask.id,
          preparation_step_id: "step_1",
          start_at: "2026-11-27T02:00:00Z"
        }
      ]
    });
    harness.states[6] = singleDayDraft;
    harness.states[8] = {
      [`${sampleTask.id}::step_1`]: {
        task_id: sampleTask.id,
        preparation_step_id: "step_1",
        start_at: "2026-11-27T02:00:00Z"
      }
    };
    harness.states[9] = {};
    harness.active = true;
    harness.hookIndex = 0;
    const treeApprove = PlanPreviewModal({
      open: true,
      task: sampleTask,
      timezone: "Asia/Jakarta",
      currentContextVersion: 1,
      onClose: () => undefined,
      onPlanApplied: () => undefined
    });
    harness.active = false;

    const approveBtn = findElementWithClick(treeApprove, "Terapkan Perubahan");
    expect(approveBtn).not.toBeNull();
    expect(approveBtn!.props.disabled).toBeFalsy();

    decidePlanDraftMock.mockResolvedValueOnce({
      draft: { ...singleDayDraft, session_overrides: [] },
      approval: null
    });
    const revertBtn = findElementWithClick(treeApprove, "Kembalikan ke usulan AI");
    expect(revertBtn).not.toBeNull();
    await revertBtn!.props.onClick!();
    expect(decidePlanDraftMock).toHaveBeenLastCalledWith(singleDayDraft.id, {
      decision: "request_changes",
      plan_hash: singleDayDraft.plan_hash,
      expected_context_version: singleDayDraft.expected_context_version,
      changes: {
        session_overrides: []
      }
    });

    harness.active = true;
    harness.hookIndex = 0;
    const singleDayHtml = renderToStaticMarkup(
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
    expect(singleDayHtml).toContain("Rencana: sekaligus di 1 hari");
  });

  it("redistributes with the selected mode without resending inherited pins", async () => {
    harness.states[0] = "preview";
    harness.states[1] = [];
    harness.states[2] = false;
    harness.states[3] = "2026-11-27T09:00";
    harness.states[4] = "2026-11-28T17:00";
    harness.states[5] = false;
    harness.states[6] = makePlanDraft({ distribution: "auto" });
    harness.states[7] = Date.parse("2026-11-27T01:00:00Z");
    harness.states[8] = {
      [`${sampleTask.id}::step_1`]: {
        task_id: sampleTask.id,
        preparation_step_id: "step_1",
        start_at: "2026-11-27T02:00:00Z"
      }
    };
    harness.states[17] = "same_day";
    decidePlanDraftMock.mockResolvedValueOnce({
      draft: makePlanDraft({
        distribution: "same_day",
        sessions: [makePlanDraft().sessions[0]!],
        session_overrides: [
          {
            task_id: sampleTask.id,
            preparation_step_id: "step_1",
            start_at: "2026-11-27T02:00:00Z"
          }
        ]
      }),
      approval: null
    });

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
    expect(html).toContain("Distribusi jadwal");
    expect(html).toContain("Hari yang sama");
    expect(html).toContain("Sebar beberapa hari");

    harness.active = true;
    harness.hookIndex = 0;
    const tree = PlanPreviewModal({
      open: true,
      task: sampleTask,
      timezone: "Asia/Jakarta",
      currentContextVersion: 1,
      onClose: () => undefined,
      onPlanApplied: () => undefined
    });
    harness.active = false;

    const redistributeBtn = findElementWithClick(tree, "Sebar ulang");
    expect(redistributeBtn).not.toBeNull();
    await redistributeBtn!.props.onClick!();
    expect(decidePlanDraftMock).toHaveBeenCalledWith(
      makePlanDraft().id,
      expect.objectContaining({
        decision: "request_changes",
        changes: { distribution: "same_day" }
      })
    );

    harness.active = true;
    harness.hookIndex = 0;
    const appliedTree = PlanPreviewModal({
      open: true,
      task: sampleTask,
      timezone: "Asia/Jakarta",
      currentContextVersion: 1,
      onClose: () => undefined,
      onPlanApplied: () => undefined
    });
    harness.active = false;
    const appliedBtn = findElementWithClick(appliedTree, "Sebar ulang");
    expect(appliedBtn?.props.disabled).toBe(true);
  });

  it("uses unique React keys for chunked sessions without preparation steps", () => {
    const base = makePlanDraft();
    const chunkedDraft = makePlanDraft({
      sessions: [1, 2, 3].map((chunk) => ({
        ...base.sessions[0]!,
        id: `ses_chunk_${chunk}`,
        preparation_step_id: null,
        chunk_index: chunk,
        chunk_count: 3
      }))
    });
    harness.states[0] = "preview";
    harness.states[6] = chunkedDraft;

    harness.active = true;
    harness.hookIndex = 0;
    const tree = PlanPreviewModal({
      open: true,
      task: sampleTask,
      timezone: "Asia/Jakarta",
      currentContextVersion: 1,
      onClose: () => undefined,
      onPlanApplied: () => undefined
    });
    harness.active = false;

    const keys = collectLabelKeys(tree);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
  });
});
