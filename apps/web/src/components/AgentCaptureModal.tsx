import { useEffect, useRef, type KeyboardEvent } from "react";
import type { CaptureController } from "../hooks/useCaptureController";
import { ModelSwitcher } from "./ModelSwitcher";

function formatRange(start: string | null, end: string | null, timezone: string): string {
  if (!start) return "Belum ada rentang waktu";
  const formatter = new Intl.DateTimeFormat("id-ID", {
    timeZone: timezone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
  const startLabel = formatter.format(new Date(start));
  if (!end) return startLabel;
  const endTime = new Intl.DateTimeFormat("id-ID", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(new Date(end));
  return `${startLabel}–${endTime}`;
}

export function AgentCaptureModal({
  controller,
  timezone
}: {
  controller: CaptureController;
  timezone: string;
}) {
  const agent = controller.agentCapture;
  const open = agent !== null;
  const dialogRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    dialogRef.current?.focus();
    return () => {
      previousFocusRef.current?.focus?.();
    };
  }, [open]);

  if (!agent) return null;
  const proposal = agent.session.proposal;
  const questions = agent.session.questions;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (!controller.submitting) controller.reset({ keepText: true });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-4 sm:items-center"
      onKeyDown={handleKeyDown}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Konfirmasi AI MalamIn"
        tabIndex={-1}
        className="w-full max-w-lg rounded-xl border border-border bg-surface p-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Agen AI MalamIn</p>
            <h2 className="mt-1 text-lg font-semibold text-ink">
              {questions.length > 0 ? "AI butuh satu klarifikasi" : "Setujui rencana kegiatan"}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Tutup konfirmasi AI"
            onClick={() => controller.reset({ keepText: true })}
            className="rounded-lg border border-border px-2.5 py-1 text-sm text-muted hover:text-ink"
          >
            ×
          </button>
        </div>
        <div className="mt-2.5 flex justify-start">
          <ModelSwitcher />
        </div>

        {questions.length > 0 && (
          <div className="mt-4 space-y-4">
            {questions.map((question) => (
              <div key={question.id} className="space-y-2">
                <label htmlFor={`agent-q-${question.id}`} className="block text-sm font-medium text-ink">
                  {question.question}
                </label>
                {question.options && question.options.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {question.options.map((option) => (
                      <button
                        key={option}
                        type="button"
                        onClick={() => controller.setAgentAnswer(question.id, option)}
                        className={`rounded-lg border px-3 py-1.5 text-xs ${
                          agent.answers[question.id] === option
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border text-muted hover:text-ink"
                        }`}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  id={`agent-q-${question.id}`}
                  type="text"
                  value={agent.answers[question.id] ?? ""}
                  onChange={(event) => controller.setAgentAnswer(question.id, event.target.value)}
                  className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-ink focus:border-primary"
                  placeholder="Tulis jawaban…"
                />
              </div>
            ))}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => controller.reset({ keepText: true })}
                className="rounded-lg border border-border px-3 py-2 text-sm text-muted hover:text-ink"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={controller.submitting}
                onClick={() => void controller.submitAgentAnswers()}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                {controller.submitting ? "Mengirim ke AI…" : "Kirim ke AI"}
              </button>
            </div>
          </div>
        )}

        {proposal && (
          <div className="mt-4 space-y-4">
            <div className="rounded-lg border border-border bg-surface-secondary p-4">
              <p className="text-base font-semibold text-ink">{proposal.title}</p>
              <p className="mt-1 text-sm text-muted">
                {formatRange(proposal.start_at, proposal.end_at, timezone)}
              </p>
              {proposal.notes && <p className="mt-2 text-sm text-muted">{proposal.notes}</p>}
            </div>

            <div>
              <p className="text-sm font-medium text-ink">Langkah persiapan</p>
              {proposal.steps.length === 0 ? (
                <p className="mt-1 text-sm text-muted">
                  AI tidak mengusulkan langkah persiapan untuk kegiatan ini.
                </p>
              ) : (
                <ol className="mt-2 space-y-1.5 text-sm text-ink">
                  {proposal.steps.map((step) => (
                    <li key={`${step.order}-${step.title}`} className="flex justify-between gap-3">
                      <span>
                        {step.order}. {step.title}
                      </span>
                      <span className="shrink-0 text-muted">{step.estimated_minutes} mnt</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <p className="text-xs text-muted">
              Jika kamu menyetujui, jawaban ini dikirim kembali ke agen AI. Agen lalu memanggil tool
              penyimpanan; server tetap memvalidasi konflik jadwal dan menyimpan secara atomik.
            </p>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={controller.submitting}
                onClick={() => void controller.confirmAgentCapture(false)}
                className="rounded-lg border border-border px-3 py-2 text-sm text-muted hover:text-ink disabled:opacity-60"
              >
                Tolak
              </button>
              <button
                type="button"
                disabled={controller.submitting}
                onClick={() => void controller.confirmAgentCapture(true)}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                {controller.submitting ? "Agen AI menyimpan…" : "Setujui & minta AI simpan"}
              </button>
            </div>
          </div>
        )}

        {controller.submitting && controller.cancelSubmit && (
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={() => controller.cancelSubmit?.()}
              className="rounded-lg border border-danger/40 px-3 py-2 text-sm font-medium text-danger hover:bg-danger/5"
            >
              Hentikan
            </button>
          </div>
        )}

        {controller.error && (
          <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">
            {controller.error instanceof Error ? controller.error.message : controller.error}
          </p>
        )}
      </section>
    </div>
  );
}
