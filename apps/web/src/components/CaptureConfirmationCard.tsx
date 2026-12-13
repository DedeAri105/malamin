import type {
  CapturePreparationProposal,
  CaptureProviderStatus,
  Commitment,
  TaskDraft
} from "@malamin/core";
import { CheckCircleIcon, CloseIcon, DraftsIcon, LayersIcon } from "./Icons";
import { Button, StatusPill, type PillTone } from "./ui";
import { formatDateTimeInZone } from "../utils/time";

export interface CaptureConfirmation {
  draft: TaskDraft;
  assumptions: string[];
  providerStatus: CaptureProviderStatus;
  providerErrorCode?: string | null;
  providerErrorMessage?: string | null;
  proposal?: CapturePreparationProposal | null;
  appliedCommitment?: Commitment | null;
  expectedContextVersion?: number | null;
  explanation?: string | null;
}

export interface CaptureConfirmationCardProps {
  confirmation: CaptureConfirmation;
  timezone: string;
  onDismiss?: () => void;
  onOpenDraft?: () => void;
  onPreparePlan?: () => void;
  onUndo?: () => void;
  onOpenSettings?: () => void;
  preparingPlan?: boolean;
  undoing?: boolean;
  prepareError?: ApiErrorLike | null;
  undoError?: ApiErrorLike | null;
}

type ApiErrorLike = { message?: string } | string;

function providerSourceBadge(
  status: CaptureProviderStatus
): { label: string; tone: PillTone } {
  if (status === "used") {
    return { label: "Disusun AI", tone: "primary" };
  }
  if (status === "partial") {
    return { label: "AI Parsial", tone: "warning" };
  }
  return { label: "Parser Lokal", tone: "neutral" };
}

function providerNotice(confirmation: CaptureConfirmation): string | null {
  if (confirmation.providerStatus === "not_configured") {
    return "Draft dibuat oleh parser lokal MalamIn tanpa AI.";
  }
  if (confirmation.providerStatus === "partial") {
    return "AI sudah menyusun draft, tetapi langkah akhir belum selesai. Draft tetap bisa diperiksa.";
  }
  if (confirmation.providerStatus !== "unavailable") return null;

  if (confirmation.providerErrorCode === "rate_limited") {
    return "Kuota model AI ini habis. Pilih model lain di Pengaturan; draft ini dibuat oleh parser lokal.";
  }
  if (confirmation.providerErrorCode === "model_access_disabled") {
    return "Akses model ini dimatikan di akun provider. Aktifkan modelnya di konsol provider, lalu pilih ulang model di Pengaturan; draft ini dibuat oleh parser lokal.";
  }
  if (confirmation.providerErrorCode === "auth") {
    return "Provider menolak kunci ini. Periksa kunci di Pengaturan; draft ini dibuat oleh parser lokal.";
  }
  if (confirmation.providerErrorCode === "model_unavailable") {
    return "Model AI tidak tersedia lagi. Pilih model lain di Pengaturan; draft ini dibuat oleh parser lokal.";
  }
  if (confirmation.providerErrorCode === "timeout") {
    return "Provider AI melebihi batas waktu. Draft ini dibuat oleh parser lokal MalamIn.";
  }
  if (confirmation.providerErrorCode === "provider_error") {
    return (
      confirmation.providerErrorMessage?.trim() ||
      "AI tidak menghasilkan draft terstruktur. Draft ini dibuat oleh parser lokal MalamIn."
    );
  }
  return (
    confirmation.providerErrorMessage?.trim() ||
    "Provider AI sedang tidak tersedia; draft dibuat memakai ekstraksi deterministik lokal."
  );
}

