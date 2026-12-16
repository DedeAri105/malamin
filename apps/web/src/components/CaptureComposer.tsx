import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { AiStatusResponse } from "@malamin/core";
import { api } from "../api/client";
import type { CaptureController } from "../hooks/useCaptureController";
import { CaptureThinkingCard } from "./CaptureThinkingCard";
import { ModelSwitcher } from "./ModelSwitcher";
import { AlertIcon, CloseIcon, PlusIcon } from "./Icons";
import {
  Button,
  ErrorBanner,
  ProviderNotConfiguredCard,
  isProviderNotConfigured
} from "./ui";

export interface CaptureComposerProps {
  controller: CaptureController;
  onQuickCreateActivity: () => void;
  onOpenSettings: () => void;
}

const MAX_TEXTAREA_HEIGHT_PX = 240;
const MIN_TEXTAREA_HEIGHT_PX = 80;

const EXAMPLE_CHIPS = [
  "Ujian Jumat 13.00–15.00",
  "Kondangan Sabtu 19.00",
  "Fokus nugas 45 menit malam ini"
] as const;

const THINKING_PHRASES = [
  "Membaca kegiatan yang kamu tulis...",
  "Menyelesaikan waktu & menyusun draft...",
  "Menyiapkan usulan langkah persiapan..."
] as const;

export function CaptureComposer({
  controller,
  onQuickCreateActivity,
  onOpenSettings
}: CaptureComposerProps) {
  const {
    text,
    setText,
    submitting,
    error,
    clearError,
    outOfScope,
    clearOutOfScope,
    submitCapture
  } = controller;
  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);
  const [aiStatusFailed, setAiStatusFailed] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [textareaOverflowAuto, setTextareaOverflowAuto] = useState(false);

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
    const atMax = el.scrollHeight > MAX_TEXTAREA_HEIGHT_PX;
    const nextHeight = Math.min(
      Math.max(el.scrollHeight, MIN_TEXTAREA_HEIGHT_PX),
      MAX_TEXTAREA_HEIGHT_PX
    );
    el.style.height = `${nextHeight}px`;
    setTextareaOverflowAuto(atMax);
  };

  useEffect(() => {
    syncTextareaHeight();
  }, [text]);

  const trimmedText = text.trim();
  const canSubmit = !submitting && !controller.agentCapture && trimmedText.length > 0;
  const agentCapture = controller.agentCapture;
  const hasRenderableAgentCapture =
    agentCapture !== null &&
    ((agentCapture.session.status === "waiting_for_user" &&
      (agentCapture.session.questions?.length ?? 0) > 0) ||
      (agentCapture.session.status === "waiting_for_confirmation" &&
        agentCapture.session.proposal !== null));
  const staleAgentCapture =
    !submitting && agentCapture !== null && !hasRenderableAgentCapture;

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

  const configuredProviderIds = new Set(
    (aiStatus?.providers ?? []).filter((p) => p.configured).map((p) => p.provider)
  );
  const activeSelection =
    aiStatus?.selection && configuredProviderIds.has(aiStatus.selection.provider)
      ? aiStatus.selection
      : null;

  return (
    <section
      className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-3"
    >
      <form onSubmit={handleFormSubmit} className="space-y-3" noValidate>
        <label htmlFor="nl-capture-input" className="block text-sm sm:text-base font-semibold text-ink">
          Ada rencana atau kegiatan apa?
        </label>

        <div
          data-testid="composer-mode-indicator"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sand px-3 py-1.5 text-xs text-muted"
        >
          {aiStatusFailed ? (
            <>
              <span>Status AI tidak tersedia</span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="font-semibold text-primary hover:underline cursor-pointer"
              >
                Buka Pengaturan AI
              </button>
            </>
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
              <span>AI belum dikonfigurasi (BYOK)</span>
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
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleTextareaKeyDown}
          disabled={submitting}
          maxLength={4000}
          placeholder="Contoh: Ujian Jumat 13.00–15.00, atau fokus nugas 45 menit malam ini"
          className={`w-full min-h-[80px] max-h-[240px] resize-none ${textareaOverflowAuto ? "overflow-y-auto" : "overflow-y-hidden"} rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-sm leading-5 text-ink placeholder:text-muted/80 focus:border-primary focus:bg-surface disabled:opacity-60`}
        />

        {submitting && <CaptureThinkingCard fallbackPhrases={THINKING_PHRASES} />}

        <div className="flex min-h-10 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
            <ModelSwitcher placement="bottom" />
            {submitting ? null : (
              <p className="hidden sm:block text-xs text-muted">
                Tekan <span className="font-mono text-[11px]">Enter</span> untuk kirim ·{" "}
                <span className="font-mono text-[11px]">Shift+Enter</span> baris baru ·{" "}
                <span className="font-mono text-[11px]">Esc</span> untuk lepas fokus
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0 ml-auto">
            {submitting && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => controller.cancelSubmit?.()}
              >
                Hentikan
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              disabled={!canSubmit}
              loading={submitting}
              className="min-w-[120px]"
            >
              <span>{submitting ? "Menyusun..." : "Jadwalkan"}</span>
            </Button>
          </div>
        </div>

        {!submitting && (
          <div className="flex flex-wrap gap-2" aria-label="Contoh kegiatan">
            {EXAMPLE_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => {
                  setText(chip);
                  textareaRef.current?.focus();
                }}
                className="rounded-full border border-border bg-canvas px-3 py-1.5 text-xs font-medium text-ink hover:border-primary hover:bg-surface cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>
        )}
      </form>

      {staleAgentCapture && (
        <div
          role="status"
          aria-live="polite"
          data-testid="stale-capture-status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning bg-warning-soft px-3.5 py-3 text-xs text-ink"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:animate-none" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary" />
            </span>
            <span className="font-semibold leading-5">
              Sesi AI berhenti tanpa pertanyaan atau usulan yang bisa ditindaklanjuti.
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => controller.reset({ keepText: true })}
          >
            Reset
          </Button>
        </div>
      )}

      {!isProviderNotConfigured(error) && (
        <ErrorBanner
          error={error}
          onRetry={() => void submitCapture()}
          onDismiss={clearError}
          retryLabel="Coba Kirim Lagi"
        />
      )}
      <ProviderNotConfiguredCard
        error={error}
        onOpenSettings={onOpenSettings}
        onDismiss={clearError}
      />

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
