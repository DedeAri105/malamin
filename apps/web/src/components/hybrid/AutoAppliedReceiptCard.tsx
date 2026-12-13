import { CheckCircleIcon } from "../Icons";
import { Button, StatusPill } from "../ui";
import { formatDateInZone, formatTimeInZone } from "../../utils/time";
import type { ReceiptCardModel } from "./types";

export interface AutoAppliedReceiptCardProps {
  receipt: ReceiptCardModel;
  timezone: string;
  undoing?: boolean;
  undoError?: string | null;
  onUndo?: (receiptId: string) => void;
  onEdit?: (receiptId: string) => void;
}

export function AutoAppliedReceiptCard({
  receipt,
  timezone,
  undoing = false,
  undoError = null,
  onUndo,
  onEdit
}: AutoAppliedReceiptCardProps) {
  const day = receipt.startAt ? formatDateInZone(receipt.startAt, timezone) : null;
  const time =
    receipt.startAt && receipt.endAt
      ? `${formatTimeInZone(receipt.startAt, timezone)}–${formatTimeInZone(receipt.endAt, timezone)}`
      : receipt.startAt
        ? formatTimeInZone(receipt.startAt, timezone)
        : null;

  return (
    <section
      aria-label={`Tercatat: ${receipt.title}`}
      className="rounded-xl border border-sage/60 bg-sage-soft p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone="sage" icon={<CheckCircleIcon size={12} />}>
              Tercatat
            </StatusPill>
            <span className="rounded-full border border-sage/50 bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink-sage">
              {receipt.flexibility === "fixed" ? "Tetap" : "Fleksibel"}
            </span>
          </div>
          <h3 className="text-sm font-semibold leading-5 text-ink break-words">
            {receipt.title}
          </h3>
          {(day || time) && (
            <p className="tabular-time text-xs text-ink-sage">
              {[day, time].filter(Boolean).join(" · ")}
            </p>
          )}
          {receipt.summary && receipt.summary !== receipt.title && (
            <p className="text-xs leading-5 text-ink-sage/90 break-words">{receipt.summary}</p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {onUndo && (
            <Button
              variant="ghost"
              size="sm"
              loading={undoing}
              onClick={() => onUndo(receipt.receiptId)}
            >
              Batalkan
            </Button>
          )}
          {onEdit && (
            <Button variant="secondary" size="sm" onClick={() => onEdit(receipt.receiptId)}>
              Ubah
            </Button>
          )}
        </div>
      </div>
      {undoError && (
        <p role="alert" className="mt-2 text-xs leading-5 text-ink-danger">
          {undoError}
        </p>
      )}
    </section>
  );
}
