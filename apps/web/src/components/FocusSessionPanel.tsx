import { useEffect, useMemo, useState } from "react";
import type {
  FinishFocusSessionResponse,
  OutcomeResult,
  TodayFocusItem
} from "@malamin/core";
import { api, ApiError } from "../api/client";
import { Button, ErrorBanner, INPUT_CLASSES, LABEL_CLASSES, StatusPill } from "./ui";
import { CalendarClockIcon, CheckCircleIcon, ClockIcon } from "./Icons";

const OUTCOME_OPTIONS: Array<{ value: OutcomeResult; label: string; hint: string }> = [
  { value: "completed", label: "Selesai", hint: "Target sesi ini tercapai." },
  { value: "partial", label: "Sebagian", hint: "Sudah maju, tetapi belum selesai." },
  { value: "stuck", label: "Terjebak", hint: "Ada hambatan yang perlu ditinjau." },
  { value: "skipped", label: "Lewati", hint: "Sesi ini tidak dikerjakan." }
];

export interface FocusStartTarget {
  taskId: string;
  taskTitle: string;
  preparationStepId: string | null;
  planSessionId: string | null;
  detail: string;
}

export interface FocusSessionPanelProps {
  activeFocus: TodayFocusItem | null;
  startTarget: FocusStartTarget | null;
  onChanged: () => Promise<void> | void;
  onRequestReplan: () => void;
}

