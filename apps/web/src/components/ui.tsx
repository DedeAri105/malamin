import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { ApiError } from "../api/client";
import { AlertIcon, CheckCircleIcon, CloseIcon, RefreshIcon } from "./Icons";

type ButtonVariant = "primary" | "secondary" | "danger" | "danger-outline" | "ghost";
type ButtonSize = "md" | "sm";

export interface ButtonProps extends ComponentProps<"button"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-primary text-surface border border-primary hover:bg-primary-hover disabled:opacity-50",
  secondary:
    "bg-surface text-ink border border-border hover:bg-sand disabled:opacity-50",
  danger:
    "bg-danger text-surface border border-danger hover:opacity-95 disabled:opacity-50",
  "danger-outline":
    "bg-surface text-danger border border-danger hover:bg-danger-soft disabled:opacity-50",
  ghost:
    "bg-transparent text-primary border border-transparent hover:bg-primary-soft disabled:opacity-50"
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: "min-h-10 px-4 py-2 text-sm font-semibold",
  sm: "min-h-9 px-3 py-1.5 text-xs font-semibold"
};

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  disabled,
  className = "",
  children,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...props}
    >
      {loading && (
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none"
        >
          <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2" opacity="0.25" />
          <path d="M10 3a7 7 0 0 1 7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      )}
      {children}
    </button>
  );
}

export type PillTone = "primary" | "draft" | "sage" | "warning" | "danger" | "coral" | "neutral";

const PILL_CLASSES: Record<PillTone, string> = {
  primary: "bg-primary-soft text-ink-teal border border-primary",
  draft: "bg-surface text-ink border-[1.5px] border-dashed border-primary",
  sage: "bg-sage-soft text-ink-sage border border-sage",
  warning: "bg-warning-soft text-ink-amber border border-warning",
  danger: "bg-danger-soft text-ink-danger border border-danger",
  coral: "bg-coral-soft text-ink-coral border border-coral",
  neutral: "bg-sand text-muted border border-border"
};

