import {
  useEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent
} from "react";
import { ClockIcon } from "./Icons";
import { INPUT_CLASSES } from "./ui";

export interface TimePickerProps {
  value: string; // "HH:mm" 24 jam; boleh "" bila belum diisi
  onChange: (nextValue: string) => void;
  id?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const HOUR_OPTIONS: ReadonlyArray<string> = Array.from({ length: 24 }, (_, hour) =>
  String(hour).padStart(2, "0")
);
const MINUTE_OPTIONS: ReadonlyArray<string> = ["00", "05", "10", "15", "20", "25", "30", "35", "40", "45", "50", "55"];

export function TimePicker({
  value,
  onChange,
  id,
  ariaLabel,
  disabled = false,
  className = "",
  placeholder = "HH:mm"
}: TimePickerProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  const activeHourRef = useRef<HTMLButtonElement>(null);
  const activeMinuteRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [lastPicked, setLastPicked] = useState<string | null>(null);
  const [prevValue, setPrevValue] = useState(value);

  // Reset draft/pending selection when the controlled value changes from outside.
  if (value !== prevValue) {
    setPrevValue(value);
    setDraft(null);
    setLastPicked(null);
  }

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

  // Center the active hour/minute when the popover opens (not on later picks).
  useEffect(() => {
    if (!open || disabled) return;
    for (const activeButton of [activeHourRef.current, activeMinuteRef.current]) {
      if (!activeButton || typeof activeButton.scrollIntoView !== "function") continue;
      try {
        activeButton.scrollIntoView({ block: "center" });
      } catch {
        // Some test environments (e.g. happy-dom) don't implement scrollIntoView.
      }
    }
  }, [open, disabled]);

  const trimmedDraft = draft?.trim() ?? null;
  const draftIsValid = trimmedDraft !== null && TIME_PATTERN.test(trimmedDraft);
  const committedValue = lastPicked ?? value;
  const baseValue = draftIsValid && trimmedDraft ? trimmedDraft : committedValue;
  const highlightedValue = TIME_PATTERN.test(baseValue) ? baseValue : null;
  const highlightedHour = highlightedValue?.slice(0, 2) ?? null;
  const highlightedMinute = highlightedValue?.slice(3, 5) ?? null;
  const displayValue = draft ?? lastPicked ?? value;

  const commitDraft = (): boolean => {
    if (draft === null) return false;
    const normalized = draft.trim();
    if (!TIME_PATTERN.test(normalized)) {
      setDraft(null);
      return false;
    }
    setDraft(null);
    setLastPicked(normalized);
    onChange(normalized);
    return true;
  };

  const emitPicked = (nextValue: string) => {
    setDraft(null);
    setLastPicked(nextValue);
    onChange(nextValue);
  };

  const handlePickHour = (hour: string) => {
    if (disabled) return;
    const minute = TIME_PATTERN.test(baseValue) ? baseValue.slice(3, 5) : "00";
    emitPicked(`${hour}:${minute}`);
  };

  const handlePickMinute = (minute: string) => {
    if (disabled) return;
    const hour = TIME_PATTERN.test(baseValue) ? baseValue.slice(0, 2) : "00";
    emitPicked(`${hour}:${minute}`);
    setOpen(false);
  };

  const handleFocus = () => {
    if (!disabled) setOpen(true);
  };

  const handleBlur = (event: ReactFocusEvent<HTMLInputElement>) => {
    commitDraft();
    const nextTarget = event.relatedTarget;
    if (!(nextTarget instanceof Node) || !containerRef.current?.contains(nextTarget)) {
      setOpen(false);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      if (commitDraft()) setOpen(false);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  const handleContainerClick = () => {
    if (!disabled) setOpen(true);
  };

  const handleOptionMouseDown = (event: ReactMouseEvent<HTMLButtonElement>) => {
    // Keep focus (and any unvalidated draft) on the text input while picking.
    event.preventDefault();
  };

  const setActiveHourRef = (element: HTMLButtonElement | null) => {
    activeHourRef.current = element;
  };

  const setActiveMinuteRef = (element: HTMLButtonElement | null) => {
    activeMinuteRef.current = element;
  };

  return (
    <div
      ref={containerRef}
      className={`relative ${className}`.trim()}
      onClick={handleContainerClick}
    >
      <div className="relative">
        <input
          id={id}
          aria-label={ariaLabel}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          value={displayValue}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          className={`${INPUT_CLASSES} timepicker-input tabular-time min-w-0 pr-10 focus:outline-none focus:ring-2 focus:ring-primary/15`}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted"
        >
          <ClockIcon size={16} />
        </span>
      </div>

      {open && !disabled ? (
        <div
          className="overlay-lift absolute left-0 top-full z-50 mt-1.5 flex w-max gap-2 rounded-lg border border-border bg-surface p-3 shadow-lg"
          onClick={(event) => event.stopPropagation()}
        >
          <div role="group" aria-label="Jam" className="min-w-0 flex-1">
            <p className="mb-1.5 px-1 text-[11px] font-semibold text-muted">Jam</p>
            <div className="flex flex-col gap-1 h-56 overflow-y-auto thin-scroll overscroll-contain">
              {HOUR_OPTIONS.map((hour) => {
                const isActive = hour === highlightedHour;
                return (
                  <button
                    key={hour}
                    type="button"
                    ref={isActive ? setActiveHourRef : undefined}
                    aria-current={isActive ? true : undefined}
                    aria-selected={isActive}
                    onMouseDown={handleOptionMouseDown}
                    onClick={(event) => {
                      event.stopPropagation();
                      handlePickHour(hour);
                    }}
                    className={`h-9 w-14 shrink-0 cursor-pointer rounded-lg px-1 text-center text-sm tabular-time focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary ${
                      isActive
                        ? "bg-primary font-semibold text-surface"
                        : "text-ink hover:bg-sand"
                    }`}
                  >
                    {hour}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            role="group"
            aria-label="Menit"
            className="shrink-0 border-l border-border pl-2"
          >
            <p className="mb-1.5 px-1 text-[11px] font-semibold text-muted">Menit</p>
            <div className="flex flex-col gap-1 h-56 overflow-y-auto thin-scroll overscroll-contain">
              {MINUTE_OPTIONS.map((minute) => {
                const isActive = minute === highlightedMinute;
                return (
                  <button
                    key={minute}
                    type="button"
                    ref={isActive ? setActiveMinuteRef : undefined}
                    aria-current={isActive ? true : undefined}
                    aria-selected={isActive}
                    onMouseDown={handleOptionMouseDown}
                    onClick={(event) => {
                      event.stopPropagation();
                      handlePickMinute(minute);
                    }}
                    className={`h-9 w-14 shrink-0 cursor-pointer rounded-lg px-1 text-center text-sm tabular-time focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary ${
                      isActive
                        ? "bg-primary font-semibold text-surface"
                        : "text-ink hover:bg-sand"
                    }`}
                  >
                    {minute}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
