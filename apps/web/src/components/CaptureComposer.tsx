import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type {
  AiStatusResponse,
  CaptureClarificationQuestion,
  CaptureProviderStatus,
  CaptureResponse
} from "@malamin/core";
import { api, ApiError } from "../api/client";
import { AlertIcon, CloseIcon, DraftsIcon, PlusIcon } from "./Icons";
import { Button, ErrorBanner, INPUT_CLASSES, StatusPill } from "./ui";

export interface CaptureComposerProps {
  timezone: string;
  onDraftCreated: (response: CaptureResponse) => void;
  onQuickCreateActivity: () => void;
  onOpenSettings: () => void;
}

interface ClarificationState {
  clarificationId: string;
  originalText: string;
  questions: CaptureClarificationQuestion[];
  providerStatus: CaptureProviderStatus;
  providerErrorCode: string | null;
  providerErrorMessage: string | null;
  assumptions: string[];
}

interface OutOfScopeState {
  explanation: string;
  nearestAction: string | null;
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
  if (message) {
    return "Provider AI gagal memproses permintaan ini. Hasil di bawah dibuat oleh parser lokal; detail teknis tersimpan di audit.";
  }
  return null;
}

function providerStatusNotice(
  status: CaptureProviderStatus,
  errorCode: string | null,
  errorMessage: string | null
): string | null {
  if (status === "not_configured") {
    return "Mode deterministik lokal: diproses oleh parser bawaan (tanpa AI).";
  }
  if (status === "unavailable") {
    return providerErrorNotice(errorCode, errorMessage) ??
      "Provider AI sedang tidak tersedia; diproses oleh parser deterministik lokal.";
  }
  return null;
}

