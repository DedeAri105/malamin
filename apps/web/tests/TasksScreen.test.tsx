// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@malamin/core";
import type * as ClientModule from "../src/api/client";

const { updateTaskMock } = vi.hoisted(() => ({ updateTaskMock: vi.fn() }));

vi.mock("../src/api/client", async () => {
  const actual = await vi.importActual<typeof ClientModule>(
    "../src/api/client"
  );
  return {
    ...actual,
    api: { ...actual.api, updateTask: updateTaskMock }
  };
});

import { ApiError } from "../src/api/client";
import { TasksScreen } from "../src/screens/TasksScreen";

afterEach(cleanup);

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

function renderTasks() {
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
    />
  );
}

describe("TasksScreen task editing", () => {
  it("keeps the edit form and its values when saving fails", async () => {
    updateTaskMock.mockReset();
    renderTasks();

    fireEvent.click(screen.getByText("Ubah Kegiatan"));
    const form = screen.getByRole("form", { name: "Ubah kegiatan" });

    updateTaskMock.mockRejectedValueOnce(
      new ApiError({
        status: 500,
        code: "INTERNAL_ERROR",
        message: "Server lokal gagal menyimpan.",
        retryable: true,
        requestId: "req_save_1"
      })
    );

    fireEvent.submit(form);

    expect(await screen.findByText("Server lokal gagal menyimpan.")).toBeTruthy();
    expect(screen.getByRole("form", { name: "Ubah kegiatan" })).toBeTruthy();
    expect(screen.getByText("Simpan Perubahan")).toBeTruthy();
  });
});
