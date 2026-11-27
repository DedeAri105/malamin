import type {
  AssistantProposal,
  AssistantProposalActionType,
  AssistantProposalStatus,
  AssistantScheduleChangeItem
} from "@malamin/core";
import { isValidTimezone } from "../utils/time";
import { CheckCircleIcon, ClockIcon, CloseIcon } from "./Icons";
import { Button, StatusPill, type PillTone } from "./ui";

export interface AssistantProposalCardProps {
  proposal: AssistantProposal;
  deciding?: boolean;
  onApprove?: (proposal: AssistantProposal) => void;
  onUndo?: (proposal: AssistantProposal) => void;
  onReject?: (proposal: AssistantProposal) => void;
  onOpenDetail?: (proposal: AssistantProposal) => void;
  showTechnicalDetails?: boolean;
}

const ACTION_CATEGORY_LABELS: Record<AssistantProposalActionType, string> = {
  update_availability: "Rutinitas",
  create_commitment: "Komitmen Baru",
  update_commitment: "Ubah Komitmen",
  cancel_commitment: "Batalkan Komitmen",
  create_task_draft: "Draft Kegiatan",
  update_task: "Ubah Kegiatan",
  archive_task: "Arsipkan Kegiatan",
  reschedule_plan: "Jadwal Ulang Rencana",
  schedule_direct_block: "Jadwal Langsung"
};

const STATUS_META: Record<
  AssistantProposalStatus,
  {
    containerClass: string;
    pillTone: PillTone;
    pillLabel: string;
  }
> = {
  pending: {
    containerClass: "draft-dashed rounded-xl bg-surface p-3.5 sm:p-4 space-y-3",
    pillTone: "warning",
    pillLabel: "Menunggu Persetujuan"
  },
  approved: {
    containerClass: "rounded-xl border border-sage bg-sage-soft p-3.5 sm:p-4 space-y-3 text-ink-sage",
    pillTone: "sage",
    pillLabel: "Disetujui & Diterapkan"
  },
  rejected: {
    containerClass: "rounded-xl border border-border bg-sand p-3.5 sm:p-4 space-y-3",
    pillTone: "neutral",
    pillLabel: "Ditolak"
  },
  expired: {
    containerClass: "rounded-xl border border-border bg-sand p-3.5 sm:p-4 space-y-3",
    pillTone: "neutral",
    pillLabel: "Kedaluwarsa"
  },
  reverted: {
    containerClass: "rounded-xl border border-border bg-sand p-3.5 sm:p-4 space-y-3",
    pillTone: "neutral",
    pillLabel: "Dibatalkan (Undo)"
  }
};

const SCHEDULE_CHANGE_BADGE: Record<
  Exclude<AssistantScheduleChangeItem["change"], "unchanged">,
  { label: string; className: string }
> = {
  moved: {
    label: "Digeser",
    className: "border-warning/60 bg-warning-soft text-ink-amber"
  },
  added: {
    label: "Baru",
    className: "border-sage bg-sage-soft text-ink-sage"
  },
  removed: {
    label: "Dihapus",
    className: "border-danger/60 bg-danger-soft text-ink-danger"
  }
};

function renderStatusIcon(status: AssistantProposalStatus) {
  if (status === "pending") return <ClockIcon size={12} />;
  if (status === "approved") return <CheckCircleIcon size={12} />;
  if (status === "rejected") return <CloseIcon size={12} />;
  return undefined;
}

function formatDiffValue(value: string | null): string {
  return value === null ? "—" : value;
}

function formatLocalDayDate(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: timezone,
    weekday: "short",
    day: "numeric",
    month: "short"
  }).format(date);
}

function formatLocalClock24(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);
}

