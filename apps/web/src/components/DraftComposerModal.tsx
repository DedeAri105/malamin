import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Area, Energy, Priority, Task, TaskDraft } from "@malamin/core";
import { api, ApiError } from "../api/client";
import { CloseIcon } from "./Icons";
import {
  Button,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  StatusPill,
  trapFocusKeyDown
} from "./ui";
import { ENERGY_LABELS, PRIORITY_LABELS } from "../utils/labels";
import { localDateTimeToUtcIso } from "../utils/time";

export interface DraftComposerModalProps {
  open: boolean;
  timezone: string;
  areas: Area[];
  initialDeadlineLocal?: string;
  onClose: () => void;
  onDraftCreated: (draft: TaskDraft) => Promise<void> | void;
  onTaskStaged: (task: Task, draft: TaskDraft) => Promise<void> | void;
}

export function DraftComposerModal({
  open,
  timezone,
  areas,
  initialDeadlineLocal = "",
  onClose,
  onDraftCreated,
  onTaskStaged
}: DraftComposerModalProps) {
  const activeAreas = areas.filter((a) => a.status === "active");
  const defaultArea = activeAreas.find((a) => a.is_default) ?? activeAreas[0] ?? null;

  const [title, setTitle] = useState("");
  const [areaId, setAreaId] = useState(defaultArea?.id ?? "");
  const [deadlineLocal, setDeadlineLocal] = useState(initialDeadlineLocal);
  const [estimateMinutes, setEstimateMinutes] = useState("60");
  const [priority, setPriority] = useState<Priority>("medium");
  const [energy, setEnergy] = useState<Energy>("medium");
  const [notes, setNotes] = useState("");
  const [submittingMode, setSubmittingMode] = useState<"draft" | "stage" | null>(null);
  const [error, setError] = useState<ApiError | string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setDeadlineLocal(initialDeadlineLocal);
    setAreaId((prev) => prev || defaultArea?.id || "");
    setError(null);
  }, [open, initialDeadlineLocal, defaultArea?.id]);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    titleInputRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && submittingMode === null) {
        onClose();
        return;
      }
      trapFocusKeyDown(dialogRef.current, event);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, submittingMode, onClose]);

  if (!open) return null;

  const submit = async (mode: "draft" | "stage") => {
    setError(null);
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Judul kegiatan wajib diisi.");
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

    setSubmittingMode(mode);
    try {
      const draft = await api.createTaskDraft({
        title: trimmedTitle,
        area_id: areaId || null,
        deadline: deadlineUtc,
        estimate_minutes: estimateNum,
        progress: 0,
        priority,
        energy_requirement: energy,
        notes: notes.trim(),
        source: "manual"
      });

      if (mode === "stage") {
        const task = await api.stageTaskDraft(draft.id, draft.version);
        await onTaskStaged(task, { ...draft, status: "staged" });
      } else {
        await onDraftCreated(draft);
      }

      setTitle("");
      setDeadlineLocal("");
      setEstimateMinutes("60");
      setNotes("");
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan kegiatan ke server lokal.");
    } finally {
      setSubmittingMode(null);
    }
  };

  const handleFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit("stage");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 overflow-y-auto"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && submittingMode === null) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="composer-modal-title"
        className="overlay-lift my-auto w-full max-w-xl rounded-2xl border border-border bg-surface p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="composer-modal-title" className="text-lg font-semibold text-ink">
              Tambah Kegiatan
            </h2>
            <p className="mt-1 text-xs leading-5 text-muted">
              Kegiatan baru dimulai sebagai draft atau belum terjadwal. Jadwal aktif tidak berubah
              sampai kamu meninjau dan menyetujui rencana.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submittingMode !== null}
            aria-label="Tutup form tambah kegiatan"
            className="rounded-lg p-1.5 text-muted hover:bg-sand hover:text-ink cursor-pointer"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <div className="mt-4">
          <ErrorBanner error={error} onDismiss={() => setError(null)} />
        </div>

        <form onSubmit={handleFormSubmit} className="mt-4 space-y-4" noValidate>
          <div>
            <label htmlFor="composer-title" className={LABEL_CLASSES}>
              Judul kegiatan
            </label>
            <input
              ref={titleInputRef}
              id="composer-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Presentasi Etika Profesi atau Laporan Mingguan"
              className={INPUT_CLASSES}
              maxLength={240}
              required
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="composer-area" className={LABEL_CLASSES}>
                Area
              </label>
              <select
                id="composer-area"
                value={areaId}
                onChange={(e) => setAreaId(e.target.value)}
                className={INPUT_CLASSES}
              >
                <option value="">Default ({defaultArea?.display_name ?? "Pribadi"})</option>
                {activeAreas.map((area) => (
                  <option key={area.id} value={area.id}>
                    {area.display_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="composer-estimate" className={LABEL_CLASSES}>
                Estimasi durasi (menit)
              </label>
              <input
                id="composer-estimate"
                type="number"
                min={5}
                max={1440}
                value={estimateMinutes}
                onChange={(e) => setEstimateMinutes(e.target.value)}
                placeholder="60"
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-3">
              <label htmlFor="composer-deadline" className={LABEL_CLASSES}>
                Target / Deadline (opsional, {timezone})
              </label>
              <input
                id="composer-deadline"
                type="datetime-local"
                value={deadlineLocal}
                onChange={(e) => setDeadlineLocal(e.target.value)}
                className={`${INPUT_CLASSES} tabular-time`}
              />
              <p className="mt-1 text-[11px] text-muted">
                Kosongkan jika belum ada target waktu — kegiatan tanpa waktu akan muncul di bagian
                Belum Terjadwal, bukan sebagai komitmen tetap.
              </p>
            </div>

            <div>
              <label htmlFor="composer-priority" className={LABEL_CLASSES}>
                Prioritas
              </label>
              <select
                id="composer-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as Priority)}
                className={INPUT_CLASSES}
              >
                {(Object.keys(PRIORITY_LABELS) as Priority[]).map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="composer-energy" className={LABEL_CLASSES}>
                Kebutuhan energi
              </label>
              <select
                id="composer-energy"
                value={energy}
                onChange={(e) => setEnergy(e.target.value as Energy)}
                className={INPUT_CLASSES}
              >
                {(Object.keys(ENERGY_LABELS) as Energy[]).map((en) => (
                  <option key={en} value={en}>
                    {ENERGY_LABELS[en]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="composer-notes" className={LABEL_CLASSES}>
              Catatan singkat (opsional)
            </label>
            <textarea
              id="composer-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Konteks tambahan, bahan awal, atau kondisi khusus..."
              className={INPUT_CLASSES}
              maxLength={4000}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <StatusPill tone="draft">Status awal: Belum Dijadwalkan</StatusPill>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={submittingMode !== null}
                loading={submittingMode === "draft"}
                onClick={() => void submit("draft")}
              >
                Simpan sebagai Draft
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={submittingMode !== null}
                loading={submittingMode === "stage"}
              >
                Simpan Kegiatan
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
