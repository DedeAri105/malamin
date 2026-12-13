import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@malamin/core";

const { harness, updateTaskMock } = vi.hoisted(() => ({
  harness: {
    hookIndex: 0,
    states: [] as unknown[],
    refs: [] as Array<{ current: unknown }>
  },
  updateTaskMock: vi.fn()
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      const idx = harness.hookIndex++;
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
    useRef<T>(initial: T) {
      const idx = harness.hookIndex++;
      if (!(idx in harness.refs)) harness.refs[idx] = { current: initial };
      return harness.refs[idx] as { current: T };
    },
    useMemo<T>(factory: () => T) {
      harness.hookIndex++;
      return factory();
    },
    useEffect() {
      harness.hookIndex++;
    }
  };
});

vi.mock("../src/api/client", async () => {
  const actual = await vi.importActual<typeof import("../src/api/client")>(
    "../src/api/client"
  );
  return {
    ...actual,
    api: { ...actual.api, updateTask: updateTaskMock }
  };
});

import { ApiError } from "../src/api/client";
import { TasksScreen } from "../src/screens/TasksScreen";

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
  harness.hookIndex = 0;
  return TasksScreen({
    timezone: "Asia/Jakarta",
    availableTags: [],
    tasks: [task],
    tasksLoading: false,
    tasksHasMore: false,
    loadingMoreTasks: false,
    taskTagFilter: "all",
    taskStatusFilter: "all",
    onTaskTagFilterChange: () => undefined,
    onTaskStatusFilterChange: () => undefined,
    onLoadMoreTasks: async () => undefined,
    onRefreshTasks: async () => undefined,
    drafts: [],
    draftsLoading: false,
    draftStatusFilter: "all",
    onDraftStatusFilterChange: () => undefined,
    onDraftMutated: async () => undefined,
    onTaskStaged: async () => undefined,
    activeRevision: null,
    onOpenComposer: () => undefined,
    onOpenPlanPreview: () => undefined
  }) as unknown;
}

function findByText(node: unknown, label: string): { props: Record<string, unknown> } | null {
  if (!node || typeof node !== "object") return null;
  const el = node as { props?: Record<string, unknown> };
  if (el.props?.children === label) return el as { props: Record<string, unknown> };
  const children = el.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findByText(child, label);
      if (found) return found;
    }
  } else if (children) {
    return findByText(children, label);
  }
  return null;
}

function findForm(node: unknown, label: string): { props: Record<string, unknown> } | null {
  if (!node || typeof node !== "object") return null;
  const el = node as { type?: unknown; props?: Record<string, unknown> };
  if (el.type === "form" && el.props?.["aria-label"] === label) {
    return el as { props: Record<string, unknown> };
  }
  const children = el.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findForm(child, label);
      if (found) return found;
    }
  } else if (children) {
    return findForm(children, label);
  }
  return null;
}

function findByComponentName(
  node: unknown,
  name: string
): { props: Record<string, unknown> } | null {
  if (!node || typeof node !== "object") return null;
  const el = node as { type?: { name?: string }; props?: Record<string, unknown> };
  if (el.type?.name === name) return el as { props: Record<string, unknown> };
  const children = el.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findByComponentName(child, name);
      if (found) return found;
    }
  } else if (children) {
    return findByComponentName(children, name);
  }
  return null;
}

describe("TasksScreen task editing", () => {
  beforeEach(() => {
    harness.hookIndex = 0;
    harness.states = [];
    harness.refs = [];
    updateTaskMock.mockReset();
  });

  it("keeps the edit form and its values when saving fails", async () => {
    const editButton = findByText(renderTasks(), "Ubah Kegiatan");
    expect(editButton).not.toBeNull();
    (editButton!.props.onClick as () => void)();

    const form = findForm(renderTasks(), "Ubah kegiatan");
    expect(form).not.toBeNull();

    updateTaskMock.mockRejectedValueOnce(
      new ApiError({
        status: 500,
        code: "INTERNAL_ERROR",
        message: "Server lokal gagal menyimpan.",
        retryable: true,
        requestId: "req_save_1"
      })
    );

    await (form!.props.onSubmit as (event: unknown) => Promise<void>)({
      preventDefault: () => undefined
    });
    await Promise.resolve();

    const tree = renderTasks();
    expect(findForm(tree, "Ubah kegiatan")).not.toBeNull();
    expect(findByText(tree, "Simpan Perubahan")).not.toBeNull();
    const banner = findByComponentName(tree, "ErrorBanner");
    expect(banner?.props.error).toMatchObject({ message: "Server lokal gagal menyimpan." });
  });
});