export function CaptureComposer({
  timezone,
  onDraftCreated,
  onQuickCreateActivity,
  onOpenSettings
}: CaptureComposerProps) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [clarification, setClarification] = useState<ClarificationState | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [outOfScope, setOutOfScope] = useState<OutOfScopeState | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);
  const [aiStatusFailed, setAiStatusFailed] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const submittingRef = useRef(false);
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
  const canSubmit = !submitting && trimmedText.length > 0;

  const submitCapture = async () => {
    if (!trimmedText || submittingRef.current) return;

    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    setOutOfScope(null);

    try {
      const activeAnswers: Record<string, string> = {};
      if (clarification) {
        for (const q of clarification.questions) {
          const val = (answers[q.id] ?? "").trim();
          if (val.length > 0) {
            activeAnswers[q.id] = val;
          }
        }
      }

      const response = await api.createCapture({
        text: clarification ? clarification.originalText : trimmedText,
        timezone,
        source: "web",
        ...(clarification
          ? {
              clarification_id: clarification.clarificationId,
              answers: activeAnswers
            }
          : {})
      });

      if (response.disposition === "draft_created" && response.draft) {
        setText("");
        setClarification(null);
        setAnswers({});
        setOutOfScope(null);
        onDraftCreated(response);
        return;
      }

      if (response.disposition === "needs_clarification" && response.clarification_id) {
        const limitedQuestions = response.questions.slice(0, 3);
        setClarification({
          clarificationId: response.clarification_id,
          originalText: clarification ? clarification.originalText : trimmedText,
          questions: limitedQuestions,
          providerStatus: response.provider_status,
          providerErrorCode: response.provider_error?.code ?? null,
          providerErrorMessage: response.provider_error?.message ?? null,
          assumptions: response.assumptions
        });
        setAnswers((prev) => {
          const next: Record<string, string> = {};
          for (const q of limitedQuestions) {
            next[q.id] = prev[q.id] ?? "";
          }
          return next;
        });
        return;
      }

      if (response.disposition === "out_of_scope") {
        setClarification(null);
        setAnswers({});
        setOutOfScope({
          explanation:
            response.explanation ??
            "Permintaan ini berada di luar batas MalamIn sebagai perencana aktivitas.",
          nearestAction: response.nearest_action
        });
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err
          : "Gagal memproses tangkapan kegiatan. Periksa koneksi server lokal lalu coba lagi."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitCapture();
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.currentTarget.blur();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void submitCapture();
    }
  };

  const handleResetClarification = () => {
    setClarification(null);
    setAnswers({});
    setError(null);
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
      className="rounded-xl border border-border bg-surface p-5 space-y-3"
    >
      <form onSubmit={handleFormSubmit} className="space-y-3" noValidate>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="nl-capture-input" className="text-base font-semibold text-ink">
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
            <span>Mode deterministik</span>
          ) : activeSelection ? (
            <span className="font-medium text-ink">
              Provider: {activeSelection.provider} · {activeSelection.model}
            </span>
          ) : configuredProviderIds.size > 0 ? (
            <>
              <span>Key tersimpan, model belum dipilih — AI belum aktif</span>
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
              <span>Mode deterministik — belum ada provider AI terhubung</span>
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
          onChange={(e) => {
            setText(e.target.value);
            if (clarification) {
              setClarification(null);
              setAnswers({});
            }
            if (outOfScope) {
              setOutOfScope(null);
            }
          }}
          onKeyDown={handleTextareaKeyDown}
          disabled={submitting}
          maxLength={4000}
          placeholder="Contoh: Presentasi etika minggu depan jam 10, baru punya judul dan malam ini bisa fokus 45 menit"
          className="w-full min-h-[68px] max-h-[240px] resize-none overflow-y-auto rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-sm leading-5 text-ink placeholder:text-muted/80 focus:border-primary focus:bg-surface disabled:opacity-60"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted">
            Tekan <span className="font-mono text-[11px]">Ctrl/Cmd+Enter</span> untuk kirim ·{" "}
            <span className="font-mono text-[11px]">Esc</span> untuk lepas fokus
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              variant="primary"
              disabled={!canSubmit}
              loading={submitting}
              className="min-w-[120px]"
            >
              <span>
                {submitting
                  ? "Menyusun..."
                  : clarification
                    ? "Lanjutkan Draft"
                    : "Buat Draft"}
              </span>
            </Button>
          </div>
        </div>
      </form>

      <ErrorBanner
        error={error}
        onRetry={() => void submitCapture()}
        onDismiss={() => setError(null)}
        retryLabel="Coba Kirim Lagi"
      />

      {clarification && (
        <div
          role="region"
          aria-label="Pertanyaan klarifikasi"
          className="rounded-xl bg-sand p-4 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-ink">
                Perlu klarifikasi singkat ({clarification.questions.length} pertanyaan)
              </p>
              {clarificationNotice && (
                <p className="text-xs text-muted">{clarificationNotice}</p>
              )}
            </div>
            <button
              type="button"
              onClick={handleResetClarification}
              disabled={submitting}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-muted hover:bg-surface hover:text-ink cursor-pointer"
            >
              <CloseIcon size={14} />
              <span>Batal</span>
            </button>
          </div>

          <div className="space-y-2.5">
            {clarification.questions.map((q, index) => (
              <div key={q.id} className="space-y-1">
                <label
                  htmlFor={`clarify-${q.id}`}
                  className="block text-xs font-semibold text-ink"
                >
                  {q.question}
                </label>
                <input
                  ref={index === 0 ? firstClarifyInputRef : undefined}
                  id={`clarify-${q.id}`}
                  type="text"
                  value={answers[q.id] ?? ""}
                  onChange={(e) =>
                    setAnswers((prev) => ({
                      ...prev,
                      [q.id]: e.target.value
                    }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void submitCapture();
                    }
                  }}
                  disabled={submitting}
                  placeholder={
                    q.field === "deadline"
                      ? "Contoh: besok jam 17:00 atau 2026-11-28 17:00"
                      : q.field === "estimate_minutes"
                        ? "Contoh: 60 menit"
                        : "Tulis jawaban singkat..."
                  }
                  className={INPUT_CLASSES}
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleResetClarification}
              disabled={submitting}
            >
              Mulai Ulang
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
              onClick={() => setOutOfScope(null)}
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