export function StatusPill({
  tone = "neutral",
  icon,
  children,
  className = ""
}: {
  tone?: PillTone;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold leading-4 ${PILL_CLASSES[tone]} ${className}`}
    >
      {icon}
      <span>{children}</span>
    </span>
  );
}

export function ErrorBanner({
  error,
  onRetry,
  onDismiss,
  retryLabel
}: {
  error: ApiError | string | null;
  onRetry?: () => void;
  onDismiss?: () => void;
  retryLabel?: string;
}) {
  if (!error) return null;

  const isApi = error instanceof ApiError;
  const message = isApi ? error.message : error;
  const isConflict = isApi && (error.code === "SYNC_CONFLICT" || error.code === "CONTEXT_VERSION_CONFLICT");

  return (
    <div
      role="alert"
      className="rounded-xl border border-danger bg-danger-soft p-4 text-ink-danger"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <AlertIcon size={18} className="mt-0.5 shrink-0 text-danger" />
          <div className="space-y-1.5 min-w-0">
            <p className="text-sm font-semibold leading-5 text-ink break-words">{message}</p>
            {isConflict && (
              <p className="text-xs leading-5 text-ink-danger">
                Data pada server sudah diperbarui. Muat ulang data terbaru sebelum menyimpan perubahanmu.
              </p>
            )}
            {isApi && (
              <details className="text-xs text-ink-danger/80">
                <summary className="cursor-pointer select-none">
                  Detail untuk dukungan
                </summary>
                <p className="mt-1 font-mono text-[11px] break-all">
                  ID laporan: {error.requestId}
                </p>
              </details>
            )}
          </div>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Tutup pesan error"
            className="rounded-lg p-1.5 text-ink-danger hover:bg-surface/60 cursor-pointer shrink-0"
          >
            <CloseIcon size={16} />
          </button>
        )}
      </div>
      {onRetry && (isConflict || (isApi && error.retryable) || !isApi) && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={onRetry}>
            <RefreshIcon size={14} />
            <span>{retryLabel ?? (isConflict ? "Muat Ulang Data" : "Coba Lagi")}</span>
          </Button>
        </div>
      )}
    </div>
  );
}

export function isProviderNotConfigured(error: ApiError | string | null): boolean {
  return error instanceof ApiError && error.code === "PROVIDER_NOT_CONFIGURED";
}

export function ProviderNotConfiguredCard({
  error,
  onOpenSettings,
  onDismiss
}: {
  error: ApiError | string | null;
  onOpenSettings?: () => void;
  onDismiss?: () => void;
}) {
  if (!isProviderNotConfigured(error)) return null;

  return (
    <div
      role="alert"
      className="rounded-xl border border-warning bg-warning-soft p-4 text-ink-amber"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <AlertIcon size={18} className="mt-0.5 shrink-0 text-ink-amber" />
          <div className="space-y-1.5 min-w-0">
            <p className="text-sm font-semibold leading-5 text-ink">
              MalamIn membutuhkan API key AI (BYOK)
            </p>
            <p className="text-xs leading-5 text-ink-amber">
              Hubungkan provider AI di Pengaturan → AI supaya Quick Prompt dan Chat bisa
              berjalan. Tanpa API key, permintaanmu tidak diproses.
            </p>
          </div>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Tutup pesan API key"
            className="rounded-lg p-1.5 text-ink-amber hover:bg-surface/60 cursor-pointer shrink-0"
          >
            <CloseIcon size={16} />
          </button>
        )}
      </div>
      {onOpenSettings && (
        <div className="mt-3 flex flex-wrap gap-2 pl-[30px]">
          <Button variant="primary" size="sm" onClick={onOpenSettings}>
            Buka Pengaturan → AI
          </Button>
        </div>
      )}
    </div>
  );
}

export function SuccessBanner({
  message,
  onDismiss
}: {
  message: string | null;
  onDismiss?: () => void;
}) {
  if (!message) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-start justify-between gap-3 rounded-xl border border-sage bg-sage-soft px-4 py-3 text-ink-sage"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <CheckCircleIcon size={18} className="mt-0.5 shrink-0 text-ink-sage" />
        <p className="text-sm font-medium leading-5 break-words">{message}</p>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Tutup notifikasi"
          className="rounded-lg p-1 text-ink-sage hover:bg-surface/60 cursor-pointer shrink-0"
        >
          <CloseIcon size={16} />
        </button>
      )}
    </div>
  );
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function trapFocusKeyDown(container: HTMLElement | null, event: KeyboardEvent): void {
  if (event.key !== "Tab" || !container) return;
  const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetParent !== null
  );
  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement as HTMLElement | null;

  if (event.shiftKey) {
    if (!active || active === first || !container.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (!active || active === last || !container.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  embedded = false
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  embedded?: boolean;
}) {
  return (
    <div
      className={
        embedded
          ? "rounded-xl bg-sand p-6 text-center"
          : "rounded-xl border border-border bg-surface p-6 text-center"
      }
    >
      <div
        className={`mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full text-muted ${
          embedded ? "bg-surface" : "bg-sand"
        }`}
      >
        {icon}
      </div>
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-5 text-muted">{description}</p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function LoadingSkeleton({
  rows = 3,
  embedded = false
}: {
  rows?: number;
  embedded?: boolean;
}) {
  return (
    <div aria-busy="true" aria-label="Memuat data" className="space-y-3">
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          className={
            embedded
              ? "rounded-xl bg-sand p-4"
              : "rounded-xl border border-border bg-surface p-4"
          }
        >
          <div className={`h-4 w-48 rounded ${embedded ? "bg-surface/80" : "bg-sand"}`} />
          <div
            className={`mt-2.5 h-3 w-72 max-w-full rounded ${embedded ? "bg-surface/80" : "bg-sand"}`}
          />
        </div>
      ))}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  impactNote,
  confirmLabel,
  cancelLabel = "Batal",
  destructive = true,
  loading = false,
  onConfirm,
  onCancel
}: {
  open: boolean;
  title: string;
  description: string;
  impactNote?: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const latestRef = useRef({ loading, onCancel });
  latestRef.current = { loading, onCancel };

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !latestRef.current.loading) {
        latestRef.current.onCancel();
        return;
      }
      trapFocusKeyDown(dialogRef.current, event);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-desc"
        className="overlay-lift w-full max-w-md rounded-2xl border border-border bg-surface p-6"
      >
        <h2 id="confirm-dialog-title" className="text-base font-semibold text-ink">
          {title}
        </h2>
        <p id="confirm-dialog-desc" className="mt-2 text-sm leading-5 text-muted">
          {description}
        </p>
        {impactNote && (
          <div className="mt-3 rounded-lg bg-sand px-3.5 py-2.5 text-xs leading-5 text-ink">
            {impactNote}
          </div>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2.5">
          <Button
            ref={cancelRef}
            variant="secondary"
            onClick={onCancel}
            disabled={loading}
          >
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? "danger" : "primary"}
            onClick={onConfirm}
            loading={loading}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export const INPUT_CLASSES =
  "w-full rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-ink placeholder:text-muted/80 focus:border-primary focus:bg-surface disabled:opacity-60";

export const LABEL_CLASSES = "block text-xs font-semibold text-ink mb-1.5";
