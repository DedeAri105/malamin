import { useState, type FormEvent } from "react";
import type {
  Area,
  Energy,
  Priority,
  Task,
  TaskDraft,
  TaskDraftStatus,
  TaskStatus
} from "@malamin/core";
import { api, ApiError } from "../api/client";
import {
  AlertIcon,
  CheckCircleIcon,
  DraftsIcon,
  EditIcon,
  FlagIcon,
  PlusIcon,
  RefreshIcon
} from "../components/Icons";
import {
  Button,
  EmptyState,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  LoadingSkeleton,
  StatusPill,
  SuccessBanner
} from "../components/ui";
import {
  DRAFT_STATUS_LABELS,
  ENERGY_LABELS,
  getFieldLabel,
  PRIORITY_LABELS,
  TASK_STATUS_LABELS
} from "../utils/labels";
import {
  formatDateTimeInZone,
  localDateTimeToUtcIso,
  utcIsoToLocalDateTimeInput
} from "../utils/time";

export interface DraftsTasksScreenProps {
  timezone: string;
  areas: Area[];
  drafts: TaskDraft[];
  draftsLoading: boolean;
  draftsHasMore: boolean;
  loadingMoreDrafts: boolean;
  draftStatusFilter: TaskDraftStatus | "all";
  onDraftStatusFilterChange: (status: TaskDraftStatus | "all") => void;
  onLoadMoreDrafts: () => Promise<void>;
  onRefreshDrafts: () => Promise<void>;
  onDraftUpserted: (draft: TaskDraft) => void;
  tasks: Task[];
  tasksLoading: boolean;
  tasksHasMore: boolean;
  loadingMoreTasks: boolean;
  taskAreaFilter: string;
  taskStatusFilter: TaskStatus | "all";
  onTaskAreaFilterChange: (areaId: string) => void;
  onTaskStatusFilterChange: (status: TaskStatus | "all") => void;
  onLoadMoreTasks: () => Promise<void>;
  onRefreshTasks: () => Promise<void>;
  onTaskStaged: (task: Task, draftId: string) => Promise<void>;
}

