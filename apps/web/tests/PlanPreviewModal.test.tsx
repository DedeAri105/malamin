import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanDraft, Task } from "@malamin/core";

const { createPlanDraftMock, decidePlanDraftMock } = vi.hoisted(() => ({
  createPlanDraftMock: vi.fn(),
  decidePlanDraftMock: vi.fn()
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
    api: {
      ...actual.api,
      createPlanDraft: createPlanDraftMock,
      decidePlanDraft: decidePlanDraftMock
    }
  };
});

import {
  PlanPreviewModal,
  type PlanPreviewModalProps
} from "../src/components/PlanPreviewModal";
import { hookHarness, renderSettled, resetHookHarness } from "./helpers/hooks";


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

const baseProps: PlanPreviewModalProps = {
  open: true,
  task: sampleTask,
  timezone: "Asia/Jakarta",
  currentContextVersion: 1,
  onClose: () => undefined,
  onPlanApplied: () => undefined
};

function renderTree(overrides: Partial<PlanPreviewModalProps> = {}): Promise<unknown> {
  return renderSettled(hookHarness, () => PlanPreviewModal({ ...baseProps, ...overrides }));
}

function renderHtml(overrides: Partial<PlanPreviewModalProps> = {}): Promise<string> {
  return renderSettled(hookHarness, () =>
    renderToStaticMarkup(<PlanPreviewModal {...baseProps} {...overrides} />)
  );
}

type AnyElement = { type?: unknown; props?: Record<string, any> };

function findAll(node: unknown, predicate: (element: AnyElement) => boolean): AnyElement[] {
  if (Array.isArray(node)) return node.flatMap((child) => findAll(child, predicate));
  if (!node || typeof node !== "object") return [];
  const element = node as AnyElement;
  const children = element.props?.children;
  return [
    ...(predicate(element) ? [element] : []),
    ...(Array.isArray(children)
      ? children.flatMap((child) => findAll(child, predicate))
      : findAll(children, predicate))
  ];
}

function change(tree: unknown, predicate: (element: AnyElement) => boolean, value: string): void {
  const input = findAll(tree, predicate)[0];
  if (!input) throw new Error("Input not found");
  (input.props!.onChange as (event: { target: { value: string } }) => void)({
    target: { value }
  });
}

function setWindow(tree: unknown, start: string, end: string): void {
  const inputs = findAll(
    tree,
    (element) => element.type === "input" && element.props?.type === "datetime-local"
  );
  if (inputs.length < 2) throw new Error("Scheduling window inputs not found");
  inputs[0]!.props!.onChange({ target: { value: start } });
  inputs[1]!.props!.onChange({ target: { value: end } });
}

