import type {
  AssistantProposal,
  AssistantProposalActionType,
  AssistantProposalStatus
} from "@malamin/core";
import { CheckCircleIcon, ClockIcon, CloseIcon } from "./Icons";
import { Button, StatusPill, type PillTone } from "./ui";

export interface AssistantProposalCardProps {
  proposal: AssistantProposal;
  deciding?: boolean;
  onApprove?: (proposal: AssistantProposal) => void;
  onReject?: (proposal: AssistantProposal) => void;
}

const ACTION_CATEGORY_LABELS: Record<AssistantProposalActionType, string> = {
  update_availability: "Rutinitas",
  create_commitment: "Komitmen Baru",
  update_commitment: "Ubah Komitmen",
  cancel_commitment: "Batalkan Komitmen",
  create_task_draft: "Draft Kegiatan",
  update_task: "Ubah Kegiatan",
  archive_task: "Arsipkan Kegiatan",
  reschedule_plan: "Jadwal Ulang Rencana"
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
    containerClass: "draft-dashed rounded-xl bg-surface p-4 space-y-3",
    pillTone: "warning",
    pillLabel: "Menunggu Persetujuan"
  },
  approved: {
    containerClass: "rounded-xl border border-sage bg-sage-soft p-4 space-y-3 text-ink-sage",
    pillTone: "sage",
    pillLabel: "Disetujui & Diterapkan"
  },
  rejected: {
    containerClass: "rounded-xl border border-border bg-sand p-4 space-y-3",
    pillTone: "neutral",
    pillLabel: "Ditolak"
  },
  expired: {
    containerClass: "rounded-xl border border-border bg-sand p-4 space-y-3",
    pillTone: "neutral",
    pillLabel: "Kedaluwarsa"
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

export function AssistantProposalCard({
  proposal,
  deciding = false,
  onApprove,
  onReject
}: AssistantProposalCardProps) {
  const statusMeta = STATUS_META[proposal.status];
  const categoryLabel = ACTION_CATEGORY_LABELS[proposal.action_type];
  const isApproved = proposal.status === "approved";

  return (
    <article
      aria-label={`Usulan perubahan: ${proposal.title}`}
      className={statusMeta.containerClass}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusPill tone={statusMeta.pillTone} icon={renderStatusIcon(proposal.status)}>
          {statusMeta.pillLabel}
        </StatusPill>
        <span className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-muted">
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

      {proposal.diff.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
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
      )}

      {proposal.status === "pending" && (
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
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
        </div>
      )}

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
    </article>
  );
}