export function DraftsTasksScreen({
  timezone,
  areas,
  drafts,
  draftsLoading,
  draftsHasMore,
  loadingMoreDrafts,
  draftStatusFilter,
  onDraftStatusFilterChange,
  onLoadMoreDrafts,
  onRefreshDrafts,
  onDraftUpserted,
  tasks,
  tasksLoading,
  tasksHasMore,
  loadingMoreTasks,
  taskAreaFilter,
  taskStatusFilter,
  onTaskAreaFilterChange,
  onTaskStatusFilterChange,
  onLoadMoreTasks,
  onRefreshTasks,
  onTaskStaged
}: DraftsTasksScreenProps) {
  const activeAreas = areas.filter((a) => a.status === "active");
  const defaultArea = activeAreas.find((a) => a.is_default) ?? activeAreas[0] ?? null;

  // Create draft form
  const [title, setTitle] = useState("");
  const [areaId, setAreaId] = useState<string>(defaultArea?.id ?? "");
  const [deadlineLocal, setDeadlineLocal] = useState("");
  const [estimateMinutes, setEstimateMinutes] = useState("");
  const [progress, setProgress] = useState("0");
  const [priority, setPriority] = useState<Priority>("medium");
  const [energy, setEnergy] = useState<Energy>("medium");
  const [notes, setNotes] = useState("");
  const [creating, setCreating] = useState(false);

  // Load existing draft by ID
  const [lookupDraftId, setLookupDraftId] = useState("");
  const [lookingUp, setLookingUp] = useState(false);

  // Edit draft state
  const [editingDraft, setEditingDraft] = useState<TaskDraft | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editAreaId, setEditAreaId] = useState("");
  const [editDeadlineLocal, setEditDeadlineLocal] = useState("");
  const [editEstimate, setEditEstimate] = useState("");
  const [editProgress, setEditProgress] = useState("0");
  const [editPriority, setEditPriority] = useState<Priority>("medium");
  const [editEnergy, setEditEnergy] = useState<Energy>("medium");
  const [editNotes, setEditNotes] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Staging state
  const [stagingId, setStagingId] = useState<string | null>(null);

  // Task detail
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);

  const [error, setError] = useState<ApiError | string | null>(null);
  const [errorRetryScope, setErrorRetryScope] = useState<"none" | "drafts" | "tasks">("none");
  const [success, setSuccess] = useState<string | null>(null);

  const setDraftError = (err: unknown, fallbackMessage: string) => {
    if (err instanceof ApiError) {
      setError(err);
      const isConflict =
        err.code === "SYNC_CONFLICT" || err.code === "CONTEXT_VERSION_CONFLICT";
      setErrorRetryScope(isConflict ? "drafts" : "none");
      return;
    }
    setError(fallbackMessage);
    setErrorRetryScope("none");
  };

  const clearError = () => {
    setError(null);
    setErrorRetryScope("none");
  };

  const handleCreateDraft = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Judul kegiatan wajib diisi untuk menyimpan draft.");
      return;
    }

    let deadlineUtc: string | null = null;
    if (deadlineLocal.trim()) {
      deadlineUtc = localDateTimeToUtcIso(deadlineLocal, timezone);
      if (!deadlineUtc) {
        setError("Format tanggal/jam deadline tidak valid.");
        return;
      }
    }

    let estimateNum: number | null = null;
    if (estimateMinutes.trim()) {
      const parsed = Number(estimateMinutes);
      if (!Number.isInteger(parsed) || parsed < 5 || parsed > 1440) {
        setError("Estimasi durasi harus antara 5 sampai 1440 menit.");
        return;
      }
      estimateNum = parsed;
    }

    const progressNum = Number(progress);
    if (!Number.isInteger(progressNum) || progressNum < 0 || progressNum > 100) {
      setError("Progres harus angka antara 0 sampai 100.");
      return;
    }

    setCreating(true);
    try {
      const draft = await api.createTaskDraft({
        title: trimmedTitle,
        area_id: areaId || null,
        deadline: deadlineUtc,
        estimate_minutes: estimateNum,
        progress: progressNum,
        priority,
        energy_requirement: energy,
        notes: notes.trim(),
        source: "manual"
      });
      onDraftUpserted(draft);
      setTitle("");
      setDeadlineLocal("");
      setEstimateMinutes("");
      setProgress("0");
      setNotes("");
      setSuccess(
        `Draft "${draft.title}" disimpan sebagai draft. Belum dijadwalkan dan belum mengubah rencana aktif.`
      );
    } catch (err) {
      setDraftError(err, "Gagal menyimpan draft kegiatan.");
    } finally {
      setCreating(false);
    }
  };

  const handleLookupDraft = async (event: FormEvent) => {
    event.preventDefault();
    const id = lookupDraftId.trim();
    if (!id) return;
    clearError();
    setSuccess(null);
    setLookingUp(true);
    try {
      const draft = await api.getTaskDraft(id);
      onDraftUpserted(draft);
      setLookupDraftId("");
      setSuccess(`Draft "${draft.title}" berhasil dimuat dari server.`);
    } catch (err) {
      setDraftError(err, "Draft dengan ID tersebut tidak ditemukan.");
    } finally {
      setLookingUp(false);
    }
  };

  const openEditDraft = (draft: TaskDraft) => {
    setError(null);
    setSuccess(null);
    setEditingDraft(draft);
    setEditTitle(draft.title);
    setEditAreaId(draft.area_id ?? "");
    setEditDeadlineLocal(utcIsoToLocalDateTimeInput(draft.deadline, timezone));
    setEditEstimate(draft.estimate_minutes !== null ? String(draft.estimate_minutes) : "");
    setEditProgress(String(draft.progress));
    setEditPriority(draft.priority);
    setEditEnergy(draft.energy_requirement);
    setEditNotes(draft.notes);
  };

  const handleSaveEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingDraft) return;
    setError(null);
    setSuccess(null);

    const trimmedTitle = editTitle.trim();
    if (!trimmedTitle) {
      setError("Judul draft tidak boleh kosong.");
      return;
    }

    let deadlineUtc: string | null = null;
    if (editDeadlineLocal.trim()) {
      deadlineUtc = localDateTimeToUtcIso(editDeadlineLocal, timezone);
      if (!deadlineUtc) {
        setError("Format tanggal/jam deadline tidak valid.");
        return;
      }
    }

    let estimateNum: number | null = null;
    if (editEstimate.trim()) {
      const parsed = Number(editEstimate);
      if (!Number.isInteger(parsed) || parsed < 5 || parsed > 1440) {
        setError("Estimasi durasi harus antara 5 sampai 1440 menit.");
        return;
      }
      estimateNum = parsed;
    }

    const progressNum = Number(editProgress);
    if (!Number.isInteger(progressNum) || progressNum < 0 || progressNum > 100) {
      setError("Progres harus angka antara 0 sampai 100.");
      return;
    }

    setSavingEdit(true);
    try {
      const updated = await api.updateTaskDraft(editingDraft.id, editingDraft.version, {
        title: trimmedTitle,
        area_id: editAreaId || null,
        deadline: deadlineUtc,
        estimate_minutes: estimateNum,
        progress: progressNum,
        priority: editPriority,
        energy_requirement: editEnergy,
        notes: editNotes.trim()
      });
      onDraftUpserted(updated);
      setEditingDraft(null);
      setSuccess(`Perubahan pada draft "${updated.title}" tersimpan.`);
    } catch (err) {
      setDraftError(err, "Gagal menyimpan perubahan draft.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleStageDraft = async (draft: TaskDraft) => {
    clearError();
    setSuccess(null);
    setStagingId(draft.id);
    try {
      const task = await api.stageTaskDraft(draft.id, draft.version);
      onDraftUpserted({ ...draft, status: "staged" });
      await onTaskStaged(task, draft.id);
      setSuccess(
        `Draft "${task.title}" berhasil dijadikan kegiatan terdaftar (status: Belum Dijadwalkan).`
      );
    } catch (err) {
      setDraftError(err, "Gagal menjadikan draft sebagai kegiatan.");
    } finally {
      setStagingId(null);
    }
  };

  const handleInspectTask = async (taskId: string) => {
    clearError();
    setLoadingDetailId(taskId);
    try {
      const fresh = await api.getTask(taskId);
      setSelectedTask(fresh);
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal memuat detail kegiatan.");
      setErrorRetryScope("tasks");
    } finally {
      setLoadingDetailId(null);
    }
  };

  const filteredDrafts = drafts.filter((draft) =>
    draftStatusFilter === "all" ? true : draft.status === draftStatusFilter
  );

  const filteredTasks = tasks.filter((task) => {
    if (taskAreaFilter !== "all" && task.area_id !== taskAreaFilter) return false;
    if (taskStatusFilter !== "all" && task.status !== taskStatusFilter) return false;
    return true;
  });

  const getAreaName = (id: string | null) => {
    if (!id) return "Belum dipilih";
    return areas.find((a) => a.id === id)?.display_name ?? id;
  };

  const retryHandler =
    errorRetryScope === "drafts"
      ? () => void onRefreshDrafts()
      : errorRetryScope === "tasks"
        ? () => void onRefreshTasks()
        : undefined;

  const retryLabel =
    errorRetryScope === "drafts"
      ? "Muat Ulang Draft"
      : errorRetryScope === "tasks"
        ? "Muat Ulang Kegiatan"
        : undefined;

  return (
    <div className="space-y-6">
      <ErrorBanner
        error={error}
        onRetry={retryHandler}
        retryLabel={retryLabel}
        onDismiss={clearError}
      />
      <SuccessBanner message={success} onDismiss={() => setSuccess(null)} />

      {/* Top row: Manual Draft Form + Session Drafts */}
      <div className="grid gap-6 lg:grid-cols-[400px_1fr]">
        {/* Structured Manual Draft Form */}
        <section className="rounded-xl border border-border bg-surface p-5 h-fit">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-ink">Buat Draft Manual</h2>
              <p className="mt-1 text-xs leading-5 text-muted">
                Simpan kegiatan sebagai draft terlebih dahulu. Menyimpan draft tidak menjadwalkan
                sesi dan tidak mengubah rencana aktif.
              </p>
            </div>
            <StatusPill tone="draft">Draft</StatusPill>
          </div>

          <form onSubmit={handleCreateDraft} className="mt-4 space-y-3.5" noValidate>
            <div>
              <label htmlFor="draft-title" className={LABEL_CLASSES}>
                Judul kegiatan
              </label>
              <input
                id="draft-title"
                type="text"
                maxLength={240}
                required
                disabled={creating}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Contoh: Presentasi Etika Profesi bagian studi kasus"
                className={INPUT_CLASSES}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="draft-area" className={LABEL_CLASSES}>
                  Area
                </label>
                <select
                  id="draft-area"
                  disabled={creating}
                  value={areaId}
                  onChange={(e) => setAreaId(e.target.value)}
                  className={INPUT_CLASSES}
                >
                  <option value="">Biarkan kosong (minta konfirmasi)</option>
                  {activeAreas.map((area) => (
                    <option key={area.id} value={area.id}>
                      {area.display_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="draft-estimate" className={LABEL_CLASSES}>
                  Estimasi durasi (menit)
                </label>
                <input
                  id="draft-estimate"
                  type="number"
                  min={5}
                  max={1440}
                  disabled={creating}
                  value={estimateMinutes}
                  onChange={(e) => setEstimateMinutes(e.target.value)}
                  placeholder="Contoh: 45"
                  className={`${INPUT_CLASSES} tabular-time`}
                />
              </div>
            </div>

            <div>
              <label htmlFor="draft-deadline" className={LABEL_CLASSES}>
                Target / Deadline ({timezone})
              </label>
              <input
                id="draft-deadline"
                type="datetime-local"
                disabled={creating}
                value={deadlineLocal}
                onChange={(e) => setDeadlineLocal(e.target.value)}
                className={`${INPUT_CLASSES} tabular-time`}
              />
              <p className="mt-1 text-xs text-muted">
                Opsional. Dikonversi ke UTC ISO sebelum dikirim ke server.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="draft-priority" className={LABEL_CLASSES}>
                  Prioritas
                </label>
                <select
                  id="draft-priority"
                  disabled={creating}
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as Priority)}
                  className={INPUT_CLASSES}
                >
                  <option value="low">Rendah</option>
                  <option value="medium">Sedang</option>
                  <option value="high">Tinggi</option>
                </select>
              </div>

              <div>
                <label htmlFor="draft-energy" className={LABEL_CLASSES}>
                  Energi
                </label>
                <select
                  id="draft-energy"
                  disabled={creating}
                  value={energy}
                  onChange={(e) => setEnergy(e.target.value as Energy)}
                  className={INPUT_CLASSES}
                >
                  <option value="low">Ringan</option>
                  <option value="medium">Sedang</option>
                  <option value="high">Tinggi</option>
                </select>
              </div>

              <div>
                <label htmlFor="draft-progress" className={LABEL_CLASSES}>
                  Progres (%)
                </label>
                <input
                  id="draft-progress"
                  type="number"
                  min={0}
                  max={100}
                  disabled={creating}
                  value={progress}
                  onChange={(e) => setProgress(e.target.value)}
                  className={`${INPUT_CLASSES} tabular-time`}
                />
              </div>
            </div>

            <div>
              <label htmlFor="draft-notes" className={LABEL_CLASSES}>
                Catatan (opsional)
              </label>
              <textarea
                id="draft-notes"
                rows={3}
                maxLength={4000}
                disabled={creating}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Catatan singkat, referensi, atau konteks yang perlu diingat."
                className={INPUT_CLASSES}
              />
            </div>

            <Button type="submit" variant="primary" loading={creating} className="w-full">
              <PlusIcon size={16} />
              <span>{creating ? "Menyimpan draft..." : "Simpan sebagai Draft"}</span>
            </Button>
          </form>
        </section>

        {/* Persisted Drafts from GET /v1/task-drafts */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-ink">
                Daftar Draft ({filteredDrafts.length})
              </h2>
              <p className="text-xs text-muted">
                Draft tersimpan di server lokal. Kartu bergaris putus menandakan draft yang belum
                dijadikan kegiatan aktif.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter status draft"
                value={draftStatusFilter}
                onChange={(e) =>
                  onDraftStatusFilterChange(e.target.value as TaskDraftStatus | "all")
                }
                className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-ink"
              >
                <option value="all">Semua Status</option>
                {(Object.keys(DRAFT_STATUS_LABELS) as TaskDraftStatus[]).map((status) => (
                  <option key={status} value={status}>
                    {DRAFT_STATUS_LABELS[status]}
                  </option>
                ))}
              </select>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => void onRefreshDrafts()}
                disabled={draftsLoading}
              >
                <RefreshIcon size={14} />
                <span>Segarkan</span>
              </Button>
            </div>
          </div>

          <form onSubmit={handleLookupDraft} className="flex flex-wrap items-center gap-2">
            <label htmlFor="lookup-draft-id" className="sr-only">
              Muat draft berdasarkan ID
            </label>
            <input
              id="lookup-draft-id"
              type="text"
              value={lookupDraftId}
              onChange={(e) => setLookupDraftId(e.target.value)}
              placeholder="Cari draft spesifik via ID..."
              disabled={lookingUp}
              className="w-56 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-muted/80"
            />
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              loading={lookingUp}
              disabled={!lookupDraftId.trim()}
            >
              Muat ID
            </Button>
          </form>

          {draftsLoading ? (
            <LoadingSkeleton rows={3} />
          ) : (
            <div className="space-y-3">
              {filteredDrafts.length === 0 ? (
                <EmptyState
                  icon={<DraftsIcon size={20} />}
                  title="Belum ada draft pada filter ini"
                  description="Isi form di sebelah kiri lalu klik 'Simpan sebagai Draft' untuk membuat draft baru."
                />
              ) : (
                filteredDrafts.map((draft) => {
                  const isEditing = editingDraft?.id === draft.id;
                  const isStaged = draft.status === "staged";
                  const isDiscarded = draft.status === "discarded";
                  const canStage = !isStaged && !isDiscarded;

                return (
                  <article
                    key={draft.id}
                    className={`rounded-xl bg-surface p-4 ${
                      isStaged ? "border border-border" : "draft-dashed"
                    }`}
                  >
                    {isEditing ? (
                      <form onSubmit={handleSaveEdit} className="space-y-3">
                        <div>
                          <label htmlFor={`edit-draft-title-${draft.id}`} className={LABEL_CLASSES}>
                            Judul kegiatan
                          </label>
                          <input
                            id={`edit-draft-title-${draft.id}`}
                            type="text"
                            maxLength={240}
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            disabled={savingEdit}
                            className={INPUT_CLASSES}
                          />
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label htmlFor={`edit-draft-area-${draft.id}`} className={LABEL_CLASSES}>
                              Area
                            </label>
                            <select
                              id={`edit-draft-area-${draft.id}`}
                              value={editAreaId}
                              onChange={(e) => setEditAreaId(e.target.value)}
                              disabled={savingEdit}
                              className={INPUT_CLASSES}
                            >
                              <option value="">Belum dipilih</option>
                              {activeAreas.map((area) => (
                                <option key={area.id} value={area.id}>
                                  {area.display_name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`edit-draft-est-${draft.id}`} className={LABEL_CLASSES}>
                              Estimasi (menit)
                            </label>
                            <input
                              id={`edit-draft-est-${draft.id}`}
                              type="number"
                              min={5}
                              max={1440}
                              value={editEstimate}
                              onChange={(e) => setEditEstimate(e.target.value)}
                              disabled={savingEdit}
                              className={`${INPUT_CLASSES} tabular-time`}
                            />
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label htmlFor={`edit-draft-dl-${draft.id}`} className={LABEL_CLASSES}>
                              Target / Deadline ({timezone})
                            </label>
                            <input
                              id={`edit-draft-dl-${draft.id}`}
                              type="datetime-local"
                              value={editDeadlineLocal}
                              onChange={(e) => setEditDeadlineLocal(e.target.value)}
                              disabled={savingEdit}
                              className={`${INPUT_CLASSES} tabular-time`}
                            />
                          </div>
                          <div>
                            <label htmlFor={`edit-draft-prog-${draft.id}`} className={LABEL_CLASSES}>
                              Progres (%)
                            </label>
                            <input
                              id={`edit-draft-prog-${draft.id}`}
                              type="number"
                              min={0}
                              max={100}
                              value={editProgress}
                              onChange={(e) => setEditProgress(e.target.value)}
                              disabled={savingEdit}
                              className={`${INPUT_CLASSES} tabular-time`}
                            />
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label htmlFor={`edit-draft-prio-${draft.id}`} className={LABEL_CLASSES}>
                              Prioritas
                            </label>
                            <select
                              id={`edit-draft-prio-${draft.id}`}
                              value={editPriority}
                              onChange={(e) => setEditPriority(e.target.value as Priority)}
                              disabled={savingEdit}
                              className={INPUT_CLASSES}
                            >
                              <option value="low">Rendah</option>
                              <option value="medium">Sedang</option>
                              <option value="high">Tinggi</option>
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`edit-draft-en-${draft.id}`} className={LABEL_CLASSES}>
                              Energi
                            </label>
                            <select
                              id={`edit-draft-en-${draft.id}`}
                              value={editEnergy}
                              onChange={(e) => setEditEnergy(e.target.value as Energy)}
                              disabled={savingEdit}
                              className={INPUT_CLASSES}
                            >
                              <option value="low">Ringan</option>
                              <option value="medium">Sedang</option>
                              <option value="high">Tinggi</option>
                            </select>
                          </div>
                        </div>

                        <div>
                          <label htmlFor={`edit-draft-notes-${draft.id}`} className={LABEL_CLASSES}>
                            Catatan
                          </label>
                          <textarea
                            id={`edit-draft-notes-${draft.id}`}
                            rows={2}
                            maxLength={4000}
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            disabled={savingEdit}
                            className={INPUT_CLASSES}
                          />
                        </div>

                        <div className="flex flex-wrap justify-end gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setEditingDraft(null)}
                            disabled={savingEdit}
                          >
                            Batal
                          </Button>
                          <Button type="submit" variant="primary" size="sm" loading={savingEdit}>
                            {savingEdit ? "Menyimpan..." : "Simpan Draft"}
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-base font-semibold text-ink break-words">
                                {draft.title}
                              </h3>
                              <StatusPill
                                tone={
                                  isStaged
                                    ? "sage"
                                    : draft.status === "incomplete"
                                      ? "warning"
                                      : "draft"
                                }
                              >
                                {DRAFT_STATUS_LABELS[draft.status]}
                              </StatusPill>
                            </div>
                            <p className="tabular-time text-xs text-muted">
                              Area: {getAreaName(draft.area_id)} · Prioritas{" "}
                              {PRIORITY_LABELS[draft.priority]} ·{" "}
                              {ENERGY_LABELS[draft.energy_requirement]} · Progres {draft.progress}%
                              {draft.estimate_minutes !== null
                                ? ` · ${draft.estimate_minutes} menit`
                                : ""}
                            </p>
                            {draft.deadline && (
                              <div className="pt-0.5">
                                <StatusPill tone="coral" icon={<FlagIcon size={12} />}>
                                  <span className="tabular-time">
                                    Target: {formatDateTimeInZone(draft.deadline, timezone)}
                                  </span>
                                </StatusPill>
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {!isStaged && !isDiscarded && (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => openEditDraft(draft)}
                              >
                                <EditIcon size={14} />
                                <span>Ubah Draft</span>
                              </Button>
                            )}
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={!canStage}
                              loading={stagingId === draft.id}
                              title={
                                isStaged
                                  ? "Draft ini sudah dijadikan kegiatan."
                                  : draft.status === "incomplete"
                                    ? "Jadikan kegiatan (Area default dipakai otomatis jika Area masih kosong)"
                                    : "Jadikan kegiatan terdaftar (belum dijadwalkan)"
                              }
                              onClick={() => void handleStageDraft(draft)}
                            >
                              <CheckCircleIcon size={14} />
                              <span>
                                {isStaged
                                  ? "Sudah Jadi Kegiatan"
                                  : stagingId === draft.id
                                    ? "Memproses..."
                                    : "Jadikan Kegiatan"}
                              </span>
                            </Button>
                          </div>
                        </div>

                        {draft.notes && (
                          <p className="rounded-lg bg-sand px-3 py-2 text-xs leading-5 text-ink whitespace-pre-wrap break-words">
                            {draft.notes}
                          </p>
                        )}

                        {/* Missing & Assumed field hints */}
                        {(draft.missing_fields.length > 0 || draft.assumed_fields.length > 0) && (
                          <div className="rounded-lg bg-sand p-3 space-y-2 text-xs">
                            {draft.missing_fields.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <AlertIcon size={14} className="text-warning shrink-0" />
                                <span className="font-semibold text-ink-amber">
                                  Perlu dilengkapi:
                                </span>
                                {draft.missing_fields.map((field) => (
                                  <span
                                    key={field}
                                    className="rounded-full border border-warning bg-warning-soft px-2 py-0.5 font-semibold text-ink-amber"
                                  >
                                    {getFieldLabel(field)}
                                  </span>
                                ))}
                              </div>
                            )}
                            {draft.status === "incomplete" && (
                              <p className="text-muted">
                                Draft tetap bisa dijadikan kegiatan sekarang; server otomatis
                                memakai Area default bila Area belum dipilih.
                              </p>
                            )}
                            {draft.assumed_fields.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-muted">Nilai asumsi:</span>
                                {draft.assumed_fields.map((field) => (
                                  <span
                                    key={field}
                                    className="rounded-full border border-border bg-surface px-2 py-0.5 text-muted"
                                  >
                                    {getFieldLabel(field)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <p className="font-mono text-[11px] text-muted">
                          draft: {draft.id} · v{draft.version} · sumber: {draft.source}
                        </p>
                      </div>
                    )}
                  </article>
                  );
                })
              )}

              {draftsHasMore && (
                <div className="flex justify-center pt-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={loadingMoreDrafts}
                    onClick={() => void onLoadMoreDrafts()}
                  >
                    {loadingMoreDrafts ? "Memuat..." : "Muat Draft Lainnya"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Bottom section: Staged Tasks from Server */}
      <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">
              Daftar Kegiatan Terdaftar ({filteredTasks.length})
            </h2>
            <p className="text-xs text-muted">
              Kegiatan yang sudah di-stage dari draft. Status &ldquo;Belum Dijadwalkan&rdquo; berarti
              belum masuk sesi rencana aktif.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter Area kegiatan"
              value={taskAreaFilter}
              onChange={(e) => onTaskAreaFilterChange(e.target.value)}
              className="rounded-lg border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink"
            >
              <option value="all">Semua Area</option>
              {areas.map((area) => (
                <option key={area.id} value={area.id}>
                  {area.display_name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter status kegiatan"
              value={taskStatusFilter}
              onChange={(e) => onTaskStatusFilterChange(e.target.value as TaskStatus | "all")}
              className="rounded-lg border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink"
            >
              <option value="all">Semua Status</option>
              {(Object.keys(TASK_STATUS_LABELS) as TaskStatus[]).map((status) => (
                <option key={status} value={status}>
                  {TASK_STATUS_LABELS[status]}
                </option>
              ))}
            </select>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => void onRefreshTasks()}
              disabled={tasksLoading}
            >
              <RefreshIcon size={14} />
              <span>Segarkan</span>
            </Button>
          </div>
        </div>

        {tasksLoading ? (
          <LoadingSkeleton rows={3} embedded />
        ) : (
          <div className="space-y-4">
            {filteredTasks.length === 0 ? (
              <EmptyState
                embedded
                icon={<DraftsIcon size={20} />}
                title="Belum ada kegiatan yang sesuai filter"
                description="Buat draft lalu klik 'Jadikan Kegiatan' untuk menambahkannya ke daftar kegiatan terdaftar."
              />
            ) : (
              <ul className="divide-y divide-border">
                {filteredTasks.map((task) => {
                  const isSelected = selectedTask?.id === task.id;
                  return (
                    <li
                      key={task.id}
                      className={`py-4 first:pt-1 last:pb-1 ${
                        isSelected ? "rounded-lg bg-primary-soft/30 px-3" : ""
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-ink break-words">
                              {task.title}
                            </h3>
                            <StatusPill tone={task.status === "completed" ? "sage" : "neutral"}>
                              {TASK_STATUS_LABELS[task.status]}
                            </StatusPill>
                          </div>

                          <p className="tabular-time text-xs text-muted">
                            Area: {getAreaName(task.area_id)} · Prioritas{" "}
                            {PRIORITY_LABELS[task.priority]} ·{" "}
                            {ENERGY_LABELS[task.energy_requirement]} · Progres {task.progress}%
                            {task.estimate_minutes !== null
                              ? ` · ${task.estimate_minutes} menit`
                              : ""}
                          </p>

                          {task.deadline && (
                            <div>
                              <StatusPill tone="coral" icon={<FlagIcon size={12} />}>
                                <span className="tabular-time">
                                  Target: {formatDateTimeInZone(task.deadline, timezone)}
                                </span>
                              </StatusPill>
                            </div>
                          )}
                        </div>

                        <Button
                          variant="secondary"
                          size="sm"
                          loading={loadingDetailId === task.id}
                          onClick={() => void handleInspectTask(task.id)}
                        >
                          Detail
                        </Button>
                      </div>

                      {isSelected && selectedTask && (
                        <div className="mt-3 rounded-lg bg-sand p-3 text-xs space-y-1.5">
                          <p className="font-semibold text-ink">Metadata Kegiatan</p>
                          {selectedTask.notes && (
                            <p className="text-ink whitespace-pre-wrap break-words">
                              {selectedTask.notes}
                            </p>
                          )}
                          <p className="font-mono text-[11px] text-muted break-all">
                            task_id: {selectedTask.id} · origin_draft_id:{" "}
                            {selectedTask.origin_draft_id} · v{selectedTask.version} · sumber:{" "}
                            {selectedTask.source}
                          </p>
                          <p className="tabular-time text-muted">
                            Dibuat: {formatDateTimeInZone(selectedTask.created_at, timezone)} ·
                            Diubah: {formatDateTimeInZone(selectedTask.updated_at, timezone)}
                          </p>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {tasksHasMore && (
              <div className="flex justify-center pt-1">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={loadingMoreTasks}
                  onClick={() => void onLoadMoreTasks()}
                >
                  {loadingMoreTasks ? "Memuat..." : "Muat Lebih Banyak"}
                </Button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