function getLocalDayStamp(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function formatScheduleSlot(
  slot: { start_at: string; end_at: string },
  timezone: string
): string {
  const start = new Date(slot.start_at);
  const end = new Date(slot.end_at);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${slot.start_at} – ${slot.end_at}`;
  }
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  try {
    const startDay = formatLocalDayDate(start, safeTz);
    const startClock = formatLocalClock24(start, safeTz);
    const endClock = formatLocalClock24(end, safeTz);
    if (getLocalDayStamp(start, safeTz) === getLocalDayStamp(end, safeTz)) {
      return `${startDay} · ${startClock}–${endClock}`;
    }
    const endDay = formatLocalDayDate(end, safeTz);
    return `${startDay} ${startClock} – ${endDay} ${endClock}`;
  } catch {
    return `${slot.start_at} – ${slot.end_at}`;
  }
}

export function AssistantProposalCard({
  proposal,
  deciding = false,
  onApprove,
  onUndo,
  onReject,
  onOpenDetail,
  showTechnicalDetails
}: AssistantProposalCardProps) {
  const statusMeta =
    proposal.status === "approved" && proposal.auto_applied
      ? {
          containerClass: "rounded-xl border border-sage bg-sage-soft p-3.5 sm:p-4 space-y-3 text-ink-sage",
          pillTone: "sage" as const,
          pillLabel: "Diterapkan Otomatis"
        }
      : STATUS_META[proposal.status];
  const categoryLabel = ACTION_CATEGORY_LABELS[proposal.action_type];
  const isApproved = proposal.status === "approved";
  const isScheduleDiffCard =
    proposal.action_type === "reschedule_plan" && proposal.schedule_diff !== null;
  const shouldShowTechnicalDetails =
    showTechnicalDetails ?? proposal.action_type !== "reschedule_plan";

  const scheduleDiff = proposal.schedule_diff;
  const changedScheduleItems = scheduleDiff
    ? scheduleDiff.changes.filter((item) => item.change !== "unchanged")
    : [];
  const unchangedScheduleItems = scheduleDiff
    ? scheduleDiff.changes.filter((item) => item.change === "unchanged")
    : [];

  return (
    <article
      aria-label={`Usulan perubahan: ${proposal.title}`}
      className={statusMeta.containerClass}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusPill tone={statusMeta.pillTone} icon={renderStatusIcon(proposal.status)}>
          {statusMeta.pillLabel}
        </StatusPill>
        <span className="rounded-full border border-border bg-sand px-2.5 py-0.5 text-[11px] font-semibold text-ink">
          {categoryLabel}
        </span>
      </div>

      <div className="space-y-1">
        <h4 className="text-sm font-semibold text-ink">{proposal.title}</h4>
        {proposal.summary && (
          <p className={`text-xs leading-5 ${isApproved ? "text-ink-sage" : "text-muted"}`}>
            {proposal.summary}
          </p>
        )}
      </div>

      {isScheduleDiffCard && scheduleDiff ? (
        <div className="space-y-2.5">
          {changedScheduleItems.length > 0 ? (
            <ul className="space-y-2" aria-label={`Daftar perubahan jadwal untuk ${proposal.title}`}>
              {changedScheduleItems.map((item) => {
                const badge =
                  SCHEDULE_CHANGE_BADGE[
                    item.change as Exclude<AssistantScheduleChangeItem["change"], "unchanged">
                  ];
                return (
                  <li
                    key={item.key}
                    className="rounded-lg border border-border/80 bg-canvas px-3 py-2.5 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-ink break-words">
                        {item.title}
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5">
                      <span className="tabular-time">
                        <span className="font-medium text-muted">Sebelum: </span>
                        {item.before ? (
                          <span className="line-through text-muted">
                            {formatScheduleSlot(item.before, scheduleDiff.timezone)}
                          </span>
                        ) : (
                          <span className="text-muted">Belum terjadwal</span>
                        )}
                      </span>
                      <span aria-hidden="true" className="text-muted">
                        →
                      </span>
                      <span className="tabular-time">
                        <span className="font-medium text-muted">Sesudah: </span>
                        {item.after ? (
                          <span className="font-semibold text-ink">
                            {formatScheduleSlot(item.after, scheduleDiff.timezone)}
                          </span>
                        ) : (
                          <span className="font-medium text-ink-danger">
                            Dihapus dari rencana
                          </span>
                        )}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted">
              Tidak ada pergeseran jadwal dari rencana saat ini.
            </p>
          )}

          {unchangedScheduleItems.length > 0 && (
            <details className="rounded-lg border border-border/80 bg-sand/60 px-3 py-2 text-xs text-muted">
              <summary className="cursor-pointer select-none font-medium hover:text-ink">
                {unchangedScheduleItems.length} jadwal tidak berubah
              </summary>
              <ul className="mt-2 space-y-1 border-t border-border/70 pt-2">
                {unchangedScheduleItems.map((item) => {
                  const slot = item.after ?? item.before;
                  return (
                    <li
                      key={item.key}
                      className="flex flex-wrap items-center justify-between gap-2 text-[11px] leading-4"
                    >
                      <span className="font-medium text-ink break-words">{item.title}</span>
                      {slot && (
                        <span className="tabular-time text-muted">
                          {formatScheduleSlot(slot, scheduleDiff.timezone)}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </div>
      ) : (
        proposal.diff.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-border/80 bg-canvas">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">
                Perbandingan perubahan untuk {proposal.title}
              </caption>
              <thead>
                <tr className="border-b border-border bg-sand/70 text-[11px] font-semibold text-muted">
                  <th scope="col" className="px-3 py-2">
                    Field
                  </th>
                  <th scope="col" className="px-3 py-2">
                    Sebelum
                  </th>
                  <th scope="col" className="px-3 py-2">
                    Sesudah
                  </th>
                </tr>
              </thead>
              <tbody>
                {proposal.diff.map((row) => (
                  <tr key={row.field} className="border-b border-border/70 last:border-b-0">
                    <td className="px-3 py-2 align-top font-medium text-ink break-words">
                      {row.label || row.field}
                    </td>
                    <td className="tabular-time px-3 py-2 align-top text-muted break-words">
                      {formatDiffValue(row.before)}
                    </td>
                    <td className="tabular-time px-3 py-2 align-top font-medium text-ink break-words">
                      {formatDiffValue(row.after)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {(proposal.status === "pending" || proposal.can_undo || (isScheduleDiffCard && onOpenDetail)) && (
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {proposal.can_undo && onUndo && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={deciding}
              disabled={deciding}
              onClick={() => onUndo(proposal)}
            >
              Batalkan (Undo)
            </Button>
          )}
          {isScheduleDiffCard && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={deciding}
              onClick={() => onOpenDetail?.(proposal)}
            >
              Detail
            </Button>
          )}
          {proposal.status === "pending" && (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={deciding}
                onClick={() => onReject?.(proposal)}
              >
                Tolak
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={deciding}
                disabled={deciding}
                onClick={() => onApprove?.(proposal)}
              >
                Setujui Perubahan
              </Button>
            </>
          )}
        </div>
      )}

      {shouldShowTechnicalDetails && (
        <details className={`text-xs ${isApproved ? "text-ink-sage/85" : "text-muted"}`}>
          <summary className="cursor-pointer select-none hover:text-ink">
            Detail teknis persetujuan
          </summary>
          <dl className="mt-2 space-y-1 font-mono text-[11px] break-all">
            <div className="flex flex-wrap gap-x-2">
              <dt className="font-semibold text-ink">proposal_hash:</dt>
              <dd>{proposal.proposal_hash}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="font-semibold text-ink">expected_context_version:</dt>
              <dd className="tabular-time">{proposal.expected_context_version}</dd>
            </div>
            {proposal.applied_resource_id && (
              <div className="flex flex-wrap gap-x-2">
                <dt className="font-semibold text-ink">applied_resource_id:</dt>
                <dd>{proposal.applied_resource_id}</dd>
              </div>
            )}
          </dl>
        </details>
      )}
    </article>
  );
}
