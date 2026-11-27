import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type {
  AiStatusResponse,
  CaptureClarificationQuestion,
  CaptureProviderStatus
} from "@malamin/core";
import { api } from "../api/client";
import type { CaptureController } from "../hooks/useCaptureController";
import { AgentWorkingIndicator } from "./AgentWorkingIndicator";
import { AlertIcon, CloseIcon, DraftsIcon, PlusIcon } from "./Icons";
import { Button, ErrorBanner, INPUT_CLASSES, StatusPill } from "./ui";

export interface CaptureComposerProps {
  controller: CaptureController;
  onQuickCreateActivity: () => void;
  onOpenSettings: () => void;
}

const MAX_TEXTAREA_HEIGHT_PX = 240;

function providerErrorNotice(
  code: string | null,
  message: string | null
): string | null {
  if (code === "rate_limited") {
    return "Kuota model AI ini habis. Pilih model lain di Pengaturan; hasil di bawah tetap dibuat oleh parser lokal.";
  }
  if (code === "model_access_disabled") {
    return "Akses model ini dimatikan di akun provider. Aktifkan modelnya di konsol provider (mis. OpenCode → Models), lalu pilih ulang model di Pengaturan. Hasil di bawah memakai parser lokal.";
  }
  if (code === "auth") {
    return "Provider menolak key ini. Periksa key di Pengaturan; hasil di bawah memakai parser lokal.";
  }
  if (code === "model_unavailable") {
    return "Model AI ini tidak tersedia lagi. Pilih model lain di Pengaturan.";
  }
  if (code === "timeout") {
    return "Provider AI tidak merespons tepat waktu. Hasil di bawah memakai parser lokal.";
  }
  if (message?.trim()) {
    return message.trim();
  }
  return null;
}

function clarificationQuickChips(question: CaptureClarificationQuestion): string[] {
  if (question.field === "estimate_minutes") {
    return ["30 menit", "45 menit", "60 menit", "90 menit", "2 jam"];
  }
  if (question.field === "deadline" || question.field === "time_window") {
    return ["Malam ini", "Besok pagi", "Besok sore"];
  }
  return [];
}

function providerStatusNotice(
  status: CaptureProviderStatus,
  errorCode: string | null,
  errorMessage: string | null
): string | null {
  if (status === "not_configured") {
    return "Draft dibuat oleh parser lokal MalamIn tanpa AI.";
  }
  if (status === "partial") {
    return "AI sudah menyusun draft, tetapi langkah akhir belum selesai. Draft tetap bisa diperiksa.";
  }
  if (status === "unavailable") {
    return providerErrorNotice(errorCode, errorMessage) ??
      "AI tidak dapat dipakai saat ini; draft dibuat oleh parser lokal MalamIn.";
  }
  return null;
}

