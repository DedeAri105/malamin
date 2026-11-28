import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type {
  PlanRevision,
  Priority,
  TagSummary,
  Task,
  TaskDraft,
  TaskDraftStatus,
  TaskStatus
} from "@malamin/core";
import { api, ApiError, type UpdateTaskPayload } from "../api/client";
import {
  CheckCircleIcon,
  ClockIcon,
  DraftsIcon,
  EditIcon,
  FlagIcon,
  LayersIcon,
  PlusIcon,
  TrashIcon
} from "../components/Icons";
import { TagInput } from "../components/TagInput";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  LoadingSkeleton,
  StatusPill,
  SuccessBanner,
  type PillTone
} from "../components/ui";
import {
  DRAFT_STATUS_LABELS,
  PRIORITY_LABELS,
  TASK_STATUS_LABELS
} from "../utils/labels";
import {
  formatDateTimeInZone,
  formatTimeInZone,
  localDateTimeToUtcIso,
  utcIsoToLocalDateTimeInput
} from "../utils/time";

export type DeadlineFilter = "all" | "with_deadline" | "without_deadline" | "next_7_days";

export interface TasksScreenProps {
  timezone: string;
  availableTags: TagSummary[];
  tasks: Task[];
  tasksLoading: boolean;
  tasksHasMore: boolean;
  loadingMoreTasks: boolean;
  taskTagFilter: string;
  taskStatusFilter: TaskStatus | "all";
  onTaskTagFilterChange: (tag: string) => void;
  onTaskStatusFilterChange: (status: TaskStatus | "all") => void;
  onLoadMoreTasks: () => Promise<void>;
  onRefreshTasks: () => Promise<void>;
  drafts: TaskDraft[];
  draftsLoading: boolean;
  draftStatusFilter: TaskDraftStatus | "all";
  onDraftStatusFilterChange: (status: TaskDraftStatus | "all") => void;
  selectedDraftId?: string | null;
  onSelectDraft?: (draftId: string | null) => void;
  onDraftMutated: () => Promise<void>;
  onTaskStaged: (task: Task) => Promise<void>;
  activeRevision: PlanRevision | null;
  onOpenComposer: () => void;
  onOpenPlanPreview: (task: Task) => void;
}

const STATUS_PILL_TONE: Record<TaskStatus, PillTone> = {
  draft: "draft",
  scheduled: "primary",
  active: "sage",
  completed: "sage",
  archived: "neutral"
};