describe("PlanPreviewModal W2 planner simplification and direct overrides", () => {
  beforeEach(() => {
    resetHookHarness(hookHarness);
    createPlanDraftMock.mockReset();
    decidePlanDraftMock.mockReset();
  });

  it("renders prepare stage without energy or scheduling pattern controls while keeping 24h summary and min-session hint", async () => {
    const proposalSteps = [
      {
        title: "Susun kerangka slide presentasi etika profesi yang sangat panjang",
        estimated_minutes: 15,
        order: 1
      }
    ];
    const tree = await renderTree({ initialProposalSteps: proposalSteps });
    setWindow(tree, "2026-11-27T09:00", "2026-11-27T13:00");
    const html = await renderHtml({ initialProposalSteps: proposalSteps });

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

    const html = await renderHtml();
    expect(html).toContain("Tanpa langkah persiapan — dijadwalkan sebagai satu blok");
    expect(html).toContain("Tambah langkah");

    const tree = await renderTree();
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
    createPlanDraftMock.mockResolvedValueOnce(makePlanDraft({ planning_source: "ai" }));

    let tree = await renderTree();
    change(
      tree,
      (element) => element.props?.id === "plan-request-note",
      "Tolong buatkan rencananya"
    );
    tree = await renderTree();

    const requestBtn = findElementWithClick(tree, "Minta AI buatkan rencana");
    expect(requestBtn).not.toBeNull();
    await requestBtn!.props.onClick!();
    const payload = createPlanDraftMock.mock.calls[0]![0];
    expect(payload.planning_mode).toBe("ai");
    expect(payload.planning_note).toBe("Tolong buatkan rencananya");
  });

  it("expands the window and uses AI mode for an explicit revision request", async () => {
    const activePin = {
      task_id: sampleTask.id,
      preparation_step_id: "step_1",
      start_at: "2026-11-27T02:00:00Z"
    };
    createPlanDraftMock
      .mockResolvedValueOnce(
        makePlanDraft({ planning_source: "ai", session_overrides: [activePin] })
      )
      .mockResolvedValueOnce(
        makePlanDraft({ planning_source: "ai", session_overrides: [activePin] })
      );

    let tree = await renderTree();
    setWindow(tree, "2026-11-27T09:00", "2026-11-27T13:00");
    tree = await renderTree();
    await findElementWithClick(tree, "Susun Jadwal")!.props.onClick!();
    tree = await renderTree();

    const chip = findElementWithClick(tree, "Bagi lebih merata");
    expect(chip).not.toBeNull();
    await chip!.props.onClick!();

    const payload = createPlanDraftMock.mock.calls[1]![0];
    expect(payload.planning_mode).toBe("ai");
    expect(payload.planning_note).toBe("Bagi lebih merata");
    expect(Date.parse(payload.window.end_at)).toBeGreaterThan(Date.parse("2026-11-27T06:00:00Z"));
    expect(payload.distribution).toBe("auto");
    expect(payload.session_overrides).toEqual([activePin]);
  });

  it("sends the typed revision note from the Minta AI ubah button", async () => {
    createPlanDraftMock
      .mockResolvedValueOnce(makePlanDraft())
      .mockResolvedValueOnce(makePlanDraft({ planning_source: "ai" }));

    let tree = await renderTree();
    setWindow(tree, "2026-11-27T09:00", "2026-11-27T13:00");
    tree = await renderTree();
    await findElementWithClick(tree, "Susun Jadwal")!.props.onClick!();
    tree = await renderTree();

    change(
      tree,
      (element) => element.props?.["aria-label"] === "Instruksi perubahan rencana",
      "Geser sesi kedua ke akhir pekan"
    );
    tree = await renderTree();

    const revisionButton = findElementWithClick(tree, "Minta AI ubah");
    expect(revisionButton).not.toBeNull();
    await revisionButton!.props.onClick!();

    const payload = createPlanDraftMock.mock.calls[1]![0];
    expect(payload.planning_mode).toBe("ai");
    expect(payload.planning_note).toBe("Geser sesi kedua ke akhir pekan");
  });

  it("rejects an empty revision note without requesting a new draft", async () => {
    createPlanDraftMock.mockResolvedValueOnce(makePlanDraft());

    let tree = await renderTree();
    setWindow(tree, "2026-11-27T09:00", "2026-11-27T13:00");
    tree = await renderTree();
    await findElementWithClick(tree, "Susun Jadwal")!.props.onClick!();
    tree = await renderTree();
    createPlanDraftMock.mockClear();

    change(
      tree,
      (element) => element.props?.["aria-label"] === "Instruksi perubahan rencana",
      "   "
    );
    tree = await renderTree();

    const revisionButton = findElementWithClick(tree, "Minta AI ubah");
    expect(revisionButton).not.toBeNull();
    await revisionButton!.props.onClick!();

    expect(createPlanDraftMock).not.toHaveBeenCalled();
    const html = await renderHtml();
    expect(html).toContain("Tulis instruksi perubahan terlebih dahulu.");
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

    let tree = await renderTree({ initialDraft: overriddenDraft });
    const sessionEditLabel = findAll(
      tree,
      (element) => element.type === "label" && collectText(element).includes("Latihan")
    )[0];
    findAll(sessionEditLabel, (element) => element.type === "input")[0]!.props!.onChange({
      target: { value: "2026-11-28T14:00" }
    });

    const html = await renderHtml({ initialDraft: overriddenDraft });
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
    tree = await renderTree({ initialDraft: overriddenDraft });
    const applyTimesBtn = findElementWithClick(tree, "Terapkan perubahan jam");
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

    // Keep a single override to test PINNED_CONFLICT approval + full revert to []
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
    const treeApprove = await renderTree({ initialDraft: singleDayDraft });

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

    const singleDayHtml = await renderHtml({ initialDraft: singleDayDraft });
    expect(singleDayHtml).toContain("Rencana: sekaligus di 1 hari");
  });

  it("redistributes with the selected mode without resending inherited pins", async () => {
    const draft = makePlanDraft({
      distribution: "auto",
      session_overrides: [
        {
          task_id: sampleTask.id,
          preparation_step_id: "step_1",
          start_at: "2026-11-27T02:00:00Z"
        }
      ]
    });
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

    let tree = await renderTree({ initialDraft: draft });
    change(tree, (element) => element.props?.id === "plan-distribution", "same_day");
    tree = await renderTree({ initialDraft: draft });

    const html = await renderHtml({ initialDraft: draft });
    expect(html).toContain("Distribusi jadwal");
    expect(html).toContain("Hari yang sama");
    expect(html).toContain("Sebar beberapa hari");

    const redistributeBtn = findElementWithClick(tree, "Sebar ulang");
    expect(redistributeBtn).not.toBeNull();
    await redistributeBtn!.props.onClick!();
    expect(decidePlanDraftMock).toHaveBeenCalledWith(
      draft.id,
      expect.objectContaining({
        decision: "request_changes",
        changes: { distribution: "same_day" }
      })
    );

    const appliedTree = await renderTree({ initialDraft: draft });
    const appliedBtn = findElementWithClick(appliedTree, "Sebar ulang");
    expect(appliedBtn?.props.disabled).toBe(true);
  });

  it("uses unique React keys for chunked sessions without preparation steps", async () => {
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

    const tree = await renderTree({ initialDraft: chunkedDraft });

    const keys = collectLabelKeys(tree);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
  });
});
