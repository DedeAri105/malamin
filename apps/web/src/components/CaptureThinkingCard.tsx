import { useEffect, useRef, useState } from "react";
import type { CaptureActivity } from "@malamin/core";

export interface CaptureThinkingCardProps {
  activity?: CaptureActivity | null;
  fallbackPhrases?: readonly string[];
  title?: string;
}

const DEFAULT_PHRASES = [
  "Membaca kegiatan yang kamu tulis...",
  "Menyelesaikan waktu & menyusun draft...",
  "Menyiapkan usulan langkah persiapan..."
] as const;

const SKELETON_WIDTHS = [92, 78, 58] as const;

export function CaptureThinkingCard({
  activity = null,
  fallbackPhrases = DEFAULT_PHRASES,
  title = "AI sedang menyusun draft"
}: CaptureThinkingCardProps) {
  const [phraseIndex, setPhraseIndex] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const phrasesRef = useRef(fallbackPhrases);
  phrasesRef.current = fallbackPhrases;

  useEffect(() => {
    const id = window.setInterval(() => setSeconds((prev) => prev + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (activity?.label || fallbackPhrases.length <= 1) return;
    const id = window.setInterval(() => {
      setPhraseIndex((prev) => (prev + 1) % phrasesRef.current.length);
    }, 2400);
    return () => window.clearInterval(id);
  }, [activity?.label, fallbackPhrases.length]);

  const label =
    activity?.label?.trim() ||
    fallbackPhrases[phraseIndex % fallbackPhrases.length] ||
    DEFAULT_PHRASES[0];

  return (
    <div className="rounded-xl border border-primary/25 bg-primary-soft/50 px-3.5 py-3 space-y-2.5">
      <span role="status" aria-live="polite" className="sr-only">
        {label}
      </span>
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="agent-pulse-soft h-2.5 w-2.5 shrink-0 rounded-full bg-primary"
        />
        <span className="text-xs font-semibold text-ink">{title}</span>
        <span aria-hidden="true" className="tabular-time ml-auto text-[11px] text-muted">
          {seconds} dtk
        </span>
      </div>

      <p
        key={label}
        aria-hidden="true"
        className="agent-label-fade text-xs leading-5 text-muted"
      >
        {label}
      </p>

      <div aria-hidden="true" className="space-y-1.5">
        <div className="relative h-1.5 overflow-hidden rounded-full bg-surface">
          <span className="agent-shimmer-bar absolute inset-y-0 left-0 w-1/3 rounded-full bg-primary/45" />
        </div>
        {SKELETON_WIDTHS.map((width, index) => (
          <div
            key={width}
            className="relative h-1.5 overflow-hidden rounded-full bg-surface"
            style={{ width: `${width}%` }}
          >
            <span
              className="agent-shimmer-bar absolute inset-y-0 left-0 w-2/3 rounded-full bg-primary/25"
              style={{ animationDelay: `${index * 170}ms` }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
