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
  const pending =
    receipt.status === "pending" ||
    (receipt.status === undefined &&
      Boolean(
        receipt.summary &&
          /\b(menunggu persetujuan|menunggu approval|belum disetujui)\b/i.test(receipt.summary)
      ));
  const applied = !pending && (receipt.status === undefined || receipt.status === "applied");
  const isStrategy = receipt.kind === "strategy_plan";
  const badgeLabel = pending
    ? "Menunggu Persetujuan"
    : !applied
      ? "Belum Diterapkan"
      : isStrategy
        ? "Strategi"
        : receipt.flexibility === "fixed"
          ? "Tetap"
          : "Fleksibel";

  return (
    <section
      aria-label={applied ? `Tercatat: ${receipt.title}` : `Belum diterapkan: ${receipt.title}`}
      className={`rounded-xl border p-4 ${
        applied ? "border-sage/60 bg-sage-soft" : "border-border bg-canvas"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill
              tone={applied ? "sage" : "neutral"}
              icon={applied ? <CheckCircleIcon size={12} /> : undefined}
            >
              {applied ? "Tercatat" : badgeLabel}
            </StatusPill>
            {applied && (
              <span className="rounded-full border border-sage/50 bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink-sage">
                {badgeLabel}
              </span>
            )}
          </div>
          <h3 className="text-sm font-semibold leading-5 text-ink break-words">
            {receipt.title}
          </h3>
          {(day || time) && (
            <p className={`tabular-time text-xs ${applied ? "text-ink-sage" : "text-muted"}`}>
              {[day, time].filter(Boolean).join(" · ")}
            </p>
          )}
          {receipt.summary && receipt.summary !== receipt.title && (
            <p
              className={`text-xs leading-5 break-words ${
                applied ? "text-ink-sage/90" : "text-muted"
              }`}
            >
              {receipt.summary}
            </p>
          )}
        </div>
        {applied && (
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
        )}
      </div>
      {undoError && (
        <p role="alert" className="mt-2 text-xs leading-5 text-ink-danger">
          {undoError}
        </p>
      )}
    </section>
  );
}