export function CaptureConfirmationCard({
  confirmation,
  timezone,
  onDismiss,
  onOpenDraft,
  onPreparePlan,
  onUndo,
  onOpenSettings,
  preparingPlan = false,
  undoing = false,
  prepareError,
  undoError
}: CaptureConfirmationCardProps) {
  const notice = providerNotice(confirmation);
  const errorMessage = typeof prepareError === "string"
    ? prepareError
    : prepareError?.message;
  const undoErrorMessage = typeof undoError === "string"
    ? undoError
    : undoError?.message;
  const proposedSteps = confirmation.proposal?.steps ?? [];
  const totalProposedMinutes = proposedSteps.reduce(
    (sum, step) => sum + step.estimated_minutes,
    0
  );
  const showSettingsLink =
    Boolean(onOpenSettings) &&
    (confirmation.providerStatus === "unavailable" ||
      confirmation.providerStatus === "not_configured");

  const badge = providerSourceBadge(confirmation.providerStatus);

  return (
    <section
      aria-label="Konfirmasi draft hasil tangkapan"
      className="rounded-xl border border-sage bg-sage-soft p-4 space-y-3 text-ink-sage"
    >
      <p role="status" aria-live="polite" className="sr-only">
        {confirmation.appliedCommitment
          ? `“${confirmation.draft.title}” sudah masuk Kalender.`
          : `Draft “${confirmation.draft.title}” tersimpan. Belum dijadwalkan.`}
      </p>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <CheckCircleIcon size={18} className="mt-0.5 shrink-0 text-ink-sage" />
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-ink break-words">
                {confirmation.appliedCommitment
                  ? `“${confirmation.draft.title}” sudah masuk Kalender.`
                  : `Draft “${confirmation.draft.title}” tersimpan. Belum dijadwalkan.`}
              </p>
              <StatusPill tone={badge.tone}>{badge.label}</StatusPill>
            </div>
            <p className="tabular-time text-xs text-ink-sage">
              {confirmation.appliedCommitment
                ? `Acara: ${formatDateTimeInZone(confirmation.appliedCommitment.start_at, timezone)}–${formatDateTimeInZone(confirmation.appliedCommitment.end_at, timezone)}`
                : confirmation.draft.deadline
                  ? `Target terbaca: ${formatDateTimeInZone(confirmation.draft.deadline, timezone)}`
                  : "Target: belum diisi"}
              {" · "}
              {confirmation.draft.estimate_minutes
                ? `Durasi terbaca: ${confirmation.draft.estimate_minutes} menit`
                : "Durasi: belum diisi"}
            </p>
            {confirmation.appliedCommitment && (
              <p className="text-xs text-ink-sage">
                Persiapan harus selesai sebelum acara dimulai. Jadwal persiapannya masih menunggu approval.
              </p>
            )}
            {notice && <p className="text-xs text-ink-sage">{notice}</p>}
            {confirmation.assumptions.length > 0 && (
              <div className="pt-1 text-xs text-ink-sage space-y-1">
                <p className="font-semibold">Asumsi:</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {confirmation.assumptions.map((assumption, index) => (
                    <li key={index} className="break-words">
                      {assumption}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {proposedSteps.length > 0 ? (
              <div className="mt-2.5 border-t border-sage/30 pt-2.5 text-xs text-ink space-y-1.5">
                <p className="font-semibold text-ink-sage">
                  Usulan langkah persiapan ({proposedSteps.length} langkah · {totalProposedMinutes} menit ·{" "}
                  {confirmation.proposal?.source === "ai_proposal" ? "Usulan AI" : "Template Lokal"} · belum dijadwalkan)
                </p>
                <ol className="space-y-1 text-ink">
                  {proposedSteps.map((step) => (
                    <li key={`${step.order}-${step.title}`} className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 break-words">
                        {step.order}. {step.title}
                      </span>
                      <span className="tabular-time shrink-0 text-[11px] text-ink-sage">
                        {step.estimated_minutes} mnt
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              <p className="pt-1 text-xs text-ink-sage">
                Siap dijadwalkan sebagai 1 blok kegiatan
              </p>
            )}
          </div>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Tutup konfirmasi draft"
            className="rounded-lg p-1 text-ink-sage hover:bg-surface/60 cursor-pointer shrink-0"
          >
            <CloseIcon size={16} />
          </button>
        )}
      </div>

      {(onOpenDraft || onPreparePlan || onUndo || showSettingsLink) && (
        <div className="flex flex-wrap items-center gap-2 pl-[26px]">
          {onOpenDraft && (
            <Button variant="secondary" size="sm" onClick={onOpenDraft}>
              <DraftsIcon size={14} />
              Buka Draft
            </Button>
          )}
          {onPreparePlan && (
            <Button
              variant="primary"
              size="sm"
              onClick={onPreparePlan}
              loading={preparingPlan}
              disabled={preparingPlan}
            >
              <LayersIcon size={14} />
              Planning Plan
            </Button>
          )}
          {onUndo && confirmation.appliedCommitment && (
            <Button
              variant="secondary"
              size="sm"
              onClick={onUndo}
              loading={undoing}
              disabled={undoing || preparingPlan}
            >
              Undo blok kalender
            </Button>
          )}
          {showSettingsLink && (
            <Button variant="ghost" size="sm" onClick={onOpenSettings}>
              Pengaturan AI
            </Button>
          )}
        </div>
      )}

      {undoErrorMessage && (
        <p role="alert" className="pl-[26px] text-xs font-medium text-danger">
          {undoErrorMessage}
        </p>
      )}

      {errorMessage && (
        <p role="alert" className="pl-[26px] text-xs font-medium text-danger">
          {errorMessage}
        </p>
      )}
    </section>
  );
}