export function TasksScreen({
  timezone,
  availableTags,
  tasks,
  tasksLoading,
  tasksHasMore,
  loadingMoreTasks,
  taskTagFilter,
  taskStatusFilter,
  onTaskTagFilterChange,
  onTaskStatusFilterChange,
  onLoadMoreTasks,
  onRefreshTasks,
  drafts,
  draftsLoading,
  draftStatusFilter,
  onDraftStatusFilterChange,
  selectedDraftId = null,
  onSelectDraft,
  onDraftMutated,
  onTaskStaged,
  activeRevision,
  onOpenComposer,
  onOpenPlanPreview
}: TasksScreenProps) {
  const [deadlineFilter, setDeadlineFilter] = useState<DeadlineFilter>("all");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [stagingDraftId, setStagingDraftId] = useState<string | null>(null);
  const [discardTarget, setDiscardTarget] = useState<TaskDraft | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [draftEditTitle, setDraftEditTitle] = useState("");
  const [draftEditTags, setDraftEditTags] = useState<string[]>([]);
  const [draftEditDeadline, setDraftEditDeadline] = useState("");
  const [draftEditEstimate, setDraftEditEstimate] = useState("");
  const [draftEditPriority, setDraftEditPriority] = useState<Priority>("medium");
  const [draftEditNotes, setDraftEditNotes] = useState("");
  const [savingDraft, setSavingDraft] = useState(false);
  const selectedDraftRef = useRef<HTMLLIElement | null>(null);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editTags, setEditTags] = useState<string[]>([]);
  const [editDeadline, setEditDeadline] = useState("");
  const [editEstimate, setEditEstimate] = useState("");
  const [editPriority, setEditPriority] = useState<Priority>("medium");
  const [editNotes, setEditNotes] = useState("");
  const [savingTask, setSavingTask] = useState(false);
  const [confirmingTaskAction, setConfirmingTaskAction] = useState<
    { action: "archive" | "complete"; task: Task } | null
  >(null);
  const [mutatingTask, setMutatingTask] = useState(false);

  const tagFilterOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of availableTags) {
      counts.set(item.tag, item.count);
    }
    for (const task of tasks) {
      for (const tag of task.tags) {
        if (!counts.has(tag)) {
          counts.set(tag, 1);
        }
      }
    }
    if (taskTagFilter !== "all" && !counts.has(taskTagFilter)) {
      counts.set(taskTagFilter, 0);
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
  }, [availableTags, tasks, taskTagFilter]);

  const filteredTasks = useMemo(() => {
    const nowMs = Date.now();
    const sevenDaysMs = nowMs + 7 * 24 * 60 * 60 * 1000;
    return tasks.filter((task) => {
      if (taskTagFilter !== "all" && !task.tags.includes(taskTagFilter)) return false;
      if (taskStatusFilter !== "all" && task.status !== taskStatusFilter) return false;
      if (taskStatusFilter === "all" && task.status === "completed") return false;
      if (deadlineFilter === "with_deadline" && !task.deadline) return false;
      if (deadlineFilter === "without_deadline" && task.deadline) return false;
      if (deadlineFilter === "next_7_days") {
        if (!task.deadline) return false;
        const dlMs = Date.parse(task.deadline);
        if (dlMs < nowMs || dlMs > sevenDaysMs) return false;
      }
      return true;
    });
  }, [tasks, taskTagFilter, taskStatusFilter, deadlineFilter]);

  const selectedTask = useMemo(() => {
    if (!selectedTaskId) return filteredTasks[0] ?? null;
    return tasks.find((t) => t.id === selectedTaskId) ?? filteredTasks[0] ?? null;
  }, [selectedTaskId, tasks, filteredTasks]);

  const selectedTaskSteps = useMemo(() => {
    if (!selectedTask || !activeRevision) return [];
    return activeRevision.preparation_steps
      .filter((s) => s.task_id === selectedTask.id)
      .sort((a, b) => a.order - b.order);
  }, [selectedTask, activeRevision]);

  const selectedTaskSessions = useMemo(() => {
    if (!selectedTask || !activeRevision) return [];
    return activeRevision.sessions
      .filter((s) => s.task_id === selectedTask.id)
      .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
  }, [selectedTask, activeRevision]);

  const activeDrafts = useMemo(
    () =>
      drafts.filter((d) =>
        draftStatusFilter === "all"
          ? d.status !== "staged" && d.status !== "discarded"
          : d.status === draftStatusFilter
      ),
    [drafts, draftStatusFilter]
  );

  useEffect(() => {
    if (!selectedDraftId) return;
    selectedDraftRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedDraftId, activeDrafts.length]);

  const startEditingDraft = (draft: TaskDraft) => {
    setError(null);
    setSuccess(null);
    onSelectDraft?.(draft.id);
    setEditingDraftId(draft.id);
    setDraftEditTitle(draft.title);
    setDraftEditTags(draft.tags ?? []);
    setDraftEditDeadline(utcIsoToLocalDateTimeInput(draft.deadline, timezone));
    setDraftEditEstimate(draft.estimate_minutes === null ? "" : String(draft.estimate_minutes));
    setDraftEditPriority(draft.priority);
    setDraftEditNotes(draft.notes);
  };

  const handleSaveDraft = async (event: FormEvent<HTMLFormElement>, draft: TaskDraft) => {
    event.preventDefault();
    const title = draftEditTitle.trim();
    if (!title) {
      setError("Judul draft wajib diisi.");
      return;
    }

    let estimate: number | null = null;
    if (draftEditEstimate.trim()) {
      const parsed = Number(draftEditEstimate);
      if (!Number.isInteger(parsed) || parsed < 5 || parsed > 1440) {
        setError("Estimasi durasi draft harus 5–1440 menit.");
        return;
      }
      estimate = parsed;
    }

    const deadline = draftEditDeadline ? localDateTimeToUtcIso(draftEditDeadline, timezone) : null;
    if (draftEditDeadline && !deadline) {
      setError("Format deadline draft tidak valid.");
      return;
    }

    setSavingDraft(true);
    setError(null);
    setSuccess(null);
    try {
      await api.updateTaskDraft(draft.id, draft.version, {
        title,
        tags: draftEditTags,
        deadline: deadline ? deadline.replace(/\.\d{3}Z$/, "Z") : null,
        estimate_minutes: estimate,
        priority: draftEditPriority,
        notes: draftEditNotes
      });
      setEditingDraftId(null);
      setSuccess(`Draft "${title}" diperbarui.`);
      await onDraftMutated();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan perubahan draft.");
    } finally {
      setSavingDraft(false);
    }
  };

  const handleStageDraft = async (draft: TaskDraft) => {
    setError(null);
    setSuccess(null);
    setStagingDraftId(draft.id);
    try {
      const task = await api.stageTaskDraft(draft.id, draft.version);
      await onTaskStaged(task);
      setSelectedTaskId(task.id);
      setSuccess(
        `Draft "${task.title}" dijadikan kegiatan terdaftar (status: Belum Dijadwalkan).`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menjadikan draft sebagai kegiatan.");
    } finally {
      setStagingDraftId(null);
    }
  };

  const handleConfirmDiscard = async () => {
    if (!discardTarget) return;
    setError(null);
    setSuccess(null);
    setDiscarding(true);
    try {
      await api.updateTaskDraft(discardTarget.id, discardTarget.version, {
        status: "discarded"
      });
      setSuccess(`Draft "${discardTarget.title}" dibuang.`);
      setDiscardTarget(null);
      await onDraftMutated();
    } catch (err) {
      setDiscardTarget(null);
      setError(err instanceof ApiError ? err : "Gagal membuang draft.");
    } finally {
      setDiscarding(false);
    }
  };

  const startEditingTask = (task: Task) => {
    setError(null);
    setSuccess(null);
    setEditingTaskId(task.id);
    setEditTitle(task.title);
    setEditTags(task.tags ?? []);
    setEditDeadline(utcIsoToLocalDateTimeInput(task.deadline, timezone));
    setEditEstimate(task.estimate_minutes === null ? "" : String(task.estimate_minutes));
    setEditPriority(task.priority);
    setEditNotes(task.notes);
  };

  const handleSaveTask = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedTask) return;

    const title = editTitle.trim();
    if (!title) {
      setError("Judul kegiatan wajib diisi.");
      return;
    }

    let estimate: number | null = null;
    if (editEstimate.trim()) {
      const parsed = Number(editEstimate);
      if (!Number.isInteger(parsed) || parsed < 5 || parsed > 1440) {
        setError("Estimasi durasi harus 5–1440 menit.");
        return;
      }
      estimate = parsed;
    }

    const deadline = editDeadline ? localDateTimeToUtcIso(editDeadline, timezone) : null;
    if (editDeadline && !deadline) {
      setError("Format deadline tidak valid.");
      return;
    }

    const payload: UpdateTaskPayload = {
      title,
      tags: editTags,
      deadline: deadline ? deadline.replace(/\.\d{3}Z$/, "Z") : null,
      estimate_minutes: estimate,
      priority: editPriority,
      notes: editNotes
    };

    setSavingTask(true);
    setError(null);
    setSuccess(null);
    try {
      await api.updateTask(selectedTask.id, selectedTask.version, payload);
      await onRefreshTasks();
      setEditingTaskId(null);
      setSuccess(`Kegiatan "${title}" diperbarui.`);
    } catch (err) {
      setEditingTaskId(null);
      setError(err instanceof ApiError ? err : "Gagal memperbarui kegiatan.");
    } finally {
      setSavingTask(false);
    }
  };

  const handleConfirmTaskAction = async () => {
    if (!confirmingTaskAction) return;
    const { task, action } = confirmingTaskAction;

    setMutatingTask(true);
    setError(null);
    setSuccess(null);
    try {
      if (action === "archive") {
        await api.archiveTask(task.id, task.version);
      } else {
        await api.completeTask(task.id, task.version);
      }
      setConfirmingTaskAction(null);
      setEditingTaskId(null);
      setSuccess(
        action === "archive"
          ? `Kegiatan "${task.title}" diarsipkan.`
          : `Kegiatan "${task.title}" diselesaikan.`
      );
      await onRefreshTasks();
    } catch (err) {
      setConfirmingTaskAction(null);
      setError(
        err instanceof ApiError
          ? err
          : action === "archive"
            ? "Gagal mengarsipkan kegiatan."
            : "Gagal menyelesaikan kegiatan."
      );
    } finally {
      setMutatingTask(false);
    }
  };

  return (
    <div className="space-y-6">
      <ErrorBanner
        error={error}
        onRetry={() => void onRefreshTasks()}
        retryLabel="Muat Ulang Tugas"
        onDismiss={() => setError(null)}
      />
      <SuccessBanner message={success} onDismiss={() => setSuccess(null)} />

      {/* Kotak Masuk Draft (above Task list) */}
      <section
        aria-label="Kotak masuk draft kegiatan"
        className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-3.5 sm:space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-ink">
              Kotak Masuk Draft ({activeDrafts.length})
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Draft disimpan sementara sebelum dijadikan kegiatan terdaftar. Membuang draft
              memerlukan konfirmasi.
            </p>
          </div>
          <select
            aria-label="Filter status draft"
            value={draftStatusFilter}
            onChange={(e) =>
              onDraftStatusFilterChange(e.target.value as TaskDraftStatus | "all")
            }
            className="rounded-lg border border-border bg-canvas px-3 py-1.5 text-xs font-semibold text-ink"
          >
            <option value="all">Draft Aktif</option>
            {(Object.keys(DRAFT_STATUS_LABELS) as TaskDraftStatus[]).map((st) => (
              <option key={st} value={st}>
                {DRAFT_STATUS_LABELS[st]}
              </option>
            ))}
          </select>
        </div>

        {draftsLoading ? (
          <LoadingSkeleton rows={2} embedded />
        ) : activeDrafts.length === 0 ? (
          <div className="rounded-xl bg-sand p-4 text-xs text-muted">
            Tidak ada draft yang menunggu untuk dijadikan kegiatan.
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {activeDrafts.map((draft) => {
              const canMutate = draft.status !== "staged" && draft.status !== "discarded";
              const isSelectedDraft = selectedDraftId === draft.id;
              const isEditingThisDraft = editingDraftId === draft.id;
              return (
                <li
                  key={draft.id}
                  ref={isSelectedDraft ? selectedDraftRef : undefined}
                  aria-current={isSelectedDraft ? "true" : undefined}
                  className={`rounded-xl p-4 space-y-2.5 flex flex-col justify-between min-w-0 ${
                    isSelectedDraft
                      ? "border-2 border-primary bg-primary-soft/30"
                      : "draft-dashed bg-canvas"
                  }`}
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectDraft?.(draft.id)}
                        className="min-w-0 flex-1 text-left text-sm font-semibold text-ink break-words hover:text-primary cursor-pointer"
                      >
                        {draft.title}
                      </button>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isSelectedDraft && <StatusPill tone="primary">Terpilih</StatusPill>}
                        <StatusPill tone="draft">{DRAFT_STATUS_LABELS[draft.status]}</StatusPill>
                      </div>
                    </div>

                    {draft.tags.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {draft.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full border border-primary/35 bg-primary-soft px-2 py-0.5 text-[11px] font-semibold text-ink-teal"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}

                    <p className="text-xs text-muted">
                      Prioritas {PRIORITY_LABELS[draft.priority]}
                      {draft.estimate_minutes ? ` · ${draft.estimate_minutes}m` : ""}
                    </p>
                    {draft.deadline && (
                      <p className="tabular-time text-xs text-ink-coral">
                        Target: {formatDateTimeInZone(draft.deadline, timezone)}
                      </p>
                    )}
                    {draft.notes && !isEditingThisDraft && (
                      <p className="text-xs text-muted line-clamp-2 break-words">{draft.notes}</p>
                    )}
                  </div>

                  {isEditingThisDraft ? (
                    <form
                      onSubmit={(e) => void handleSaveDraft(e, draft)}
                      aria-label="Ubah draft kegiatan"
                      className="space-y-2.5 border-t border-border pt-3"
                    >
                      <div>
                        <label htmlFor={`draft-title-${draft.id}`} className={LABEL_CLASSES}>
                          Judul draft
                        </label>
                        <input
                          id={`draft-title-${draft.id}`}
                          className={INPUT_CLASSES}
                          value={draftEditTitle}
                          onChange={(e) => setDraftEditTitle(e.target.value)}
                          maxLength={240}
                          required
                          disabled={savingDraft}
                        />
                      </div>

                      <TagInput
                        id={`draft-tags-${draft.id}`}
                        label="Tag"
                        tags={draftEditTags}
                        onChange={setDraftEditTags}
                        availableTags={tagFilterOptions}
                        disabled={savingDraft}
                      />

                      <div className="grid gap-2 sm:grid-cols-2">
                        <div>
                          <label htmlFor={`draft-estimate-${draft.id}`} className={LABEL_CLASSES}>
                            Estimasi (menit)
                          </label>
                          <input
                            id={`draft-estimate-${draft.id}`}
                            type="number"
                            min={5}
                            max={1440}
                            className={INPUT_CLASSES}
                            value={draftEditEstimate}
                            onChange={(e) => setDraftEditEstimate(e.target.value)}
                            disabled={savingDraft}
                          />
                        </div>
                        <div>
                          <label htmlFor={`draft-deadline-${draft.id}`} className={LABEL_CLASSES}>
                            Target / Deadline ({timezone})
                          </label>
                          <input
                            id={`draft-deadline-${draft.id}`}
                            type="datetime-local"
                            className={INPUT_CLASSES}
                            value={draftEditDeadline}
                            onChange={(e) => setDraftEditDeadline(e.target.value)}
                            disabled={savingDraft}
                          />
                        </div>
                      </div>
                      <div>
                        <label htmlFor={`draft-priority-${draft.id}`} className={LABEL_CLASSES}>
                          Prioritas
                        </label>
                        <select
                          id={`draft-priority-${draft.id}`}
                          className={INPUT_CLASSES}
                          value={draftEditPriority}
                          onChange={(e) => setDraftEditPriority(e.target.value as Priority)}
                          disabled={savingDraft}
                        >
                          {(Object.keys(PRIORITY_LABELS) as Priority[]).map((p) => (
                            <option key={p} value={p}>
                              {PRIORITY_LABELS[p]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor={`draft-notes-${draft.id}`} className={LABEL_CLASSES}>
                          Catatan
                        </label>
                        <textarea
                          id={`draft-notes-${draft.id}`}
                          rows={2}
                          className={INPUT_CLASSES}
                          value={draftEditNotes}
                          onChange={(e) => setDraftEditNotes(e.target.value)}
                          disabled={savingDraft}
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button type="submit" variant="primary" size="sm" loading={savingDraft}>
                          Simpan Draft
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setEditingDraftId(null)}
                          disabled={savingDraft}
                        >
                          Batal
                        </Button>
                      </div>
                    </form>
                  ) : (
                    canMutate && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant="primary"
                            size="sm"
                            loading={stagingDraftId === draft.id}
                            onClick={() => void handleStageDraft(draft)}
                          >
                            Jadikan Kegiatan
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => startEditingDraft(draft)}
                          >
                            <EditIcon size={13} />
                            <span>Edit Draft</span>
                          </Button>
                        </div>
                        <Button
                          variant="danger-outline"
                          size="sm"
                          onClick={() => setDiscardTarget(draft)}
                        >
                          <TrashIcon size={13} />
                          <span>Buang Draft</span>
                        </Button>
                      </div>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Filter Bar */}
      <section
        aria-label="Filter daftar tugas"
        className="rounded-xl border border-border bg-surface p-3.5 sm:p-4 flex flex-wrap items-end justify-between gap-3"
      >
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 flex-1 min-w-[240px]">
          <div>
            <label htmlFor="tasks-filter-tag" className="block text-xs font-semibold text-ink mb-1">
              Tag
            </label>
            <select
              id="tasks-filter-tag"
              value={taskTagFilter}
              onChange={(e) => onTaskTagFilterChange(e.target.value)}
              className={INPUT_CLASSES}
            >
              <option value="all">Semua Tag</option>
              {tagFilterOptions.map((item) => (
                <option key={item.tag} value={item.tag}>
                  #{item.tag} ({item.count})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="tasks-filter-status"
              className="block text-xs font-semibold text-ink mb-1"
            >
              Status
            </label>
            <select
              id="tasks-filter-status"
              value={taskStatusFilter}
              onChange={(e) => onTaskStatusFilterChange(e.target.value as TaskStatus | "all")}
              className={INPUT_CLASSES}
            >
              <option value="all">Semua Status</option>
              {(Object.keys(TASK_STATUS_LABELS) as TaskStatus[]).map((status) => (
                <option key={status} value={status}>
                  {TASK_STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-2 sm:col-span-1">
            <label
              htmlFor="tasks-filter-deadline"
              className="block text-xs font-semibold text-ink mb-1"
            >
              Target / Deadline
            </label>
            <select
              id="tasks-filter-deadline"
              value={deadlineFilter}
              onChange={(e) => setDeadlineFilter(e.target.value as DeadlineFilter)}
              className={INPUT_CLASSES}
            >
              <option value="all">Semua Target</option>
              <option value="with_deadline">Memiliki Deadline</option>
              <option value="without_deadline">Tanpa Deadline</option>
              <option value="next_7_days">7 Hari Ke Depan</option>
            </select>
          </div>
        </div>

        <Button variant="primary" onClick={onOpenComposer} className="w-full sm:w-auto">
          <PlusIcon size={16} />
          <span>Tambah Kegiatan</span>
        </Button>
      </section>

      {/* Main Split: Task List + Detail Panel */}
      <div className="grid gap-6 lg:grid-cols-[1fr_400px]">
        {/* Task List */}
        <section className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-ink">
              Daftar Kegiatan ({filteredTasks.length})
            </h2>
          </div>

          {tasksLoading ? (
            <LoadingSkeleton rows={3} embedded />
          ) : filteredTasks.length === 0 ? (
            <EmptyState
              embedded
              icon={<DraftsIcon size={20} />}
              title={tasks.length === 0 ? "Belum ada kegiatan" : "Tidak ada kegiatan yang cocok"}
              description={
                tasks.length === 0
                  ? "Tambahkan kegiatan pertama untuk mulai mengelola backlog dan menyusun rencana persiapan."
                  : "Coba ubah filter Tag, status, atau deadline untuk melihat kegiatan lain."
              }
              action={
                tasks.length === 0 ? (
                  <Button variant="primary" size="sm" onClick={onOpenComposer}>
                    <PlusIcon size={15} />
                    <span>Tambah Kegiatan</span>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="space-y-2.5">
              {filteredTasks.map((task) => {
                const isSelected = selectedTask?.id === task.id;
                return (
                  <li key={task.id} className="flex items-stretch gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedTaskId(task.id)}
                      aria-current={isSelected ? "true" : undefined}
                      className={`min-w-0 flex-1 rounded-xl p-4 text-left transition-colors cursor-pointer space-y-2 ${
                        isSelected
                          ? "border border-primary bg-primary-soft/50"
                          : "border border-border bg-canvas hover:bg-sand/60"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="text-sm font-semibold text-ink break-words flex-1 min-w-0">
                          {task.title}
                        </p>
                        <StatusPill
                          tone={STATUS_PILL_TONE[task.status]}
                          icon={
                            task.status === "scheduled" || task.status === "completed" ? (
                              <CheckCircleIcon size={12} />
                            ) : (
                              <ClockIcon size={12} />
                            )
                          }
                        >
                          {TASK_STATUS_LABELS[task.status]}
                        </StatusPill>
                      </div>

                      {task.tags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {task.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-full border border-primary/35 bg-primary-soft px-2 py-0.5 text-[11px] font-semibold text-ink-teal"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                        <span>Prioritas {PRIORITY_LABELS[task.priority]}</span>
                        {task.estimate_minutes && (
                          <span className="tabular-time">· {task.estimate_minutes}m</span>
                        )}
                        <span className="tabular-time">· Progres {task.progress}%</span>
                      </div>

                      {task.deadline && (
                        <p className="tabular-time inline-flex items-center gap-1 text-xs font-medium text-ink-coral">
                          <FlagIcon size={12} />
                          <span>Target: {formatDateTimeInZone(task.deadline, timezone)}</span>
                        </p>
                      )}
                    </button>
                    {task.status === "completed" ? (
                      <span
                        aria-label="Kegiatan selesai"
                        className="flex w-10 shrink-0 items-center justify-center rounded-xl border border-sage bg-sage-soft text-ink-sage"
                      >
                        <CheckCircleIcon size={18} />
                      </span>
                    ) : task.status !== "archived" ? (
                      <button
                        type="button"
                        aria-label={`Tandai selesai ${task.title}`}
                        title="Tandai selesai"
                        onClick={() =>
                          setConfirmingTaskAction({ action: "complete", task })
                        }
                        disabled={mutatingTask}
                        className="flex w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-muted transition-colors hover:border-sage hover:bg-sage-soft hover:text-ink-sage disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircleIcon size={18} />
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          {tasksHasMore && (
            <div className="pt-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void onLoadMoreTasks()}
                loading={loadingMoreTasks}
              >
                Muat Lebih Banyak
              </Button>
            </div>
          )}
        </section>

        {/* Detail Panel */}
        <aside
          aria-label="Detail kegiatan dan langkah persiapan"
          className="rounded-xl border border-border bg-surface p-5 h-fit space-y-4 min-w-0"
        >
          <h2 className="text-base font-semibold text-ink">Detail Kegiatan</h2>

          {!selectedTask ? (
            <div className="rounded-xl bg-sand p-4 text-xs leading-5 text-muted">
              Pilih salah satu kegiatan di sebelah kiri untuk melihat detail, progres, dan langkah
              persiapannya.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusPill tone={STATUS_PILL_TONE[selectedTask.status]}>
                    {TASK_STATUS_LABELS[selectedTask.status]}
                  </StatusPill>
                  {selectedTask.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-primary/35 bg-primary-soft px-2.5 py-0.5 text-xs font-semibold text-ink-teal"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
                <h3 className="text-base font-semibold text-ink break-words">
                  {selectedTask.title}
                </h3>
                {selectedTask.deadline ? (
                  <StatusPill tone="coral" icon={<FlagIcon size={12} />}>
                    Target: {formatDateTimeInZone(selectedTask.deadline, timezone)}
                  </StatusPill>
                ) : (
                  <p className="text-xs text-muted">Belum memiliki target / deadline.</p>
                )}
              </div>

              {editingTaskId === selectedTask.id ? (
                <form
                  onSubmit={(event) => void handleSaveTask(event)}
                  aria-label="Ubah kegiatan"
                  className="space-y-3 rounded-xl border border-border p-3.5"
                >
                  <div>
                    <label htmlFor="task-edit-title" className={LABEL_CLASSES}>
                      Judul kegiatan
                    </label>
                    <input
                      id="task-edit-title"
                      className={INPUT_CLASSES}
                      value={editTitle}
                      onChange={(event) => setEditTitle(event.target.value)}
                      maxLength={240}
                      required
                      disabled={savingTask}
                    />
                  </div>

                  <TagInput
                    id="task-edit-tags"
                    label="Tag"
                    tags={editTags}
                    onChange={setEditTags}
                    availableTags={tagFilterOptions}
                    disabled={savingTask}
                  />

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="task-edit-priority" className={LABEL_CLASSES}>
                        Prioritas
                      </label>
                      <select
                        id="task-edit-priority"
                        className={INPUT_CLASSES}
                        value={editPriority}
                        onChange={(event) => setEditPriority(event.target.value as Priority)}
                        disabled={savingTask}
                      >
                        {(Object.keys(PRIORITY_LABELS) as Priority[]).map((priority) => (
                          <option key={priority} value={priority}>
                            {PRIORITY_LABELS[priority]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="task-edit-estimate" className={LABEL_CLASSES}>
                        Estimasi durasi (menit)
                      </label>
                      <input
                        id="task-edit-estimate"
                        type="number"
                        min={5}
                        max={1440}
                        className={INPUT_CLASSES}
                        value={editEstimate}
                        onChange={(event) => setEditEstimate(event.target.value)}
                        disabled={savingTask}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="task-edit-deadline" className={LABEL_CLASSES}>
                      Target / Deadline ({timezone})
                    </label>
                    <input
                      id="task-edit-deadline"
                      type="datetime-local"
                      className={INPUT_CLASSES}
                      value={editDeadline}
                      onChange={(event) => setEditDeadline(event.target.value)}
                      disabled={savingTask}
                    />
                  </div>

                  <div>
                    <label htmlFor="task-edit-notes" className={LABEL_CLASSES}>
                      Catatan
                    </label>
                    <textarea
                      id="task-edit-notes"
                      className={INPUT_CLASSES}
                      rows={3}
                      maxLength={4000}
                      value={editNotes}
                      onChange={(event) => setEditNotes(event.target.value)}
                      disabled={savingTask}
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" variant="primary" size="sm" loading={savingTask}>
                      Simpan Perubahan
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setEditingTaskId(null)}
                      disabled={savingTask}
                    >
                      Batal
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="space-y-2">
                  {selectedTask.status !== "completed" && selectedTask.status !== "archived" && (
                    <Button
                      variant="primary"
                      className="w-full"
                      onClick={() => onOpenPlanPreview(selectedTask)}
                    >
                      <LayersIcon size={15} />
                      <span>Planning Plan &amp; Pratinjau</span>
                    </Button>
                  )}

                  {selectedTask.status !== "archived" && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {selectedTask.status !== "completed" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => startEditingTask(selectedTask)}
                          disabled={mutatingTask}
                          className="px-2.5"
                        >
                          Ubah Kegiatan
                        </Button>
                      )}
                      {selectedTask.status !== "completed" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            setConfirmingTaskAction({ action: "complete", task: selectedTask })
                          }
                          disabled={mutatingTask}
                          className="px-2.5"
                        >
                          Selesaikan
                        </Button>
                      )}
                      <Button
                        variant="danger-outline"
                        size="sm"
                        onClick={() =>
                          setConfirmingTaskAction({ action: "archive", task: selectedTask })
                        }
                        disabled={mutatingTask}
                        className="px-2.5"
                      >
                        Arsipkan
                      </Button>
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-xl bg-sand p-3.5 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted">Prioritas</span>
                  <span className="font-semibold text-ink">
                    {PRIORITY_LABELS[selectedTask.priority]}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Estimasi durasi</span>
                  <span className="tabular-time font-semibold text-ink">
                    {selectedTask.estimate_minutes
                      ? `${selectedTask.estimate_minutes} menit`
                      : "Belum diisi"}
                  </span>
                </div>
                <div className="space-y-1 pt-1">
                  <div className="flex justify-between">
                    <span className="text-muted">Progres</span>
                    <span className="tabular-time font-semibold text-ink">
                      {selectedTask.progress}%
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
                    <div
                      className="h-full rounded-full bg-sage"
                      style={{ width: `${selectedTask.progress}%` }}
                    />
                  </div>
                </div>
              </div>

              {selectedTask.notes && (
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-ink">Catatan</p>
                  <p className="text-xs leading-5 text-muted whitespace-pre-wrap break-words">
                    {selectedTask.notes}
                  </p>
                </div>
              )}

              {/* Preparation Steps & Scheduled Sessions */}
              <div className="space-y-2 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-ink">
                    Langkah Persiapan ({selectedTaskSteps.length})
                  </h4>
                </div>

                {selectedTaskSteps.length === 0 ? (
                  <p className="text-xs leading-5 text-muted">
                    Belum ada langkah persiapan yang disetujui untuk kegiatan ini. Buka Planning Plan &amp;
                    Pratinjau untuk menyusun langkah dan meninjau jadwalnya.
                  </p>
                ) : (
                  <ol className="space-y-1.5">
                    {selectedTaskSteps.map((step) => (
                      <li key={step.id} className="rounded-lg bg-sand px-3 py-2 text-xs">
                        <p className="font-semibold text-ink">
                          {step.order}. {step.title}
                        </p>
                        <p className="tabular-time text-muted">
                          {step.estimated_minutes} menit
                        </p>
                      </li>
                    ))}
                  </ol>
                )}

                {selectedTaskSessions.length > 0 && (
                  <div className="space-y-1.5 pt-2">
                    <p className="text-xs font-semibold text-ink">
                      Sesi Terjadwal di Rencana Aktif ({selectedTaskSessions.length})
                    </p>
                    <ul className="space-y-1.5">
                      {selectedTaskSessions.map((session) => (
                        <li
                          key={session.id}
                          className="rounded-lg border border-primary bg-primary-soft px-3 py-2 text-xs text-ink-teal"
                        >
                          <p className="font-semibold">{session.title}</p>
                          <p className="tabular-time">
                            {formatDateTimeInZone(session.start_at, timezone)} –{" "}
                            {formatTimeInZone(session.end_at, timezone)} ({session.duration_minutes}
                            m)
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>

      <ConfirmDialog
        open={discardTarget !== null}
        title="Buang draft kegiatan ini?"
        description={
          discardTarget
            ? `Draft "${discardTarget.title}" akan ditandai dibuang dan tidak lagi muncul di daftar draft aktif.`
            : ""
        }
        impactNote="Rencana aktif dan kegiatan yang sudah terdaftar tidak akan berubah."
        confirmLabel="Ya, Buang Draft"
        destructive
        loading={discarding}
        onConfirm={() => void handleConfirmDiscard()}
        onCancel={() => setDiscardTarget(null)}
      />
      <ConfirmDialog
        open={confirmingTaskAction !== null}
        title={
          confirmingTaskAction?.action === "archive"
            ? "Arsipkan kegiatan ini?"
            : "Selesaikan kegiatan ini?"
        }
        description={
          confirmingTaskAction
            ? confirmingTaskAction.action === "archive"
              ? `Kegiatan "${confirmingTaskAction.task.title}" akan dipindahkan ke arsip dan riwayatnya tetap tersimpan.`
              : `Kegiatan "${confirmingTaskAction.task.title}" akan ditandai selesai.`
            : ""
        }
        impactNote={
          confirmingTaskAction?.action === "archive"
            ? "Reminder aktif untuk kegiatan ini dibatalkan. Rencana dan riwayat tidak dihapus."
            : "Status kegiatan berubah menjadi Selesai. Outcome dan langkah persiapan dicatat terpisah dan tidak berubah otomatis."
        }
        confirmLabel={
          confirmingTaskAction?.action === "archive" ? "Ya, Arsipkan" : "Ya, Selesaikan"
        }
        destructive={confirmingTaskAction?.action === "archive"}
        loading={mutatingTask}
        onConfirm={() => void handleConfirmTaskAction()}
        onCancel={() => setConfirmingTaskAction(null)}
      />
    </div>
  );
}
