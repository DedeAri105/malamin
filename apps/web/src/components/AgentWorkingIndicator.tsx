import { useEffect, useState } from "react";
import type { CaptureActivity } from "@malamin/core";

export interface AgentWorkingIndicatorProps {
  variant: "bubble" | "inline" | "banner";
  activity?: CaptureActivity | null;
  title?: string;
  fallbackPhrases?: readonly string[];
  className?: string;
}

const DEFAULT_PHRASES = [
  "Membaca konteks jadwal dan komitmen...",
  "Menyusun usulan langkah terstruktur...",
  "Menyiapkan hasil untuk kamu tinjau..."
] as const;

export function ThreeDotsWave({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center gap-1 ${className}`}
    >
      <span className="agent-dot-1 h-1.5 w-1.5 rounded-full bg-primary" />
      <span className="agent-dot-2 h-1.5 w-1.5 rounded-full bg-primary" />
      <span className="agent-dot-3 h-1.5 w-1.5 rounded-full bg-primary" />
    </span>
  );
}

export function AgentWorkingIndicator({
  variant,
  activity = null,
  title = "Asisten MalamIn sedang bekerja",
  fallbackPhrases = DEFAULT_PHRASES,
  className = ""
}: AgentWorkingIndicatorProps) {
  const [phraseIndex, setPhraseIndex] = useState(0);

  useEffect(() => {
    if (activity?.label || fallbackPhrases.length <= 1) return;
    const id = window.setInterval(() => {
      setPhraseIndex((prev) => (prev + 1) % fallbackPhrases.length);
    }, 2400);
    return () => window.clearInterval(id);
  }, [activity?.label, fallbackPhrases]);

  const activeLabel =
    activity?.label?.trim() ||
    fallbackPhrases[phraseIndex % fallbackPhrases.length] ||
    DEFAULT_PHRASES[0];

  if (variant === "inline") {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`flex items-center gap-2.5 text-xs text-ink min-w-0 ${className}`}
      >
        <ThreeDotsWave className="shrink-0" />
        <span key={activeLabel} className="agent-label-fade font-medium truncate motion-reduce:animate-none">
          {activeLabel}
        </span>
      </div>
    );
  }

  if (variant === "banner") {
    return (
      <div className={`flex items-center gap-2.5 min-w-0 ${className}`}>
        <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-55 motion-reduce:animate-none" />
          <span className="agent-pulse-soft relative inline-flex h-2.5 w-2.5 rounded-full bg-primary motion-reduce:animate-none" />
        </span>
        <span key={activeLabel} className="agent-label-fade font-semibold break-words motion-reduce:animate-none">
          {activeLabel}
        </span>
        <ThreeDotsWave className="shrink-0" />
      </div>
    );
  }

  // variant === "bubble"
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={title}
      className={`max-w-[92%] rounded-xl border border-primary/25 bg-primary-soft/35 px-4 py-3 space-y-2 transition-opacity duration-200 motion-reduce:transition-none ${className}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-primary">
          <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:animate-none" />
            <span className="agent-pulse-soft relative inline-flex h-2 w-2 rounded-full bg-primary motion-reduce:animate-none" />
          </span>
          <span>{title}</span>
        </div>
        <ThreeDotsWave />
      </div>

      <p key={activeLabel} className="agent-label-fade text-xs leading-5 text-ink motion-reduce:animate-none">
        {activeLabel}
      </p>

      <div
        aria-hidden="true"
        className="h-1 w-full overflow-hidden rounded-full bg-primary-soft"
      >
        <div className="agent-shimmer-bar h-full w-1/3 rounded-full bg-primary/60 motion-reduce:animate-none" />
      </div>
    </div>
  );
}
