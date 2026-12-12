import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { PlanDraft, PlanRevision } from "@malamin/core";
import { api, ApiError } from "../api/client";
import { Button, ErrorBanner, INPUT_CLASSES, LABEL_CLASSES } from "./ui";
import { CloseIcon, RefreshIcon } from "./Icons";
import { formatDateTimeInZone } from "../utils/time";

export interface ReplanModalProps {
  open: boolean;
  timezone: string;
  activeRevision: PlanRevision | null;
  expectedContextVersion: number;
  onClose: () => void;
  onDraft: (draft: PlanDraft) => void;
}

function toUtcIso(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function ReplanModal({
  open,
  timezone,
  activeRevision,
  expectedContextVersion,
  onClose,
  onDraft
}: ReplanModalProps) {
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const previousFocus =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    setReason("");
    setError(null);
    setSubmitting(false);
    dialogRef.current?.focus();
    return () => {
      previousFocus?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const windowStart = new Date(Date.now() + 5 * 60_000);
  const revisionEnd = activeRevision ? Date.parse(activeRevision.window.end_at) : 0;
  const windowEnd = new Date(
    Math.max(Date.now() + 7 * 24 * 60 * 60_000, Number.isFinite(revisionEnd) ? revisionEnd : 0)
  );

  const submit = async () => {
    const trimmed = reason.trim();
    if (!trimmed) {
      setError("Tuliskan apa yang berubah atau mengganggu rencana.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const draft = await api.createReplan({
        reason: trimmed,
        window: {
          start_at: toUtcIso(windowStart),
          end_at: toUtcIso(windowEnd),
          timezone
        },
        expected_context_version: expectedContextVersion,
        distribution: "auto"
      });
      onDraft(draft);
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyusun draft rencana baru.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (!submitting) onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4"
      role="presentation"
      onKeyDown={handleKeyDown}
      onClick={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="replan-title"
        tabIndex={-1}
        className="w-full max-w-lg rounded-2xl border border-border bg-surface p-5 shadow-xl outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="replan-title" className="text-lg font-semibold text-ink">
              Susun ulang rencana
            </h2>
            <p className="mt-1 text-sm text-muted">
              Rencana lama tetap tersimpan. Rencana baru tetap memerlukan persetujuanmu.
            </p>
          </div>
          <button
            type="button"
            aria-label="Tutup susun ulang rencana"
            className="rounded-lg p-1.5 text-muted hover:bg-sand hover:text-ink"
            onClick={onClose}
            disabled={submitting}
          >
            <CloseIcon size={17} />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <ErrorBanner error={error} onDismiss={() => setError(null)} />
          <p className="rounded-lg border border-border bg-sand/40 p-2.5 text-xs text-muted">
            Jendela baru: {formatDateTimeInZone(toUtcIso(windowStart), timezone)} sampai{" "}
            {formatDateTimeInZone(toUtcIso(windowEnd), timezone)}.
          </p>
          <label className="block">
            <span className={LABEL_CLASSES}>Apa yang berubah?</span>
            <textarea
              className={`${INPUT_CLASSES} min-h-24`}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={500}
              placeholder="Contoh: sesi tadi baru sebagian, besok ada rapat baru."
              autoFocus
            />
          </label>
          {!activeRevision ? (
            <p className="text-xs text-ink-danger">
              Belum ada rencana aktif. Buat rencana dari kartu kegiatan terlebih dahulu.
            </p>
          ) : null}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Batal
          </Button>
          <Button
            variant="primary"
            onClick={() => void submit()}
            loading={submitting}
            disabled={!activeRevision}
          >
            <RefreshIcon size={15} /> Buat draft baru
          </Button>
        </div>
      </div>
    </div>
  );
}
