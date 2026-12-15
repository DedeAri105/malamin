// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanRevision, Task, TaskDraft } from "@malamin/core";
import type * as ClientModule from "../src/api/client";

const {
  stageTaskDraftMock,
  updateTaskDraftMock,
  completeTaskMock,
  archiveTaskMock
} = vi.hoisted(() => ({
  stageTaskDraftMock: vi.fn(),
  updateTaskDraftMock: vi.fn(),
  completeTaskMock: vi.fn(),
  archiveTaskMock: vi.fn()
}));

vi.mock("../src/api/client", async () => {
  const actual = await vi.importActual<typeof ClientModule>(
    "../src/api/client"
  );
  return {
    ...actual,
    api: {
      ...actual.api,
      stageTaskDraft: stageTaskDraftMock,
      updateTaskDraft: updateTaskDraftMock,
      completeTask: completeTaskMock,
      archiveTask: archiveTaskMock
    }
  };
});

import {
  TasksScreen,
  type TasksScreenProps
} from "../src/screens/TasksScreen";

afterEach(cleanup);

beforeEach(() => {
  stageTaskDraftMock.mockReset();
  updateTaskDraftMock.mockReset();
  completeTaskMock.mockReset();
  archiveTaskMock.mockReset();
});

const task: Task = {
  id: "tsk_1",
  account_id: "usr_1",
  origin_draft_id: "drf_1",
  tags: ["kuliah"],
  title: "Presentasi Etika Profesi",
  deadline: null,
  estimate_minutes: 45,
  progress: 0,
  priority: "high",
  energy_requirement: "medium",
  commitment_id: null,
  notes: "catatan awal",
  source: "manual",
  status: "active",
  version: 3,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

const draft: TaskDraft = {
  id: "drf_1",
  account_id: "usr_1",
  title: "Draft Presentasi Etika",
  tags: ["kuliah"],
  deadline: "2026-11-28T10:00:00Z",
  estimate_minutes: 90,
  progress: 0,
  priority: "high",
  energy_requirement: "high",
  commitment_id: null,
  notes: "",
  missing_fields: [],
  assumed_fields: [],
  source: "capture",
  status: "ready",
  version: 2,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

function makeRevision(overrides: Partial<PlanRevision> = {}): PlanRevision {
  return {
    id: "rev_1",
    account_id: "usr_1",
    revision_number: 1,
    planning_source: "ai",
    source_draft_id: "pld_1",
    approval_id: "apv_1",
    plan_hash: `sha256:${"0".repeat(64)}`,
    context_version: 1,
    status: "active",
    window: {
      start_at: "2026-11-27T02:00:00Z",
      end_at: "2026-11-28T10:00:00Z",
      timezone: "Asia/Jakarta"
    },
    task_ids: [task.id],
    preparation_steps: [],
    sessions: [],
    reasons: [],
    assumptions: [],
    created_at: "2026-11-26T00:00:00Z",
    superseded_at: null,
    ...overrides
  };
}

const revisionWithStepAndSession = makeRevision({
  preparation_steps: [
    {
      id: "step_1",
      task_id: task.id,
      title: "Susun kerangka presentasi",
      estimated_minutes: 30,
      order: 1,
      energy_requirement: "medium"
    }
  ],
  sessions: [
    {
      id: "ses_1",
      task_id: task.id,
      preparation_step_id: null,
      title: "Blok strategi pagi",
      start_at: "2026-11-27T02:00:00Z",
      end_at: "2026-11-27T02:45:00Z",
      duration_minutes: 45,
      chunk_index: 1,
      chunk_count: 1,
      energy_requirement: "medium",
      reason: "Dijadwalkan di slot kosong pagi."
    }
  ]
});

function renderTasks(overrides: Partial<TasksScreenProps> = {}) {
  return render(
    <TasksScreen
      timezone="Asia/Jakarta"
      availableTags={[]}
      tasks={[task]}
      tasksLoading={false}
      tasksHasMore={false}
      loadingMoreTasks={false}
      taskTagFilter="all"
      taskStatusFilter="all"
      onTaskTagFilterChange={() => undefined}
      onTaskStatusFilterChange={() => undefined}
      onLoadMoreTasks={async () => undefined}
      onRefreshTasks={async () => undefined}
      drafts={[]}
      draftsLoading={false}
      draftStatusFilter="all"
      onDraftStatusFilterChange={() => undefined}
      onDraftMutated={async () => undefined}
      onTaskStaged={async () => undefined}
      activeRevision={null}
      onOpenComposer={() => undefined}
      onOpenPlanPreview={() => undefined}
      {...overrides}
    />
  );
}

describe("TasksScreen draft inbox", () => {
  it("is absent when there are no active drafts", () => {
    const { container } = renderTasks({ drafts: [] });

    expect(screen.queryByText(/Kotak Masuk Draft/)).toBeNull();
    expect(container.querySelector("details")).toBeNull();
    expect(
      container.querySelector('section[aria-label="Kotak masuk draft kegiatan"]')
    ).toBeNull();
  });

  it("shows drafts as a compact details panel without an inline edit form", () => {
    const { container } = renderTasks({ drafts: [draft] });

    expect(container.querySelector("details")).toBeTruthy();
    expect(screen.getByText(/Kotak Masuk Draft \(1\)/)).toBeTruthy();
    expect(screen.getByText(draft.title)).toBeTruthy();
    expect(
      screen.getAllByText("Draft Siap").some((el) => el.tagName !== "OPTION")
    ).toBeTruthy();
    expect(screen.getByText(/Target:/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Jadikan Kegiatan" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Buang Draft/ })).toBeTruthy();
    expect(screen.getByLabelText("Filter status draft")).toBeTruthy();

    expect(screen.queryByLabelText("Judul draft")).toBeNull();
    expect(screen.queryByLabelText(/Judul draft/)).toBeNull();
    expect(screen.queryByText("Edit Draft")).toBeNull();
    expect(
      screen.queryByRole("form", { name: "Ubah draft kegiatan" })
    ).toBeNull();
  });

  it("stages a draft into a task when Jadikan Kegiatan is clicked", async () => {
    stageTaskDraftMock.mockResolvedValue(task);
    const onTaskStaged = vi.fn(async () => undefined);
    renderTasks({ drafts: [draft], onTaskStaged });

    fireEvent.click(screen.getByRole("button", { name: "Jadikan Kegiatan" }));

    expect(
      await screen.findByText(/dijadikan kegiatan terdaftar/)
    ).toBeTruthy();
    expect(stageTaskDraftMock).toHaveBeenCalledWith(draft.id, draft.version);
    expect(onTaskStaged).toHaveBeenCalledWith(task);
  });

  it("discards a draft only after confirmation", async () => {
    updateTaskDraftMock.mockResolvedValue({ ...draft, status: "discarded" });
    const onDraftMutated = vi.fn(async () => undefined);
    renderTasks({ drafts: [draft], onDraftMutated });

    fireEvent.click(screen.getByRole("button", { name: /Buang Draft/ }));
    expect(screen.getByText("Buang draft kegiatan ini?")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Ya, Buang Draft" }));

    expect(await screen.findByText(/dibuang\./)).toBeTruthy();
    expect(updateTaskDraftMock).toHaveBeenCalledWith(draft.id, draft.version, {
      status: "discarded"
    });
    expect(onDraftMutated).toHaveBeenCalledTimes(1);
  });

  it("changes the draft status filter from inside the panel", () => {
    const onDraftStatusFilterChange = vi.fn();
    renderTasks({ drafts: [draft], onDraftStatusFilterChange });

    fireEvent.change(screen.getByLabelText("Filter status draft"), {
      target: { value: "ready" }
    });

    expect(onDraftStatusFilterChange).toHaveBeenCalledWith("ready");
  });
});

describe("TasksScreen plan-with-AI CTAs", () => {
  it("calls onPlanWithAi from the filter bar", () => {
    const onPlanWithAi = vi.fn();
    renderTasks({ onPlanWithAi });

    fireEvent.click(screen.getByRole("button", { name: /Rencanakan dengan AI/ }));

    expect(onPlanWithAi).toHaveBeenCalledTimes(1);
    expect(onPlanWithAi.mock.calls[0]?.[0]).toBeUndefined();
  });

  it("falls back to onOpenComposer from the filter bar without onPlanWithAi", () => {
    const onOpenComposer = vi.fn();
    renderTasks({ onOpenComposer });

    fireEvent.click(screen.getByRole("button", { name: /Rencanakan dengan AI/ }));

    expect(onOpenComposer).toHaveBeenCalledTimes(1);
  });

  it("shows Rencanakan dengan AI in the empty state as well as the filter bar", () => {
    const onPlanWithAi = vi.fn();
    renderTasks({ tasks: [], onPlanWithAi });

    const buttons = screen.getAllByRole("button", {
      name: /Rencanakan dengan AI/
    });
    expect(buttons).toHaveLength(2);
    expect(screen.getByText("Belum ada kegiatan")).toBeTruthy();

    fireEvent.click(buttons[1]!);

    expect(onPlanWithAi).toHaveBeenCalledTimes(1);
  });

  it("falls back to onOpenComposer from the empty state without onPlanWithAi", () => {
    const onOpenComposer = vi.fn();
    renderTasks({ tasks: [], onOpenComposer });

    const buttons = screen.getAllByRole("button", {
      name: /Rencanakan dengan AI/
    });
    expect(buttons).toHaveLength(2);

    fireEvent.click(buttons[1]!);

    expect(onOpenComposer).toHaveBeenCalledTimes(1);
  });
});

describe("TasksScreen detail panel", () => {
  it("has no Ubah Kegiatan form and shows preparation steps and sessions metadata", () => {
    renderTasks({ activeRevision: revisionWithStepAndSession });

    expect(screen.queryByLabelText("Judul kegiatan")).toBeNull();
    expect(screen.queryByText("Ubah Kegiatan")).toBeNull();
    expect(screen.queryByRole("form", { name: "Ubah kegiatan" })).toBeNull();

    expect(screen.getByText(/Langkah Persiapan \(1\)/)).toBeTruthy();
    expect(screen.getByText(/Susun kerangka presentasi/)).toBeTruthy();
    expect(
      screen.getByText(/Sesi Terjadwal di Rencana Aktif \(1\)/)
    ).toBeTruthy();
    expect(screen.getByText("Blok strategi pagi")).toBeTruthy();
    expect(screen.getByText("catatan awal")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Planning Plan/ })
    ).toBeTruthy();
  });

  it("calls onPlanWithAi with the selected task title from Atur ulang dengan AI", () => {
    const onPlanWithAi = vi.fn();
    renderTasks({ activeRevision: revisionWithStepAndSession, onPlanWithAi });

    fireEvent.click(
      screen.getByRole("button", { name: /Atur ulang dengan AI/ })
    );

    expect(onPlanWithAi).toHaveBeenCalledTimes(1);
    expect(onPlanWithAi).toHaveBeenCalledWith(
      `Atur ulang rencana untuk: ${task.title}`
    );
  });

  it("falls back to onOpenPlanPreview from Atur ulang dengan AI without onPlanWithAi", () => {
    const onOpenPlanPreview = vi.fn();
    renderTasks({ onOpenPlanPreview });

    fireEvent.click(
      screen.getByRole("button", { name: /Atur ulang dengan AI/ })
    );

    expect(onOpenPlanPreview).toHaveBeenCalledWith(task);
  });

  it("hides planning actions for a completed task", () => {
    renderTasks({
      tasks: [{ ...task, status: "completed" }],
      taskStatusFilter: "completed"
    });

    expect(
      screen.queryByRole("button", { name: /Atur ulang dengan AI/ })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Planning Plan/ })
    ).toBeNull();
  });

  it("explains missing steps when scheduled blocks exist", () => {
    renderTasks({
      activeRevision: makeRevision({
        preparation_steps: [],
        sessions: revisionWithStepAndSession.sessions
      })
    });

    expect(
      screen.getByText(
        "Langkah persiapan belum tercatat untuk kegiatan ini. Blok terjadwal dari strategi tetap tampil di bawah."
      )
    ).toBeTruthy();
    expect(screen.getByText("Blok strategi pagi")).toBeTruthy();
    expect(
      screen.queryByText(/Belum ada langkah persiapan yang disetujui/)
    ).toBeNull();
  });

  it("explains missing steps and blocks when both are empty", () => {
    renderTasks({ activeRevision: null });

    expect(
      screen.getByText(
        "Belum ada langkah persiapan atau blok terjadwal. Ceritakan kebutuhanmu ke Asisten, atau buka Planning Plan untuk menyusunnya."
      )
    ).toBeTruthy();
  });

  it("completes a task only after confirmation", async () => {
    completeTaskMock.mockResolvedValue(undefined);
    const onRefreshTasks = vi.fn(async () => undefined);
    renderTasks({ onRefreshTasks });

    fireEvent.click(screen.getByRole("button", { name: "Selesaikan" }));
    expect(screen.getByText("Selesaikan kegiatan ini?")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Ya, Selesaikan" }));

    expect(await screen.findByText(/diselesaikan\./)).toBeTruthy();
    expect(completeTaskMock).toHaveBeenCalledWith(task.id, task.version);
    expect(onRefreshTasks).toHaveBeenCalledTimes(1);
  });

  it("archives a task only after confirmation", async () => {
    archiveTaskMock.mockResolvedValue(undefined);
    const onRefreshTasks = vi.fn(async () => undefined);
    renderTasks({ onRefreshTasks });

    fireEvent.click(screen.getByRole("button", { name: "Arsipkan" }));
    expect(screen.getByText("Arsipkan kegiatan ini?")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Ya, Arsipkan" }));

    expect(await screen.findByText(/diarsipkan\./)).toBeTruthy();
    expect(archiveTaskMock).toHaveBeenCalledWith(task.id, task.version);
    expect(onRefreshTasks).toHaveBeenCalledTimes(1);
  });
});

describe("TasksScreen task filters", () => {
  it("reports tag and status filter changes", () => {
    const onTaskTagFilterChange = vi.fn();
    const onTaskStatusFilterChange = vi.fn();
    renderTasks({ onTaskTagFilterChange, onTaskStatusFilterChange });

    fireEvent.change(screen.getByLabelText("Tag"), {
      target: { value: "kuliah" }
    });
    fireEvent.change(screen.getByLabelText("Status"), {
      target: { value: "scheduled" }
    });

    expect(onTaskTagFilterChange).toHaveBeenCalledWith("kuliah");
    expect(onTaskStatusFilterChange).toHaveBeenCalledWith("scheduled");
  });

  it("filters out tasks without a deadline when the deadline filter asks for them", () => {
    renderTasks();

    fireEvent.change(screen.getByLabelText("Target / Deadline"), {
      target: { value: "with_deadline" }
    });

    expect(screen.getByText("Tidak ada kegiatan yang cocok")).toBeTruthy();
    expect(screen.getByText(/Daftar Kegiatan \(0\)/)).toBeTruthy();
  });
});
