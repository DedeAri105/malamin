import { useEffect, useMemo, useRef, useState } from "react";
import type {
  PlanRevision,
  TagSummary,
  Task,
  TaskDraft,
  TaskDraftStatus,
  TaskStatus
} from "@malamin/core";
import { api, ApiError } from "../api/client";
import {
  AssistantIcon,
  CheckCircleIcon,
  ClockIcon,
  DraftsIcon,
  FlagIcon,
  LayersIcon,
  TrashIcon
} from "../components/Icons";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  INPUT_CLASSES,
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
import { formatDateTimeInZone, formatTimeInZone } from "../utils/time";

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
  onPlanWithAi?: (prefillText?: string) => void;
  onStartFocus?: (taskId: string) => void;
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
  onOpenPlanPreview,
  onPlanWithAi,
  onStartFocus
}: TasksScreenProps) {
  const [deadlineFilter, setDeadlineFilter] = useState<DeadlineFilter>("all");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [stagingDraftId, setStagingDraftId] = useState<string | null>(null);
  const [discardTarget, setDiscardTarget] = useState<TaskDraft | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const selectedDraftRef = useRef<HTMLLIElement | null>(null);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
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
      if (
        taskStatusFilter === "all" &&
        (task.status === "completed" || task.status === "archived")
      )
        return false;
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
    return filteredTasks.find((t) => t.id === selectedTaskId) ?? filteredTasks[0] ?? null;
  }, [selectedTaskId, filteredTasks]);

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

  const sessionsByStepId = useMemo(() => {
    const map = new Map<string, (typeof selectedTaskSessions)[number][]>();
    for (const session of selectedTaskSessions) {
      if (!session.preparation_step_id) continue;
      const list = map.get(session.preparation_step_id) ?? [];
      list.push(session);
      map.set(session.preparation_step_id, list);
    }
    return map;
  }, [selectedTaskSessions]);

  const selectedTaskIsReadOnly =
    selectedTask?.status === "completed" || selectedTask?.status === "archived";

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
      {activeDrafts.length > 0 && (
        <details
          aria-label="Kotak masuk draft kegiatan"
          className="rounded-xl border border-border bg-surface p-4 sm:p-5"
        >
          <summary className="cursor-pointer text-base font-semibold text-ink">
            Kotak Masuk Draft ({activeDrafts.length})
          </summary>
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted">
                Draft disimpan sementara sebelum dijadikan kegiatan terdaftar. Membuang draft
                memerlukan konfirmasi.
              </p>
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
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {activeDrafts.map((draft) => {
                  const canMutate = draft.status !== "staged" && draft.status !== "discarded";
                  const isSelectedDraft = selectedDraftId === draft.id;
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
                          <StatusPill tone="draft">{DRAFT_STATUS_LABELS[draft.status]}</StatusPill>
                        </div>
                        {draft.deadline && (
                          <p className="tabular-time text-xs text-ink-coral">
                            Target: {formatDateTimeInZone(draft.deadline, timezone)}
                          </p>
                        )}
                      </div>

                      {canMutate && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <Button
                            variant="primary"
                            size="sm"
                            loading={stagingDraftId === draft.id}
                            onClick={() => void handleStageDraft(draft)}
                          >
                            Jadikan Kegiatan
                          </Button>
                          <Button
                            variant="danger-outline"
                            size="sm"
                            onClick={() => setDiscardTarget(draft)}
                          >
                            <TrashIcon size={13} />
                            <span>Buang Draft</span>
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </details>
      )}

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

        <Button
          variant="primary"
          onClick={() => (onPlanWithAi ? onPlanWithAi() : onOpenComposer())}
          className="w-full sm:w-auto"
        >
          <AssistantIcon size={16} />
          <span>Rencanakan dengan AI</span>
        </Button>
      </section>

      {/* Main Split: Task List + Detail Panel */}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_400px]">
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
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => (onPlanWithAi ? onPlanWithAi() : onOpenComposer())}
                  >
                    <AssistantIcon size={15} />
                    <span>Rencanakan dengan AI</span>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="max-h-[70vh] space-y-2.5 overflow-y-auto pr-1">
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

              {selectedTask.status === "archived" && (
                <p className="rounded-xl bg-sand p-3 text-xs leading-5 text-muted">
                  Kegiatan ini sudah diarsipkan.
                </p>
              )}

              {!selectedTaskIsReadOnly && (
                <div className="flex flex-wrap items-center gap-2">
                  {onStartFocus && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => onStartFocus(selectedTask.id)}
                    >
                      Mulai Fokus
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      onPlanWithAi
                        ? onPlanWithAi(`Atur ulang rencana untuk: ${selectedTask.title}`)
                        : onOpenPlanPreview(selectedTask)
                    }
                  >
                    <AssistantIcon size={15} />
                    <span>Atur ulang dengan AI</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onOpenPlanPreview(selectedTask)}
                  >
                    <LayersIcon size={15} />
                    <span>Planning Plan &amp; Pratinjau</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setConfirmingTaskAction({ action: "complete", task: selectedTask })
                    }
                    disabled={mutatingTask}
                  >
                    Selesaikan
                  </Button>
                  <Button
                    variant="danger-outline"
                    size="sm"
                    onClick={() =>
                      setConfirmingTaskAction({ action: "archive", task: selectedTask })
                    }
                    disabled={mutatingTask}
                  >
                    Arsipkan
                  </Button>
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

              <div className="space-y-2 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-ink">
                    Langkah Persiapan ({selectedTaskSteps.length})
                  </h4>
                </div>

                {selectedTaskSteps.length === 0 ? (
                  <p className="text-xs leading-5 text-muted">
                    {selectedTaskIsReadOnly
                      ? "Belum ada langkah persiapan untuk kegiatan ini."
                      : selectedTaskSessions.length > 0
                        ? "Langkah persiapan belum tercatat untuk kegiatan ini. Blok terjadwal dari strategi tetap tampil di bawah."
                        : "Belum ada langkah persiapan atau blok terjadwal. Ceritakan kebutuhanmu ke Asisten, atau buka Planning Plan untuk menyusunnya."}
                  </p>
                ) : (
                  <ol className="space-y-1.5">
                    {selectedTaskSteps.map((step) => {
                      const stepSessions = sessionsByStepId.get(step.id) ?? [];
                      return (
                        <li
                          key={step.id}
                          className="rounded-lg border border-border bg-canvas px-3 py-2 text-xs"
                        >
                          <div className="flex items-start gap-2">
                            <span className="tabular-time shrink-0 font-semibold text-ink-teal">
                              {step.order}.
                            </span>
                            <div className="min-w-0 space-y-1">
                              <p className="font-semibold text-ink">{step.title}</p>
                              <p className="tabular-time text-muted">
                                {step.estimated_minutes} menit
                              </p>
                              {stepSessions.map((session) => (
                                <p key={session.id} className="tabular-time text-ink-teal">
                                  {formatDateTimeInZone(session.start_at, timezone)} –{" "}
                                  {formatTimeInZone(session.end_at, timezone)} (
                                  {session.duration_minutes}m)
                                </p>
                              ))}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>

              {selectedTask.notes && (
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-ink">Catatan</p>
                  <p className="text-xs leading-5 text-muted whitespace-pre-wrap break-words">
                    {selectedTask.notes}
                  </p>
                </div>
              )}

              {selectedTaskSessions.length > 0 && (
                <div className="space-y-1.5 border-t border-border pt-3">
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
