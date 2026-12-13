import { useEffect, useRef, useState } from "react";
import type { CaptureActivity } from "@malamin/core";
import type {
  AssistantProcessSummary,
  AssistantStreamStep,
  AssistantStreamingState
} from "../hooks/useAssistantController";
import { ThreeDotsWave } from "./AgentWorkingIndicator";
import { CheckCircleIcon, ChevronRightIcon } from "./Icons";
import { MarkdownMessage } from "./MarkdownMessage";

export type AgentThinkingPanelProps =
  | {
      mode: "live";
      activity?: CaptureActivity | null;
      streamingState?: AssistantStreamingState | null;
      title?: string;
      fallbackPhrases?: readonly string[];
      defaultExpanded?: boolean;
      className?: string;
    }
  | {
      mode: "summary";
      summary: AssistantProcessSummary;
      defaultExpanded?: boolean;
      className?: string;
    };

const DEFAULT_PHRASES = [
  "Membaca konteks jadwal dan komitmenmu...",
  "Menganalisis ruang waktu yang tersedia...",
  "Menyiapkan saran atau kartu persetujuan..."
] as const;

const NON_REASONING_NOTE =
  "Model ini tidak menampilkan proses berpikir; berikut langkah yang dijalankan.";

function ProcessDetailsBody({
  steps,
  thinkingText,
  hasThinking,
  fallbackActivityLabel,
  live
}: {
  steps: readonly AssistantStreamStep[];
  thinkingText: string;
  hasThinking: boolean;
  fallbackActivityLabel?: string;
  live: boolean;
}) {
  const thinkingBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!live) return;
    const el = thinkingBoxRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [live, thinkingText]);

  return (
    <div className="mt-2.5 space-y-2.5 border-t border-border/80 pt-2.5">
      {!hasThinking && (
        <p className="text-[11px] leading-4 text-muted italic">{NON_REASONING_NOTE}</p>
      )}

      {steps.length > 0 ? (
        <ul className="space-y-1.5" aria-label="Langkah proses asisten">
          {steps.map((step) => {
            const done = step.status === "end";
            return (
              <li
                key={step.id}
                className="flex items-start gap-2 text-xs leading-4 text-ink"
              >
                {done ? (
                  <CheckCircleIcon size={14} className="mt-0.5 shrink-0 text-ink-sage" />
                ) : (
                  <span
                    aria-hidden="true"
                    className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary animate-pulse motion-reduce:animate-none"
                  />
                )}
                <span className={done ? "text-muted" : "font-medium text-ink"}>
                  {step.label}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="flex items-start gap-2 text-xs leading-4 text-muted">
          <span
            aria-hidden="true"
            className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary/70"
          />
          <span>{fallbackActivityLabel || "Menyiapkan respons asisten..."}</span>
        </div>
      )}

      {hasThinking && thinkingText.length > 0 && (
        <div
          ref={thinkingBoxRef}
          aria-label="Ringkasan pemikiran model"
          className="max-h-48 overflow-y-auto rounded-lg border border-border bg-canvas/80 p-2.5 text-xs leading-5 text-muted whitespace-pre-wrap break-words"
        >
          {thinkingText}
        </div>
      )}
    </div>
  );
}

export function AgentThinkingPanel(props: AgentThinkingPanelProps) {
  const [open, setOpen] = useState(Boolean(props.defaultExpanded));
  const [phraseIndex, setPhraseIndex] = useState(0);
  const mountTimeRef = useRef<number>(Date.now());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const isLive = props.mode === "live";
  const activityLabel = isLive ? props.activity?.label?.trim() : undefined;
  const fallbackPhrases =
    isLive && props.fallbackPhrases && props.fallbackPhrases.length > 0
      ? props.fallbackPhrases
      : DEFAULT_PHRASES;
  const phrasesRef = useRef(fallbackPhrases);
  phrasesRef.current = fallbackPhrases;

  useEffect(() => {
    if (!isLive) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => window.clearInterval(timer);
  }, [isLive]);

  useEffect(() => {
    if (!isLive || activityLabel || fallbackPhrases.length <= 1) return;
    const id = window.setInterval(() => {
      setPhraseIndex((prev) => (prev + 1) % phrasesRef.current.length);
    }, 2400);
    return () => window.clearInterval(id);
  }, [isLive, activityLabel, fallbackPhrases.length]);

  if (props.mode === "summary") {
    const { summary, className = "" } = props;
    return (
      <div className={`rounded-lg border border-border/80 bg-sand/70 px-3 py-2 ${className}`}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 text-left text-[11px] font-semibold text-primary hover:underline cursor-pointer"
        >
          <span className="tabular-time">
            Berpikir selama {summary.durationSeconds} dtk · Lihat proses
          </span>
          <ChevronRightIcon
            size={13}
            className={`shrink-0 transition-transform duration-150 motion-reduce:transition-none ${
              open ? "rotate-90" : ""
            }`}
          />
        </button>

        {open && (
          <ProcessDetailsBody
            steps={summary.steps}
            thinkingText={summary.thinkingText}
            hasThinking={summary.hasThinking}
            live={false}
          />
        )}
      </div>
    );
  }

  const {
    activity = null,
    streamingState = null,
    title = "Asisten MalamIn sedang meninjau",
    className = ""
  } = props;

  const startedAtMs = streamingState?.startedAtMs ?? mountTimeRef.current;
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  const activeLabel =
    activity?.label?.trim() ||
    fallbackPhrases[phraseIndex % fallbackPhrases.length] ||
    DEFAULT_PHRASES[0];
  const steps = streamingState?.steps ?? [];
  const thinkingText = streamingState?.thinkingText ?? "";
  const hasThinking = streamingState?.hasThinking ?? false;
  const textBuffer = streamingState?.textBuffer ?? "";

  return (
    <div
      className={`max-w-[92%] rounded-xl border border-primary/25 bg-primary-soft/35 px-4 py-3 space-y-2.5 transition-opacity duration-200 motion-reduce:transition-none ${className}`}
    >
      <span role="status" aria-live="polite" className="sr-only">
        {activeLabel}
      </span>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-primary min-w-0">
          <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:animate-none" />
            <span className="agent-pulse-soft relative inline-flex h-2 w-2 rounded-full bg-primary motion-reduce:animate-none" />
          </span>
          <span className="truncate">{title}</span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span
            aria-hidden="true"
            className="tabular-time rounded-full border border-primary/20 bg-surface/85 px-2.5 py-0.5 text-[11px] font-semibold text-primary"
          >
            Berpikir · {elapsedSeconds} dtk
          </span>
          <ThreeDotsWave />
        </div>
      </div>

      <p
        key={activeLabel}
        className="agent-label-fade text-xs leading-5 text-ink motion-reduce:animate-none"
      >
        {activeLabel}
      </p>

      <div aria-hidden="true" className="h-1 w-full overflow-hidden rounded-full bg-primary-soft">
        <div className="agent-shimmer-bar h-full w-1/3 rounded-full bg-primary/60 motion-reduce:animate-none" />
      </div>

      <div>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
        >
          <ChevronRightIcon
            size={13}
            className={`transition-transform duration-150 motion-reduce:transition-none ${
              open ? "rotate-90" : ""
            }`}
          />
          <span>{open ? "Sembunyikan proses" : "Lihat proses"}</span>
        </button>

        {open && (
          <ProcessDetailsBody
            steps={steps}
            thinkingText={thinkingText}
            hasThinking={hasThinking}
            fallbackActivityLabel={activeLabel}
            live={true}
          />
        )}
      </div>

      {textBuffer.length > 0 && (
        <div className="rounded-lg border border-border bg-surface px-3.5 py-2.5">
          <MarkdownMessage content={textBuffer} />
        </div>
      )}
    </div>
  );
}
