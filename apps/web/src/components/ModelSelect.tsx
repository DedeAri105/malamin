import {
  useEffect,
  useRef,
  useState,
  type JSX
} from "react";
import { INPUT_CLASSES } from "./ui";

export interface ModelOption {
  id: string;
  label?: string;
  reasoning?: boolean;
  contextWindow?: number;
}

export interface ModelSelectProps {
  value: string;
  options: ModelOption[];
  onChange: (modelId: string) => void;
  id?: string;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  loading?: boolean;
  emptyMessage?: string;
  className?: string;
}

// Single focus highlight for the trigger <button>: the global
// `:focus-visible` outline is the only highlight. INPUT_CLASSES'
// `focus:border-primary` is stripped and no `focus:ring-*` is added, so
// keyboard focus does not stack a second border/ring under the outline.
const BASE_CLASSES = INPUT_CLASSES.split(" ")
  .filter((cls) => cls !== "" && cls !== "focus:border-primary")
  .join(" ");

// max-h-60 list (240px) plus the search row and popover padding.
const POPOVER_APPROX_HEIGHT = 240 + 60;

function formatContextWindow(contextWindow: number): string {
  if (contextWindow >= 1_000_000) return `${Math.round(contextWindow / 1_000_000)}M`;
  if (contextWindow >= 1_000) return `${Math.round(contextWindow / 1_000)}k`;
  return String(contextWindow);
}

export function ModelSelect({
  value,
  options,
  onChange,
  id,
  ariaLabel,
  placeholder = "Pilih model...",
  disabled = false,
  loading = false,
  emptyMessage,
  className = ""
}: ModelSelectProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [flipped, setFlipped] = useState(false);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (!open || disabled) return;

    const handleOutsidePointer = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && containerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("mousedown", handleOutsidePointer);
    document.addEventListener("click", handleOutsidePointer);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsidePointer);
      document.removeEventListener("click", handleOutsidePointer);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, disabled]);

  const selected = options.find((option) => option.id === value);
  const triggerText = selected
    ? (selected.label ?? selected.id)
    : value
      ? value
      : loading
        ? "Memuat model..."
        : placeholder;
  const triggerShowsPlaceholder = !selected && !value;

  const normalizedQuery = query.trim().toLowerCase();
  const filteredOptions = normalizedQuery
    ? options.filter((option) =>
        `${option.id} ${option.label ?? ""}`.toLowerCase().includes(normalizedQuery)
      )
    : options;

  const handleTriggerClick = () => {
    if (disabled) return;
    if (!open) {
      const rect = triggerRef.current?.getBoundingClientRect();
      // Guard zero rects (e.g. happy-dom): default to opening downwards.
      if (rect && rect.height > 0 && typeof window !== "undefined") {
        const spaceBelow = window.innerHeight - rect.bottom;
        setFlipped(spaceBelow < POPOVER_APPROX_HEIGHT && rect.top > spaceBelow);
      } else {
        setFlipped(false);
      }
      setQuery("");
    }
    setOpen((prev) => !prev);
  };

  const handleSelect = (modelId: string) => {
    if (disabled) return;
    onChange(modelId);
    setQuery("");
    setOpen(false);
  };

  return (
    <div ref={containerRef} className={`relative ${className}`.trim()}>
      <div className="relative">
        <button
          ref={triggerRef}
          id={id}
          type="button"
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          disabled={disabled}
          onClick={handleTriggerClick}
          className={`${BASE_CLASSES} cursor-pointer pr-10 text-left disabled:cursor-not-allowed`}
        >
          <span
            className={`block truncate ${triggerShowsPlaceholder ? "text-muted" : "text-ink"}`}
          >
            {triggerText}
          </span>
        </button>
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted transition-transform ${
            open ? "rotate-180" : ""
          }`}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </div>

      {open && !disabled ? (
        <div
          className={`overlay-lift absolute left-0 z-50 w-full rounded-lg border border-border bg-surface p-2 shadow-lg ${
            flipped ? "bottom-full mb-1.5" : "top-full mt-1.5"
          }`}
          onClick={(event) => event.stopPropagation()}
        >
          {loading ? (
            <p className="px-2 py-3 text-sm text-muted">Memuat model...</p>
          ) : (
            <>
              <input
                type="text"
                autoComplete="off"
                spellCheck={false}
                autoFocus
                value={query}
                placeholder="Cari model..."
                aria-label="Cari model"
                onChange={(event) => setQuery(event.target.value)}
                className={`${BASE_CLASSES} min-w-0`}
              />
              <div
                role="listbox"
                aria-label="Daftar model"
                className="mt-2 flex max-h-60 flex-col gap-1 overflow-y-auto thin-scroll overscroll-contain"
              >
                {options.length === 0 ? (
                  <p className="px-2 py-3 text-sm text-muted">
                    {emptyMessage ?? "Belum ada model"}
                  </p>
                ) : filteredOptions.length === 0 ? (
                  <p className="px-2 py-3 text-sm text-muted">Tidak ada model yang cocok</p>
                ) : (
                  filteredOptions.map((option) => {
                    const isActive = option.id === value;
                    const optionText = option.label ?? option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        onClick={(event) => {
                          event.stopPropagation();
                          handleSelect(option.id);
                        }}
                        className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary ${
                          isActive
                            ? "bg-primary font-semibold text-surface"
                            : "text-ink hover:bg-sand"
                        }`}
                      >
                        <span className="min-w-0 truncate">{optionText}</span>
                        {option.reasoning ? (
                          <span
                            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                              isActive
                                ? "bg-surface/20 text-surface"
                                : "bg-primary-soft text-primary"
                            }`}
                          >
                            Reasoning
                          </span>
                        ) : null}
                        {option.contextWindow !== undefined ? (
                          <span
                            className={`ml-auto shrink-0 text-[11px] ${
                              isActive ? "text-surface/70" : "text-muted"
                            }`}
                          >
                            {formatContextWindow(option.contextWindow)} konteks
                          </span>
                        ) : null}
                      </button>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
