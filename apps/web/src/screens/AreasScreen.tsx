import { useState, type FormEvent } from "react";
import type { Area, AreaType } from "@malamin/core";
import { api, ApiError } from "../api/client";
import { ArchiveIcon, EditIcon, FolderIcon, PlusIcon } from "../components/Icons";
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
import { AREA_TYPE_OPTIONS, getAreaTypeLabel } from "../utils/labels";

type AreaFilter = "active" | "archived" | "all";

export interface AreasScreenProps {
  areas: Area[];
  loading: boolean;
  onAreasChanged: () => Promise<void>;
}

export function AreasScreen({ areas, loading, onAreasChanged }: AreasScreenProps) {
  const [filter, setFilter] = useState<AreaFilter>("active");

  // Create form
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<AreaType>("project");
  const [newSessionMin, setNewSessionMin] = useState("45");
  const [newBreakMin, setNewBreakMin] = useState("10");
  const [creating, setCreating] = useState(false);

  // Edit state
  const [editingArea, setEditingArea] = useState<Area | null>(null);
  const [editName, setEditName] = useState("");
  const [editType, setEditType] = useState<AreaType>("personal");
  const [editSessionMin, setEditSessionMin] = useState("45");
  const [editBreakMin, setEditBreakMin] = useState("10");
  const [savingEdit, setSavingEdit] = useState(false);

  // Archive confirm state
  const [archiveTarget, setArchiveTarget] = useState<Area | null>(null);
  const [archiving, setArchiving] = useState(false);

  const [error, setError] = useState<ApiError | string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const activeAreasCount = areas.filter((a) => a.status === "active").length;

  const filteredAreas = areas.filter((a) => {
    if (filter === "all") return true;
    return a.status === filter;
  });

  const validatePlanningDefaults = (sessionStr: string, breakStr: string) => {
    const session = Number(sessionStr);
    const brk = Number(breakStr);
    if (!Number.isInteger(session) || session < 5 || session > 240) {
      return { error: "Durasi sesi default harus antara 5 sampai 240 menit." as string };
    }
    if (!Number.isInteger(brk) || brk < 0 || brk > 120) {
      return { error: "Durasi jeda harus antara 0 sampai 120 menit." as string };
    }
    return { default_session_minutes: session, break_minutes: brk };
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    const trimmed = newName.trim();
    if (!trimmed) {
      setError("Nama Area wajib diisi.");
      return;
    }

    const defaults = validatePlanningDefaults(newSessionMin, newBreakMin);
    if ("error" in defaults) {
      setError(defaults.error ?? "Nilai planning tidak valid.");
      return;
    }

    setCreating(true);
    try {
      const created = await api.createArea({
        type: newType,
        display_name: trimmed,
        planning_defaults: defaults
      });
      setNewName("");
      setSuccess(`Area "${created.display_name}" berhasil dibuat.`);
      await onAreasChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal membuat Area.");
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (area: Area) => {
    setError(null);
    setSuccess(null);
    setEditingArea(area);
    setEditName(area.display_name);
    setEditType(area.type);
    setEditSessionMin(String(area.planning_defaults.default_session_minutes));
    setEditBreakMin(String(area.planning_defaults.break_minutes));
  };

  const handleSaveEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingArea) return;
    setError(null);
    setSuccess(null);

    const trimmed = editName.trim();
    if (!trimmed) {
      setError("Nama Area wajib diisi.");
      return;
    }

    const defaults = validatePlanningDefaults(editSessionMin, editBreakMin);
    if ("error" in defaults) {
      setError(defaults.error ?? "Nilai planning tidak valid.");
      return;
    }

    setSavingEdit(true);
    try {
      const updated = await api.updateArea(editingArea.id, editingArea.version, {
        display_name: trimmed,
        type: editType,
        planning_defaults: defaults
      });
      setEditingArea(null);
      setSuccess(`Area "${updated.display_name}" berhasil diperbarui.`);
      await onAreasChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal memperbarui Area.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmArchive = async () => {
    if (!archiveTarget) return;
    setError(null);
    setSuccess(null);
    setArchiving(true);
    try {
      const archived = await api.archiveArea(archiveTarget.id, archiveTarget.version);
      setArchiveTarget(null);
      setSuccess(`Area "${archived.display_name}" telah diarsipkan.`);
      await onAreasChanged();
    } catch (err) {
      setArchiveTarget(null);
      setError(err instanceof ApiError ? err : "Gagal mengarsipkan Area.");
    } finally {
      setArchiving(false);
    }
  };

  const canArchiveArea = (area: Area): { allowed: boolean; reason?: string } => {
    if (area.status === "archived") {
      return { allowed: false, reason: "Area ini sudah diarsipkan." };
    }
    if (area.is_default && activeAreasCount <= 1) {
      return {
        allowed: false,
        reason: "Area default tidak dapat diarsipkan sebelum ada Area aktif lain."
      };
    }
    if (activeAreasCount <= 1) {
      return {
        allowed: false,
        reason: "Minimal satu Area aktif harus tetap tersedia."
      };
    }
    return { allowed: true };
  };

  return (
    <div className="space-y-6">
      <ErrorBanner
        error={error}
        onRetry={() => void onAreasChanged()}
        onDismiss={() => setError(null)}
      />
      <SuccessBanner message={success} onDismiss={() => setSuccess(null)} />

      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        {/* Create Area panel */}
        <section className="rounded-xl border border-border bg-surface p-5 h-fit">
          <h2 className="text-base font-semibold text-ink">Buat Area Baru</h2>
          <p className="mt-1 text-xs leading-5 text-muted">
            Area memisahkan konteks kegiatan seperti kuliah, pekerjaan, proyek, atau kesehatan.
          </p>

          <form onSubmit={handleCreate} className="mt-4 space-y-3.5" noValidate>
            <div>
              <label htmlFor="area-create-name" className={LABEL_CLASSES}>
                Nama Area
              </label>
              <input
                id="area-create-name"
                type="text"
                maxLength={80}
                required
                disabled={creating}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Contoh: Semester 5 atau Proyek Klien"
                className={INPUT_CLASSES}
              />
            </div>

            <div>
              <label htmlFor="area-create-type" className={LABEL_CLASSES}>
                Tipe Area
              </label>
              <select
                id="area-create-type"
                disabled={creating}
                value={newType}
                onChange={(e) => setNewType(e.target.value as AreaType)}
                className={INPUT_CLASSES}
              >
                {AREA_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="area-create-session" className={LABEL_CLASSES}>
                  Sesi default (menit)
                </label>
                <input
                  id="area-create-session"
                  type="number"
                  min={5}
                  max={240}
                  disabled={creating}
                  value={newSessionMin}
                  onChange={(e) => setNewSessionMin(e.target.value)}
                  className={`${INPUT_CLASSES} tabular-time`}
                />
              </div>
              <div>
                <label htmlFor="area-create-break" className={LABEL_CLASSES}>
                  Jeda (menit)
                </label>
                <input
                  id="area-create-break"
                  type="number"
                  min={0}
                  max={120}
                  disabled={creating}
                  value={newBreakMin}
                  onChange={(e) => setNewBreakMin(e.target.value)}
                  className={`${INPUT_CLASSES} tabular-time`}
                />
              </div>
            </div>

            <Button type="submit" variant="primary" loading={creating} className="w-full">
              <PlusIcon size={16} />
              <span>{creating ? "Menyimpan..." : "Simpan Area"}</span>
            </Button>
          </form>
        </section>

        {/* Area list */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-ink">
              Daftar Area ({filteredAreas.length})
            </h2>
            <div
              role="group"
              aria-label="Filter status Area"
              className="inline-flex rounded-lg border border-border bg-sand p-1"
            >
              {(
                [
                  { id: "active", label: "Aktif" },
                  { id: "archived", label: "Diarsipkan" },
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
          ) : filteredAreas.length === 0 ? (
            <EmptyState
              icon={<FolderIcon size={20} />}
              title={
                filter === "archived"
                  ? "Belum ada Area yang diarsipkan"
                  : "Belum ada Area pada filter ini"
              }
              description={
                filter === "archived"
                  ? "Area yang diarsipkan akan tampil di sini tanpa menghapus riwayat kegiatanmu."
                  : "Buat Area baru di panel sebelah kiri untuk mengelompokkan kegiatanmu."
              }
            />
          ) : (
            <div className="space-y-3">
              {filteredAreas.map((area) => {
                const archiveCheck = canArchiveArea(area);
                const isEditing = editingArea?.id === area.id;

                return (
                  <article
                    key={area.id}
                    className="rounded-xl border border-border bg-surface p-4"
                  >
                    {isEditing ? (
                      <form onSubmit={handleSaveEdit} className="space-y-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label htmlFor={`edit-name-${area.id}`} className={LABEL_CLASSES}>
                              Nama Area
                            </label>
                            <input
                              id={`edit-name-${area.id}`}
                              type="text"
                              maxLength={80}
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              disabled={savingEdit}
                              className={INPUT_CLASSES}
                            />
                          </div>
                          <div>
                            <label htmlFor={`edit-type-${area.id}`} className={LABEL_CLASSES}>
                              Tipe Area
                            </label>
                            <select
                              id={`edit-type-${area.id}`}
                              value={editType}
                              onChange={(e) => setEditType(e.target.value as AreaType)}
                              disabled={savingEdit}
                              className={INPUT_CLASSES}
                            >
                              {AREA_TYPE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`edit-session-${area.id}`} className={LABEL_CLASSES}>
                              Sesi default (menit)
                            </label>
                            <input
                              id={`edit-session-${area.id}`}
                              type="number"
                              min={5}
                              max={240}
                              value={editSessionMin}
                              onChange={(e) => setEditSessionMin(e.target.value)}
                              disabled={savingEdit}
                              className={`${INPUT_CLASSES} tabular-time`}
                            />
                          </div>
                          <div>
                            <label htmlFor={`edit-break-${area.id}`} className={LABEL_CLASSES}>
                              Jeda (menit)
                            </label>
                            <input
                              id={`edit-break-${area.id}`}
                              type="number"
                              min={0}
                              max={120}
                              value={editBreakMin}
                              onChange={(e) => setEditBreakMin(e.target.value)}
                              disabled={savingEdit}
                              className={`${INPUT_CLASSES} tabular-time`}
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setEditingArea(null)}
                            disabled={savingEdit}
                          >
                            Batal
                          </Button>
                          <Button type="submit" variant="primary" size="sm" loading={savingEdit}>
                            {savingEdit ? "Menyimpan..." : "Simpan Perubahan"}
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-semibold text-ink break-words">
                              {area.display_name}
                            </h3>
                            {area.is_default && (
                              <StatusPill tone="primary">Area Default</StatusPill>
                            )}
                            <StatusPill tone={area.status === "active" ? "sage" : "neutral"}>
                              {area.status === "active" ? "Aktif" : "Diarsipkan"}
                            </StatusPill>
                          </div>

                          <p className="tabular-time text-xs text-muted">
                            {getAreaTypeLabel(area.type)} · Sesi default{" "}
                            {area.planning_defaults.default_session_minutes} menit · Jeda{" "}
                            {area.planning_defaults.break_minutes} menit
                          </p>
                          <p className="font-mono text-[11px] text-muted">
                            id: {area.id} · v{area.version}
                          </p>
                          {area.is_default && (
                            <p className="text-xs text-muted">
                              {activeAreasCount <= 1
                                ? "Area default tidak dapat diarsipkan sebelum ada Area aktif lain."
                                : "Area default dapat diarsipkan karena sudah ada Area aktif lain."}
                            </p>
                          )}
                        </div>

                        {area.status === "active" && (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => openEdit(area)}
                            >
                              <EditIcon size={14} />
                              <span>Ubah</span>
                            </Button>
                            <Button
                              variant="danger-outline"
                              size="sm"
                              disabled={!archiveCheck.allowed}
                              title={archiveCheck.reason}
                              onClick={() => setArchiveTarget(area)}
                            >
                              <ArchiveIcon size={14} />
                              <span>Arsipkan</span>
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

      <ConfirmDialog
        open={archiveTarget !== null}
        title={`Arsipkan Area "${archiveTarget?.display_name ?? ""}"?`}
        description="Area yang diarsipkan tidak akan muncul sebagai pilihan aktif untuk draft baru."
        impactNote="Arsip bersifat soft-delete. Kegiatan yang sudah terdaftar pada Area ini tidak dihapus."
        confirmLabel="Ya, Arsipkan Area"
        loading={archiving}
        onConfirm={handleConfirmArchive}
        onCancel={() => setArchiveTarget(null)}
      />
    </div>
  );
}
