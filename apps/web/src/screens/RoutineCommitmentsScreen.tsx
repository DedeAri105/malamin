import { useEffect, useState, type FormEvent } from "react";
import type { Availability, Commitment } from "@malamin/core";
import { api, ApiError } from "../api/client";
import {
  AlertIcon,
  CalendarClockIcon,
  CheckCircleIcon,
  EditIcon,
  PlusIcon,
  TrashIcon
} from "../components/Icons";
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
} from "../components/ui";
import {
  COMMON_TIMEZONES,
  DAY_LABELS,
  formatDateTimeInZone,
  getDayLabel,
  isValidTimezone,
  localDateTimeToUtcIso,
  utcIsoToLocalDateTimeInput
} from "../utils/time";

type CommitmentFilter = "active" | "cancelled" | "all";

export interface RoutineCommitmentsScreenProps {
  accountTimezone: string;
  availability: Availability | null;
  commitments: Commitment[];
  loading: boolean;
  onAvailabilitySaved: (availability: Availability) => void;
  onCommitmentsChanged: () => Promise<void>;
  showCommitments?: boolean;
}

export function RoutineCommitmentsScreen({
  accountTimezone,
  availability,
  commitments,
  loading,
  onAvailabilitySaved,
  onCommitmentsChanged,
  showCommitments = false
}: RoutineCommitmentsScreenProps) {
  // Availability state
  const [timezone, setTimezone] = useState(availability?.timezone ?? accountTimezone);
  const [sleepStart, setSleepStart] = useState(availability?.sleep_start ?? "22:30");
  const [sleepEnd, setSleepEnd] = useState(availability?.sleep_end ?? "06:00");
  const [quietHoursStart, setQuietHoursStart] = useState(
    availability?.quiet_hours_start ?? "22:00"
  );
  const [quietHoursEnd, setQuietHoursEnd] = useState(availability?.quiet_hours_end ?? "06:00");
  const [windows, setWindows] = useState<Array<{ day: number; start: string; end: string }>>(
    availability?.weekly_windows ?? []
  );
  const [savingRoutine, setSavingRoutine] = useState(false);

  // Sync form when server availability updates externally
  useEffect(() => {
    if (!availability) return;
    setTimezone(availability.timezone);
    setSleepStart(availability.sleep_start);
    setSleepEnd(availability.sleep_end);
    setQuietHoursStart(availability.quiet_hours_start);
    setQuietHoursEnd(availability.quiet_hours_end);
    setWindows(availability.weekly_windows);
  }, [availability]);

  // Commitment filter & create form
  const [filter, setFilter] = useState<CommitmentFilter>("active");
  const [commitTitle, setCommitTitle] = useState("");
  const [commitStartLocal, setCommitStartLocal] = useState("");
  const [commitEndLocal, setCommitEndLocal] = useState("");
  const [creatingCommit, setCreatingCommit] = useState(false);

  // Edit commitment
  const [editingCommit, setEditingCommit] = useState<Commitment | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editStartLocal, setEditStartLocal] = useState("");
  const [editEndLocal, setEditEndLocal] = useState("");
  const [savingCommitEdit, setSavingCommitEdit] = useState(false);

  // Cancel commitment dialog
  const [cancelTarget, setCancelTarget] = useState<Commitment | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const [error, setError] = useState<ApiError | string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const activeTz = isValidTimezone(timezone) ? timezone : accountTimezone;

  const timezoneOptions = COMMON_TIMEZONES.includes(
    timezone as (typeof COMMON_TIMEZONES)[number]
  )
    ? COMMON_TIMEZONES
    : ([timezone, ...COMMON_TIMEZONES] as const);

  const handleSaveAvailability = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    if (!isValidTimezone(timezone)) {
      setError("Zona waktu IANA tidak valid.");
      return;
    }

    for (const slot of windows) {
      if (slot.end <= slot.start) {
        setError(
          `Slot pada hari ${getDayLabel(slot.day)} memiliki jam selesai lebih awal atau sama dengan jam mulai.`
        );
        return;
      }
    }

    setSavingRoutine(true);
    try {
      const saved = await api.saveAvailability(
        {
          timezone,
          sleep_start: sleepStart,
          sleep_end: sleepEnd,
          quiet_hours_start: quietHoursStart,
          quiet_hours_end: quietHoursEnd,
          weekly_windows: windows
        },
        availability?.version
      );
      onAvailabilitySaved(saved);
      setSuccess("Rutinitas, jam tenang, dan ketersediaan mingguan berhasil disimpan.");
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan rutinitas.");
    } finally {
      setSavingRoutine(false);
    }
  };

  const handleCreateCommitment = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    const trimmed = commitTitle.trim();
    if (!trimmed) {
      setError("Nama komitmen wajib diisi.");
      return;
    }

    const startUtc = localDateTimeToUtcIso(commitStartLocal, activeTz);
    const endUtc = localDateTimeToUtcIso(commitEndLocal, activeTz);
    if (!startUtc || !endUtc) {
      setError("Waktu mulai dan selesai komitmen wajib diisi dengan format yang valid.");
      return;
    }
    if (new Date(endUtc).getTime() <= new Date(startUtc).getTime()) {
      setError("Waktu selesai komitmen harus setelah waktu mulai.");
      return;
    }

    setCreatingCommit(true);
    try {
      const created = await api.createCommitment({
        title: trimmed,
        start_at: startUtc,
        end_at: endUtc,
        source: "manual"
      });
      setCommitTitle("");
      setCommitStartLocal("");
      setCommitEndLocal("");
      setSuccess(`Komitmen "${created.title}" berhasil ditambahkan.`);
      await onCommitmentsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menambahkan komitmen.");
    } finally {
      setCreatingCommit(false);
    }
  };

  const openEditCommitment = (commitment: Commitment) => {
    setError(null);
    setSuccess(null);
    setEditingCommit(commitment);
    setEditTitle(commitment.title);
    setEditStartLocal(utcIsoToLocalDateTimeInput(commitment.start_at, activeTz));
    setEditEndLocal(utcIsoToLocalDateTimeInput(commitment.end_at, activeTz));
  };

  const handleSaveCommitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingCommit) return;
    setError(null);
    setSuccess(null);

    const trimmed = editTitle.trim();
    if (!trimmed) {
      setError("Nama komitmen tidak boleh kosong.");
      return;
    }
    const startUtc = localDateTimeToUtcIso(editStartLocal, activeTz);
    const endUtc = localDateTimeToUtcIso(editEndLocal, activeTz);
    if (!startUtc || !endUtc) {
      setError("Waktu mulai dan selesai komitmen wajib valid.");
      return;
    }
    if (new Date(endUtc).getTime() <= new Date(startUtc).getTime()) {
      setError("Waktu selesai komitmen harus setelah waktu mulai.");
      return;
    }

    setSavingCommitEdit(true);
    try {
      const updated = await api.updateCommitment(editingCommit.id, editingCommit.version, {
        title: trimmed,
        start_at: startUtc,
        end_at: endUtc
      });
      setEditingCommit(null);
      setSuccess(`Komitmen "${updated.title}" berhasil diperbarui.`);
      await onCommitmentsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal memperbarui komitmen.");
    } finally {
      setSavingCommitEdit(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setError(null);
    setSuccess(null);
    setCancelling(true);
    try {
      const cancelled = await api.cancelCommitment(cancelTarget.id, cancelTarget.version);
      setCancelTarget(null);
      setSuccess(`Komitmen "${cancelled.title}" telah dibatalkan.`);
      await onCommitmentsChanged();
    } catch (err) {
      setCancelTarget(null);
      setError(err instanceof ApiError ? err : "Gagal membatalkan komitmen.");
    } finally {
      setCancelling(false);
    }
  };

  const filteredCommitments = commitments
    .filter((c) => (filter === "all" ? true : c.status === filter))
    .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());

  return (
    <div className="space-y-6">
      <ErrorBanner
        error={error}
        onRetry={() => void onCommitmentsChanged()}
        onDismiss={() => setError(null)}
      />
      <SuccessBanner message={success} onDismiss={() => setSuccess(null)} />

      {/* Section 1: Routine & Weekly Availability */}
      <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">Rutinitas & Ketersediaan Mingguan</h2>
            <p className="mt-1 text-xs leading-5 text-muted">
              Jam tidur dan jendela ketersediaan dipakai server untuk resolusi waktu eksplisit.
              Semua waktu disimpan bersama zona waktu IANA.
            </p>
          </div>
          {availability ? (
            <StatusPill tone="sage" icon={<CheckCircleIcon size={12} />}>
              Tersimpan · v{availability.version}
            </StatusPill>
          ) : (
            <StatusPill tone="warning" icon={<AlertIcon size={12} />}>
              Belum Diisi
            </StatusPill>
          )}
        </div>

        {!availability && (
          <div className="rounded-xl bg-sand p-3.5 text-xs leading-5 text-ink">
            Rutinitas belum diisi. MalamIn tidak menganggap kamu bebas komitmen — saat resolusi
            waktu atau perencanaan, sistem akan meminta jendela waktu satu kali secara eksplisit.
          </div>
        )}

        <form onSubmit={handleSaveAvailability} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="routine-tz" className={LABEL_CLASSES}>
                Zona waktu (IANA)
              </label>
              <select
                id="routine-tz"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                disabled={savingRoutine}
                className={INPUT_CLASSES}
              >
                {timezoneOptions.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="routine-sleep-start" className={LABEL_CLASSES}>
                Jam mulai tidur
              </label>
              <input
                id="routine-sleep-start"
                type="time"
                required
                value={sleepStart}
                onChange={(e) => setSleepStart(e.target.value)}
                disabled={savingRoutine}
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>
            <div>
              <label htmlFor="routine-sleep-end" className={LABEL_CLASSES}>
                Jam bangun
              </label>
              <input
                id="routine-sleep-end"
                type="time"
                required
                value={sleepEnd}
                onChange={(e) => setSleepEnd(e.target.value)}
                disabled={savingRoutine}
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="routine-quiet-start" className={LABEL_CLASSES}>
                Jam tenang mulai
              </label>
              <input
                id="routine-quiet-start"
                type="time"
                required
                value={quietHoursStart}
                onChange={(e) => setQuietHoursStart(e.target.value)}
                disabled={savingRoutine}
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>
            <div>
              <label htmlFor="routine-quiet-end" className={LABEL_CLASSES}>
                Jam tenang selesai
              </label>
              <input
                id="routine-quiet-end"
                type="time"
                required
                value={quietHoursEnd}
                onChange={(e) => setQuietHoursEnd(e.target.value)}
                disabled={savingRoutine}
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>
          </div>

          <div className="tabular-time rounded-lg bg-sand px-3 py-2 text-xs font-semibold text-muted">
            {quietHoursStart} ({activeTz}) · Jam tenang dimulai — pengingat dijeda hingga{" "}
            {quietHoursEnd}
          </div>

          <div className="rounded-xl bg-sand p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-ink">
                  Jendela ketersediaan mingguan ({windows.length}/21)
                </p>
                <p className="text-xs text-muted">
                  Tentukan jam kosong rutinmu untuk tiap hari yang ingin dipakai fokus.
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={windows.length >= 21 || savingRoutine}
                onClick={() =>
                  setWindows((prev) => [...prev, { day: 1, start: "19:00", end: "21:30" }])
                }
              >
                <PlusIcon size={14} />
                <span>Tambah Slot</span>
              </Button>
            </div>

            {windows.length === 0 ? (
              <p className="text-xs text-muted">
                Belum ada slot ketersediaan mingguan. Klik &ldquo;Tambah Slot&rdquo; untuk menambahkan.
              </p>
            ) : (
              <div className="space-y-2">
                {windows.map((slot, index) => (
                  <div
                    key={index}
                    className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_120px_120px_auto] items-center"
                  >
                    <select
                      aria-label={`Hari slot ${index + 1}`}
                      value={slot.day}
                      onChange={(e) => {
                        const day = Number(e.target.value);
                        setWindows((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, day } : item))
                        );
                      }}
                      disabled={savingRoutine}
                      className={INPUT_CLASSES}
                    >
                      {DAY_LABELS.map((d) => (
                        <option key={d.day} value={d.day}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="time"
                      aria-label={`Mulai slot ${index + 1}`}
                      value={slot.start}
                      onChange={(e) => {
                        const start = e.target.value;
                        setWindows((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, start } : item))
                        );
                      }}
                      disabled={savingRoutine}
                      className={`${INPUT_CLASSES} tabular-time`}
                    />
                    <input
                      type="time"
                      aria-label={`Selesai slot ${index + 1}`}
                      value={slot.end}
                      onChange={(e) => {
                        const end = e.target.value;
                        setWindows((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, end } : item))
                        );
                      }}
                      disabled={savingRoutine}
                      className={`${INPUT_CLASSES} tabular-time`}
                    />
                    <button
                      type="button"
                      aria-label={`Hapus slot ${index + 1}`}
                      disabled={savingRoutine}
                      onClick={() => setWindows((prev) => prev.filter((_, i) => i !== index))}
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface text-muted hover:text-danger cursor-pointer"
                    >
                      <TrashIcon size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={savingRoutine}>
              {savingRoutine ? "Menyimpan rutinitas..." : "Simpan Rutinitas"}
            </Button>
          </div>
        </form>
      </section>

      {/* Section 2: Commitments (managed from Kalender) */}
      {showCommitments ? (
      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <section className="rounded-xl border border-border bg-surface p-5 h-fit">
          <h2 className="text-base font-semibold text-ink">Tambah Komitmen Tetap</h2>
          <p className="mt-1 text-xs leading-5 text-muted">
            Jadwal tetap (kuliah, rapat, janji) tidak boleh ditabrak oleh resolusi waktu maupun
            rencana. Waktu dimasukkan dalam zona <span className="font-mono">{activeTz}</span>.
          </p>

          <form onSubmit={handleCreateCommitment} className="mt-4 space-y-3.5" noValidate>
            <div>
              <label htmlFor="commit-title" className={LABEL_CLASSES}>
                Nama komitmen
              </label>
              <input
                id="commit-title"
                type="text"
                maxLength={160}
                required
                disabled={creatingCommit}
                value={commitTitle}
                onChange={(e) => setCommitTitle(e.target.value)}
                placeholder="Contoh: Kuliah Etika Profesi"
                className={INPUT_CLASSES}
              />
            </div>

            <div>
              <label htmlFor="commit-start" className={LABEL_CLASSES}>
                Mulai ({activeTz})
              </label>
              <input
                id="commit-start"
                type="datetime-local"
                required
                disabled={creatingCommit}
                value={commitStartLocal}
                onChange={(e) => setCommitStartLocal(e.target.value)}
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>

            <div>
              <label htmlFor="commit-end" className={LABEL_CLASSES}>
                Selesai ({activeTz})
              </label>
              <input
                id="commit-end"
                type="datetime-local"
                required
                disabled={creatingCommit}
                value={commitEndLocal}
                onChange={(e) => setCommitEndLocal(e.target.value)}
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>

            <Button type="submit" variant="primary" loading={creatingCommit} className="w-full">
              <PlusIcon size={16} />
              <span>{creatingCommit ? "Menyimpan..." : "Simpan Komitmen"}</span>
            </Button>
          </form>
        </section>

        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-ink">
              Daftar Komitmen ({filteredCommitments.length})
            </h2>
            <div
              role="group"
              aria-label="Filter status komitmen"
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
                  className={`min-h-8 rounded-md px-3 py-1 text-xs font-semibold cursor-pointer ${
                    filter === tab.id
                      ? "bg-surface text-primary border border-border"
                      : "text-muted hover:text-ink border border-transparent"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <LoadingSkeleton rows={3} />
          ) : filteredCommitments.length === 0 ? (
            <EmptyState
              icon={<CalendarClockIcon size={20} />}
              title="Belum ada komitmen pada filter ini"
              description="Tambahkan jadwal tetap agar sistem selalu menghormati waktu yang sudah terpakai."
            />
          ) : (
            <div className="space-y-3">
              {filteredCommitments.map((commitment) => {
                const isEditing = editingCommit?.id === commitment.id;
                return (
                  <article
                    key={commitment.id}
                    className="rounded-xl border border-border bg-surface p-4"
                  >
                    {isEditing ? (
                      <form onSubmit={handleSaveCommitEdit} className="space-y-3">
                        <div>
                          <label htmlFor={`edit-c-title-${commitment.id}`} className={LABEL_CLASSES}>
                            Nama komitmen
                          </label>
                          <input
                            id={`edit-c-title-${commitment.id}`}
                            type="text"
                            maxLength={160}
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            disabled={savingCommitEdit}
                            className={INPUT_CLASSES}
                          />
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label htmlFor={`edit-c-start-${commitment.id}`} className={LABEL_CLASSES}>
                              Mulai ({activeTz})
                            </label>
                            <input
                              id={`edit-c-start-${commitment.id}`}
                              type="datetime-local"
                              value={editStartLocal}
                              onChange={(e) => setEditStartLocal(e.target.value)}
                              disabled={savingCommitEdit}
                              className={`${INPUT_CLASSES} tabular-time`}
                            />
                          </div>
                          <div>
                            <label htmlFor={`edit-c-end-${commitment.id}`} className={LABEL_CLASSES}>
                              Selesai ({activeTz})
                            </label>
                            <input
                              id={`edit-c-end-${commitment.id}`}
                              type="datetime-local"
                              value={editEndLocal}
                              onChange={(e) => setEditEndLocal(e.target.value)}
                              disabled={savingCommitEdit}
                              className={`${INPUT_CLASSES} tabular-time`}
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setEditingCommit(null)}
                            disabled={savingCommitEdit}
                          >
                            Batal
                          </Button>
                          <Button
                            type="submit"
                            variant="primary"
                            size="sm"
                            loading={savingCommitEdit}
                          >
                            Simpan Perubahan
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-ink break-words">
                              {commitment.title}
                            </h3>
                            <StatusPill
                              tone={commitment.status === "active" ? "primary" : "neutral"}
                            >
                              {commitment.status === "active" ? "Aktif" : "Dibatalkan"}
                            </StatusPill>
                          </div>
                          <p className="tabular-time text-xs text-muted">
                            {formatDateTimeInZone(commitment.start_at, activeTz)} —{" "}
                            {formatDateTimeInZone(commitment.end_at, activeTz)}
                          </p>
                          <p className="font-mono text-[11px] text-muted">
                            id: {commitment.id} · v{commitment.version} · sumber: {commitment.source}
                          </p>
                        </div>

                        {commitment.status === "active" && (
                          <div className="flex flex-wrap gap-2 shrink-0">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => openEditCommitment(commitment)}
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
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
      ) : null}

      <ConfirmDialog
        open={cancelTarget !== null}
        title={`Batalkan komitmen "${cancelTarget?.title ?? ""}"?`}
        description="Komitmen yang dibatalkan tidak lagi dianggap sebagai blok jadwal tetap oleh resolusi waktu."
        impactNote="Riwayat komitmen tetap tersimpan dengan status Dibatalkan."
        confirmLabel="Ya, Batalkan Komitmen"
        loading={cancelling}
        onConfirm={handleConfirmCancel}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