function formatElapsed(startedAt: string, nowMs: number): string {
  const totalSeconds = Math.max(0, Math.floor((nowMs - Date.parse(startedAt)) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

// TodayFocusItem carries no accumulated-pause field, so wall-clock elapsed
// minutes are computed straight from started_at (pause deduction = 0).
function freshElapsedMinutes(startedAt: string, atMs: number = Date.now()): number {
  return Math.max(0, Math.round((atMs - Date.parse(startedAt)) / 60_000));
}

export function FocusSessionPanel({
  activeFocus,
  startTarget,
  onChanged,
  onRequestReplan
}: FocusSessionPanelProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [starting, setStarting] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [result, setResult] = useState<OutcomeResult>("completed");
  const [actualMinutes, setActualMinutes] = useState("");
  const [notes, setNotes] = useState("");
  const [barriers, setBarriers] = useState("");
  const [error, setError] = useState<ApiError | string | null>(null);
  const [lastOutcome, setLastOutcome] = useState<FinishFocusSessionResponse["outcome"] | null>(
    null
  );

  // The interval only refreshes the display. When the tab was throttled in the
  // background, visibility/focus handlers refresh `nowMs` immediately so the
  // shown elapsed time (and the finish-form placeholder) are never stale.
  useEffect(() => {
    if (!activeFocus) return;
    const refreshNow = () => setNowMs(Date.now());
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refreshNow();
    };
    refreshNow();
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", refreshNow);
    const id = window.setInterval(refreshNow, 1000);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", refreshNow);
    };
  }, [activeFocus]);

  const elapsedMinutes = useMemo(() => {
    if (!activeFocus) return 0;
    return freshElapsedMinutes(activeFocus.started_at, nowMs);
  }, [activeFocus, nowMs]);

  const startFocus = async () => {
    if (!startTarget) return;
    setError(null);
    setStarting(true);
    try {
      await api.startFocusSession({
        task_id: startTarget.taskId,
        preparation_step_id: startTarget.preparationStepId,
        plan_session_id: startTarget.planSessionId,
        notes: ""
      });
      setLastOutcome(null);
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal memulai sesi fokus.");
    } finally {
      setStarting(false);
    }
  };

  const finishFocus = async () => {
    if (!activeFocus) return;
    // Compute wall-clock minutes fresh at submit time: the 1s display state
    // can be stale when the browser throttled the tab in the background.
    const wallClockMinutes = freshElapsedMinutes(activeFocus.started_at);
    const parsedMinutes = actualMinutes.trim() ? Number(actualMinutes) : wallClockMinutes;
    if (!Number.isInteger(parsedMinutes) || parsedMinutes < 0 || parsedMinutes > 1440) {
      setError("Durasi aktual harus 0–1440 menit.");
      return;
    }
    setError(null);
    setFinishing(true);
    try {
      const response = await api.finishFocusSession(activeFocus.id, activeFocus.version, {
        result,
        actual_minutes: parsedMinutes,
        notes,
        barriers
      });
      setLastOutcome(response.outcome);
      setFormOpen(false);
      setNotes("");
      setBarriers("");
      setActualMinutes("");
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan hasil sesi fokus.");
    } finally {
      setFinishing(false);
    }
  };

  const cancelFocus = async () => {
    if (!activeFocus) return;
    setError(null);
    setCancelling(true);
    try {
      await api.cancelFocusSession(activeFocus.id, activeFocus.version);
      setFormOpen(false);
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal membatalkan sesi fokus.");
    } finally {
      setCancelling(false);
    }
  };

  if (!activeFocus && !startTarget) {
    return lastOutcome ? (
      <OutcomeSummary outcome={lastOutcome} onRequestReplan={onRequestReplan} />
    ) : null;
  }

  return (
    <section
      aria-label="Sesi Fokus"
      className="rounded-xl border border-border bg-surface p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-ink">Sesi Fokus</h2>
        {activeFocus ? (
          <StatusPill tone="sage" icon={<ClockIcon size={12} />}>
            Berjalan · {formatElapsed(activeFocus.started_at, nowMs)}
          </StatusPill>
        ) : (
          <StatusPill tone="neutral">Belum dimulai</StatusPill>
        )}
      </div>

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      {activeFocus ? (
        <>
          <div className="space-y-1">
            <p className="text-lg font-semibold text-ink break-words">{activeFocus.task_title}</p>
            <div className="flex flex-wrap gap-1.5">
              {activeFocus.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-primary/35 bg-primary-soft px-2.5 py-0.5 text-xs font-semibold text-ink-teal"
                >
                  #{tag}
                </span>
              ))}
            </div>
            <p className="text-sm text-muted">
              Fokus pada satu kegiatan. MalamIn tidak mengerjakan tugasmu.
            </p>
          </div>

          {!formOpen ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                onClick={() => {
                  setNowMs(Date.now());
                  setFormOpen(true);
                }}
              >
                <CheckCircleIcon size={15} /> Selesai & catat hasil
              </Button>
              <Button
                variant="ghost"
                onClick={() => void cancelFocus()}
                loading={cancelling}
                disabled={finishing}
              >
                Batalkan sesi
              </Button>
            </div>
          ) : (
            <form
              className="space-y-3 rounded-xl border border-border bg-canvas p-3.5"
              onSubmit={(event) => {
                event.preventDefault();
                void finishFocus();
              }}
            >
              <fieldset>
                <legend className={LABEL_CLASSES}>Hasil sesi</legend>
                <div className="mt-1 grid gap-2 sm:grid-cols-2">
                  {OUTCOME_OPTIONS.map((option) => (
                    <label
                      key={option.value}
                      className={`flex cursor-pointer gap-2 rounded-lg border p-2.5 text-sm ${
                        result === option.value
                          ? "border-primary bg-primary-soft/40 text-ink"
                          : "border-border text-muted"
                      }`}
                    >
                      <input
                        type="radio"
                        name="focus-outcome"
                        value={option.value}
                        checked={result === option.value}
                        onChange={() => setResult(option.value)}
                      />
                      <span>
                        <span className="block font-medium text-ink">{option.label}</span>
                        <span className="block text-xs">{option.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <label className="block">
                <span className={LABEL_CLASSES}>Durasi aktual (menit)</span>
                <input
                  type="number"
                  min={0}
                  max={1440}
                  className={INPUT_CLASSES}
                  value={actualMinutes}
                  onChange={(event) => setActualMinutes(event.target.value)}
                  placeholder={String(elapsedMinutes)}
                />
              </label>
              <label className="block">
                <span className={LABEL_CLASSES}>Catatan</span>
                <textarea
                  className={`${INPUT_CLASSES} min-h-16`}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  maxLength={1000}
                  placeholder="Apa yang sudah dikerjakan?"
                />
              </label>
              {result === "partial" || result === "stuck" ? (
                <label className="block">
                  <span className={LABEL_CLASSES}>Hambatan</span>
                  <input
                    className={INPUT_CLASSES}
                    value={barriers}
                    onChange={(event) => setBarriers(event.target.value)}
                    maxLength={500}
                    placeholder="Contoh: butuh data dari dosen"
                  />
                </label>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="primary" loading={finishing}>
                  <CheckCircleIcon size={15} /> Simpan hasil
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setFormOpen(false)}
                  disabled={finishing}
                >
                  Kembali
                </Button>
              </div>
            </form>
          )}
        </>
      ) : startTarget ? (
        <>
          <div className="space-y-1">
            <p className="text-lg font-semibold text-ink break-words">
              {startTarget.taskTitle}
            </p>
            <p className="text-sm text-muted">{startTarget.detail}</p>
          </div>
          <Button variant="primary" onClick={() => void startFocus()} loading={starting}>
            <CalendarClockIcon size={15} /> Mulai fokus sekarang
          </Button>
        </>
      ) : null}

      {lastOutcome && !activeFocus ? (
        <OutcomeSummary outcome={lastOutcome} onRequestReplan={onRequestReplan} />
      ) : null}
    </section>
  );
}

function OutcomeSummary({
  outcome,
  onRequestReplan
}: {
  outcome: FinishFocusSessionResponse["outcome"];
  onRequestReplan: () => void;
}) {
  const needsReplan = outcome.result === "partial" || outcome.result === "stuck";
  const label = OUTCOME_OPTIONS.find((option) => option.value === outcome.result)?.label ??
    outcome.result;
  return (
    <div className="rounded-lg border border-border bg-sand/40 p-3 text-sm">
      <p className="font-medium text-ink">
        Hasil tercatat: {label} · {outcome.actual_minutes} menit
      </p>
      {needsReplan ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="text-xs text-muted">Rencana bisa disesuaikan dengan kondisi baru.</p>
          <Button size="sm" variant="secondary" onClick={onRequestReplan}>
            Susun ulang rencana
          </Button>
        </div>
      ) : (
        <p className="mt-1 text-xs text-muted">Jadwal aktif tidak berubah otomatis.</p>
      )}
    </div>
  );
}
