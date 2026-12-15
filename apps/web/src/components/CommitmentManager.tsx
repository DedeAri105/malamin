import { useState, type FormEvent } from "react";
import type { Commitment } from "@malamin/core";
import { api, ApiError } from "../api/client";
import {
  CalendarClockIcon,
  EditIcon,
  PlusIcon
} from "./Icons";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  LoadingSkeleton,
  StatusPill,
  SuccessBanner
} from "./ui";
import {
  formatDateTimeInZone,
  localDateTimeToUtcIso,
  utcIsoToLocalDateTimeInput
} from "../utils/time";

type CommitmentFilter = "active" | "cancelled" | "all";

export interface CommitmentManagerProps {
  timezone: string;
  commitments: Commitment[];
  loading: boolean;
  onCommitmentsChanged: () => Promise<void>;
  hideCreateForm?: boolean;
}

export function CommitmentManager({
  timezone,
  commitments,
  loading,
  onCommitmentsChanged,
  hideCreateForm = false
}: CommitmentManagerProps) {
  const [filter, setFilter] = useState<CommitmentFilter>("active");
  const [title, setTitle] = useState("");
  const [startLocal, setStartLocal] = useState("");
  const [endLocal, setEndLocal] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Commitment | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editStartLocal, setEditStartLocal] = useState("");
  const [editEndLocal, setEditEndLocal] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Commitment | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    const trimmed = title.trim();
    if (!trimmed) {
      setError("Nama jadwal tetap wajib diisi.");
      return;
    }
    const startUtc = localDateTimeToUtcIso(startLocal, timezone);
    const endUtc = localDateTimeToUtcIso(endLocal, timezone);
    if (!startUtc || !endUtc) {
      setError("Waktu mulai dan selesai jadwal tetap wajib valid.");
      return;
    }
    if (new Date(endUtc).getTime() <= new Date(startUtc).getTime()) {
      setError("Waktu selesai jadwal tetap harus setelah waktu mulai.");
      return;
    }

    setCreating(true);
    try {
      const created = await api.createCommitment({
        title: trimmed,
        start_at: startUtc,
        end_at: endUtc,
        source: "manual"
      });
      setTitle("");
      setStartLocal("");
      setEndLocal("");
      setSuccess(`Jadwal tetap "${created.title}" ditambahkan.`);
      await onCommitmentsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menambahkan jadwal tetap.");
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (commitment: Commitment) => {
    setError(null);
    setSuccess(null);
    setEditing(commitment);
    setEditTitle(commitment.title);
    setEditStartLocal(utcIsoToLocalDateTimeInput(commitment.start_at, timezone));
    setEditEndLocal(utcIsoToLocalDateTimeInput(commitment.end_at, timezone));
  };

  const handleSaveEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    setError(null);
    setSuccess(null);
    const trimmed = editTitle.trim();
    if (!trimmed) {
      setError("Nama jadwal tetap tidak boleh kosong.");
      return;
    }
    const startUtc = localDateTimeToUtcIso(editStartLocal, timezone);
    const endUtc = localDateTimeToUtcIso(editEndLocal, timezone);
    if (!startUtc || !endUtc || new Date(endUtc).getTime() <= new Date(startUtc).getTime()) {
      setError("Rentang waktu jadwal tetap tidak valid.");
      return;
    }

    setSavingEdit(true);
    try {
      const updated = await api.updateCommitment(editing.id, editing.version, {
        title: trimmed,
        start_at: startUtc,
        end_at: endUtc
      });
      setEditing(null);
      setSuccess(`Jadwal tetap "${updated.title}" diperbarui.`);
      await onCommitmentsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal memperbarui jadwal tetap.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCancel = async () => {
    if (!cancelTarget) return;
    setError(null);
    setSuccess(null);
    setCancelling(true);
    try {
      const cancelled = await api.cancelCommitment(cancelTarget.id, cancelTarget.version);
      setCancelTarget(null);
      setSuccess(`Jadwal tetap "${cancelled.title}" dibatalkan.`);
      await onCommitmentsChanged();
    } catch (err) {
      setCancelTarget(null);
      setError(err instanceof ApiError ? err : "Gagal membatalkan jadwal tetap.");
    } finally {
      setCancelling(false);
    }
  };

  const filtered = commitments
    .filter((commitment) =>
      filter === "all" ? true : commitment.status === filter
    )
    .sort((left, right) => Date.parse(left.start_at) - Date.parse(right.start_at));

  return (
    <div className="space-y-4">
      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      <SuccessBanner message={success} onDismiss={() => setSuccess(null)} />

      <div className={hideCreateForm ? undefined : "grid gap-4 xl:grid-cols-[360px_1fr]"}>
        {!hideCreateForm && (
        <section className="rounded-xl border border-border bg-surface p-4">
          <h3 className="text-sm font-semibold text-ink">Tambah Jadwal Tetap</h3>
          <p className="mt-1 text-xs leading-5 text-muted">
            Acara satu kali yang tidak boleh digeser planner. Waktu memakai zona{" "}
            <span className="font-mono">{timezone}</span>.
          </p>
          <form onSubmit={handleCreate} className="mt-3 space-y-3" noValidate>
            <div>
              <label htmlFor="calendar-commitment-title" className={LABEL_CLASSES}>
                Nama jadwal tetap
              </label>
              <input
                id="calendar-commitment-title"
                type="text"
                maxLength={160}
                required
                disabled={creating}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Contoh: Rapat Tim Lab"
                className={INPUT_CLASSES}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="calendar-commitment-start" className={LABEL_CLASSES}>
                  Mulai
                </label>
                <input
                  id="calendar-commitment-start"
                  type="datetime-local"
                  required
                  disabled={creating}
                  value={startLocal}
                  onChange={(event) => setStartLocal(event.target.value)}
                  className={`${INPUT_CLASSES} tabular-time`}
                />
              </div>
              <div>
                <label htmlFor="calendar-commitment-end" className={LABEL_CLASSES}>
                  Selesai
                </label>
                <input
                  id="calendar-commitment-end"
                  type="datetime-local"
                  required
                  disabled={creating}
                  value={endLocal}
                  onChange={(event) => setEndLocal(event.target.value)}
                  className={`${INPUT_CLASSES} tabular-time`}
                />
              </div>
            </div>
            <Button type="submit" variant="primary" loading={creating} className="w-full">
              <PlusIcon size={16} />
              <span>{creating ? "Menyimpan..." : "Simpan Jadwal Tetap"}</span>
            </Button>
          </form>
        </section>
        )}

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink">
              Jadwal Tetap ({filtered.length})
            </h3>
            <div
              role="group"
              aria-label="Filter status jadwal tetap"
              className="inline-flex rounded-lg border border-border bg-sand p-1"
            >
              {(
                [
                  { id: "active", label: "Aktif" },
                  { id: "cancelled", label: "Dibatalkan" },
                  { id: "all", label: "Semua" }
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  aria-pressed={filter === tab.id}
                  className={`min-h-8 rounded-md border px-3 py-1 text-xs font-semibold cursor-pointer ${
                    filter === tab.id
                      ? "border-border bg-surface text-primary"
                      : "border-transparent text-muted hover:text-ink"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <LoadingSkeleton rows={3} />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<CalendarClockIcon size={20} />}
              title={
                hideCreateForm && commitments.length === 0
                  ? "Jadwal tetap kosong"
                  : "Belum ada jadwal tetap pada filter ini"
              }
              description={
                hideCreateForm && commitments.length === 0
                  ? "Belum ada jadwal tetap. Cukup ceritakan jadwal rapat, ujian, atau janji ke Asisten agar dikunci otomatis."
                  : "Tambahkan jadwal tetap agar planner tidak menabrak waktu yang sudah terpakai."
              }
            />
          ) : (
            <div className="space-y-2.5">
              {filtered.map((commitment) => {
                const isEditing = editing?.id === commitment.id;
                return (
                  <article
                    key={commitment.id}
                    className="rounded-xl border border-border bg-surface p-3.5"
                  >
                    {isEditing ? (
                      <form onSubmit={handleSaveEdit} className="space-y-3">
                        <div>
                          <label
                            htmlFor={`calendar-edit-title-${commitment.id}`}
                            className={LABEL_CLASSES}
                          >
                            Nama jadwal tetap
                          </label>
                          <input
                            id={`calendar-edit-title-${commitment.id}`}
                            type="text"
                            maxLength={160}
                            value={editTitle}
                            onChange={(event) => setEditTitle(event.target.value)}
                            disabled={savingEdit}
                            className={INPUT_CLASSES}
                          />
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label
                              htmlFor={`calendar-edit-start-${commitment.id}`}
                              className={LABEL_CLASSES}
                            >
                              Mulai
                            </label>
                            <input
                              id={`calendar-edit-start-${commitment.id}`}
                              type="datetime-local"
                              value={editStartLocal}
                              onChange={(event) => setEditStartLocal(event.target.value)}
                              disabled={savingEdit}
                              className={`${INPUT_CLASSES} tabular-time`}
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`calendar-edit-end-${commitment.id}`}
                              className={LABEL_CLASSES}
                            >
                              Selesai
                            </label>
                            <input
                              id={`calendar-edit-end-${commitment.id}`}
                              type="datetime-local"
                              value={editEndLocal}
                              onChange={(event) => setEditEndLocal(event.target.value)}
                              disabled={savingEdit}
                              className={`${INPUT_CLASSES} tabular-time`}
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setEditing(null)}
                            disabled={savingEdit}
                          >
                            Batal
                          </Button>
                          <Button type="submit" variant="primary" size="sm" loading={savingEdit}>
                            Simpan Perubahan
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="text-sm font-semibold text-ink break-words">
                              {commitment.title}
                            </h4>
                            <StatusPill
                              tone={commitment.status === "active" ? "primary" : "neutral"}
                            >
                              {commitment.status === "active" ? "Aktif" : "Dibatalkan"}
                            </StatusPill>
                          </div>
                          <p className="tabular-time text-xs text-muted">
                            {formatDateTimeInZone(commitment.start_at, timezone)} —{" "}
                            {formatDateTimeInZone(commitment.end_at, timezone)}
                          </p>
                        </div>
                        {commitment.status === "active" ? (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => openEdit(commitment)}
                            >
                              <EditIcon size={14} />
                              <span>Ubah</span>
                            </Button>
                            <Button
                              variant="danger-outline"
                              size="sm"
                              onClick={() => setCancelTarget(commitment)}
                            >
                              Batalkan
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={cancelTarget !== null}
        title={`Batalkan jadwal tetap "${cancelTarget?.title ?? ""}"?`}
        description="Jadwal ini tidak lagi dianggap memblokir waktu oleh planner."
        impactNote="Riwayat jadwal tetap tersimpan dengan status Dibatalkan."
        confirmLabel="Ya, Batalkan"
        loading={cancelling}
        onConfirm={handleCancel}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