export function CaptureComposer({
  controller,
  onQuickCreateActivity,
  onOpenSettings
}: CaptureComposerProps) {
  const {
    text,
    setText,
    submitting,
    activity,
    error,
    clearError,
    clarification,
    answers,
    setAnswer,
    outOfScope,
    clearOutOfScope,
    submitCapture,
    reset
  } = controller;
  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);
  const [aiStatusFailed, setAiStatusFailed] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const firstClarifyInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getAiStatus()
      .then((res) => {
        if (!active) return;
        setAiStatus(res);
        setAiStatusFailed(false);
      })
      .catch(() => {
        if (!active) return;
        setAiStatus(null);
        setAiStatusFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const syncTextareaHeight = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(Math.max(el.scrollHeight, 68), MAX_TEXTAREA_HEIGHT_PX);
    el.style.height = `${nextHeight}px`;
  };

  useEffect(() => {
    syncTextareaHeight();
  }, [text]);

  useEffect(() => {
    if (clarification && clarification.questions.length > 0) {
      firstClarifyInputRef.current?.focus();
    }
  }, [clarification?.clarificationId]);

  const trimmedText = text.trim();
  const canSubmit =
    !submitting && !controller.agentCapture && (Boolean(clarification) || trimmedText.length > 0);

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitCapture();
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.currentTarget.blur();
      return;
    }
    if (
      !clarification &&
      !controller.agentCapture &&
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      void submitCapture();
    }
  };

  const handleResetClarification = () => {
    reset({ keepText: true });
    textareaRef.current?.focus();
  };

  const clarificationNotice = clarification
    ? providerStatusNotice(
        clarification.providerStatus,
        clarification.providerErrorCode,
        clarification.providerErrorMessage
      )
    : null;

  const configuredProviderIds = new Set(
    (aiStatus?.providers ?? []).filter((p) => p.configured).map((p) => p.provider)
  );
  const activeSelection =
    aiStatus?.selection && configuredProviderIds.has(aiStatus.selection.provider)
      ? aiStatus.selection
      : null;

  return (
    <section
      aria-label="Tangkap kegiatan dengan bahasa alami"
      className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-3"
    >
      <form onSubmit={handleFormSubmit} className="space-y-3" noValidate>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="nl-capture-input" className="text-sm sm:text-base font-semibold text-ink">
            Tangkap kegiatan dengan bahasa alami
          </label>
          <StatusPill tone="draft" icon={<DraftsIcon size={12} />}>
            Masuk sebagai Draft
          </StatusPill>
        </div>

        <div
          data-testid="composer-mode-indicator"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sand px-3 py-1.5 text-xs text-muted"
        >
          {aiStatusFailed ? (
            <span>Mode lokal</span>
          ) : activeSelection ? (
            <>
              <span className="font-medium text-ink">
                AI dipilih: {activeSelection.provider} · {activeSelection.model}
              </span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="font-semibold text-primary hover:underline cursor-pointer"
              >
                Pengaturan AI
              </button>
            </>
          ) : configuredProviderIds.size > 0 ? (
            <>
              <span>Kunci tersimpan, model belum dipilih — koneksi belum diuji</span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="font-semibold text-primary hover:underline cursor-pointer"
              >
                Pilih model di Pengaturan
              </button>
            </>
          ) : (
            <>
              <span>Mode lokal — belum ada provider AI yang dipilih</span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="font-semibold text-primary hover:underline cursor-pointer"
              >
                Hubungkan di Pengaturan
              </button>
            </>
          )}
        </div>

        <textarea
          ref={textareaRef}
          id="nl-capture-input"
          rows={2}
          value={text}
          readOnly={Boolean(clarification)}
          onChange={(e) => {
            if (clarification) return;
            setText(e.target.value);
          }}
          onKeyDown={handleTextareaKeyDown}
          disabled={submitting}
          maxLength={4000}
          placeholder="Contoh: Presentasi etika minggu depan jam 10, baru punya judul dan malam ini bisa fokus 45 menit"
          className={`w-full min-h-[68px] max-h-[240px] resize-none overflow-y-auto rounded-lg border border-border px-3.5 py-2.5 text-sm leading-5 placeholder:text-muted/80 focus:border-primary disabled:opacity-60 ${
            clarification ? "bg-sand/70 text-muted cursor-default" : "bg-canvas text-ink focus:bg-surface"
          }`}
        />

        <div className="flex min-h-10 flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            {submitting ? (
              <AgentWorkingIndicator
                variant="inline"
                activity={activity}
                fallbackPhrases={[
                  "Membaca kegiatan yang kamu tulis...",
                  "Menyelesaikan waktu & menyusun draft...",
                  "Menyiapkan usulan langkah persiapan..."
                ]}
              />
            ) : clarification ? (
              <p className="text-xs text-muted">
                Jawab klarifikasi di bawah atau batalkan untuk mengubah teks.
              </p>
            ) : (
              <p className="hidden sm:block text-xs text-muted">
                Tekan <span className="font-mono text-[11px]">Enter</span> untuk kirim ·{" "}
                <span className="font-mono text-[11px]">Shift+Enter</span> baris baru ·{" "}
                <span className="font-mono text-[11px]">Esc</span> untuk lepas fokus
              </p>
            )}
          </div>
          {!clarification && (
            <div className="flex flex-wrap items-center gap-2 shrink-0 ml-auto">
              <Button
                type="submit"
                variant="primary"
                disabled={!canSubmit}
                loading={submitting}
                className="min-w-[120px]"
              >
                <span>{submitting ? "Menyusun..." : "Buat Draft"}</span>
              </Button>
            </div>
          )}
        </div>
      </form>

      <ErrorBanner
        error={error}
        onRetry={() => void submitCapture()}
        onDismiss={clearError}
        retryLabel="Coba Kirim Lagi"
      />

      {clarification && (
        <div
          role="region"
          aria-label="Pertanyaan klarifikasi"
          className="rounded-xl bg-sand p-4 space-y-3"
        >
          <div className="space-y-1">
            <p className="text-sm font-semibold text-ink">
              Perlu klarifikasi singkat ({clarification.questions.length} pertanyaan)
            </p>
            {clarificationNotice && (
              <p className="text-xs text-muted">{clarificationNotice}</p>
            )}
          </div>

          <div className="space-y-3">
            {clarification.questions.map((q, index) => {
              const choices =
                q.options && q.options.length > 0 ? q.options : clarificationQuickChips(q);
              return (
                <div key={q.id} className="space-y-2">
                  <label
                    htmlFor={`clarify-${q.id}`}
                    className="block text-xs font-semibold text-ink"
                  >
                    {q.question}
                  </label>
                  {choices.length > 0 && (
                    <div
                      className="flex flex-wrap gap-2"
                      role="group"
                      aria-label={`Pilihan untuk ${q.question}`}
                    >
                      {choices.map((choice) => {
                        const selected =
                          (answers[q.id] ?? "").trim().toLowerCase() === choice.toLowerCase();
                        return (
                          <button
                            key={choice}
                            type="button"
                            disabled={submitting}
                            aria-pressed={selected}
                            onClick={() => setAnswer(q.id, choice)}
                            className={`rounded-lg border px-3 py-1.5 text-xs transition-colors cursor-pointer disabled:opacity-50 ${
                              selected
                                ? "border-primary bg-primary-soft text-ink-teal font-semibold"
                                : "border-border bg-surface text-ink hover:border-primary/60"
                            }`}
                          >
                            {choice}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <input
                    ref={index === 0 ? firstClarifyInputRef : undefined}
                    id={`clarify-${q.id}`}
                    type="text"
                    value={answers[q.id] ?? ""}
                    onChange={(e) => setAnswer(q.id, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void submitCapture();
                      }
                    }}
                    disabled={submitting}
                    placeholder={
                      choices.length > 0
                        ? "Atau tulis jawaban lain..."
                        : q.field === "deadline"
                          ? "Contoh: besok jam 17:00 atau 2026-11-28 17:00"
                          : q.field === "estimate_minutes"
                            ? "Contoh: 60 menit"
                            : "Tulis jawaban singkat..."
                    }
                    className={INPUT_CLASSES}
                  />
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleResetClarification}
              disabled={submitting}
            >
              Batal &amp; ubah teks
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={submitting}
              onClick={() => void submitCapture()}
            >
              Kirim Jawaban & Buat Draft
            </Button>
          </div>
        </div>
      )}

      {outOfScope && (
        <div
          role="status"
          aria-label="Permintaan di luar batas MalamIn"
          className="rounded-xl border border-warning bg-warning-soft p-4 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <AlertIcon size={18} className="mt-0.5 shrink-0 text-ink-amber" />
              <div className="space-y-1 min-w-0">
                <p className="text-sm font-semibold text-ink">Di luar cakupan MalamIn</p>
                <p className="text-xs leading-5 text-ink-amber break-words">
                  {outOfScope.explanation}
                </p>
                {outOfScope.nearestAction && (
                  <p className="text-xs leading-5 text-ink break-words">
                    <span className="font-semibold">Aksi terdekat yang didukung: </span>
                    {outOfScope.nearestAction}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={clearOutOfScope}
              aria-label="Tutup penjelasan"
              className="rounded-lg p-1 text-ink-amber hover:bg-surface/60 cursor-pointer shrink-0"
            >
              <CloseIcon size={15} />
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={onQuickCreateActivity}>
              <PlusIcon size={14} />
              <span>Buka Form Tambah Kegiatan</span>
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
