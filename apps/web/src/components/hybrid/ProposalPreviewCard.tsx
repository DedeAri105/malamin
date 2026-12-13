import { useState } from "react";
import { Button, StatusPill } from "../ui";
import { AlertIcon, CalendarClockIcon } from "../Icons";
import {
  formatDateInZone,
  formatTimeInZone,
  localDateTimeToUtcIso,
  utcIsoToLocalDateTimeInput
} from "../../utils/time";
import type { ProposalApplySelection, ProposalPreviewModel } from "./types";

export interface ProposalPreviewCardProps {
  preview: ProposalPreviewModel;
  timezone: string;
  applying?: boolean;
  revising?: boolean;
  error?: string | null;
  onApply: (selection: ProposalApplySelection) => void;
  onRevise: (instruction: string) => void;
  onCancel: () => void;
  onEscalateToChat?: () => void;
}

function initialEnabled(preview: ProposalPreviewModel): Record<string, boolean> {
  const enabled: Record<string, boolean> = {};
  for (const block of preview.blocks) {
    enabled[block.id] = block.enabledByDefault;
  }
  return enabled;
}

function rangeLabel(
  startAt: string | null,
  endAt: string | null,
  timezone: string
): string | null {
  if (!startAt) return null;
  const day = formatDateInZone(startAt, timezone);
  const start = formatTimeInZone(startAt, timezone);
  const end = endAt ? formatTimeInZone(endAt, timezone) : null;
  return `${day} · ${start}${end ? `–${end}` : ""}`;
}

export function ProposalPreviewCard({
  preview,
  timezone,
  applying = false,
  revising = false,
  error = null,
  onApply,
  onRevise,
  onCancel,
  onEscalateToChat
}: ProposalPreviewCardProps) {
  const [enabledState, setEnabledState] = useState<{
    signature: string;
    enabled: Record<string, boolean>;
  } | null>(null);
  const [editedTimes, setEditedTimes] = useState<
    Record<string, { startAt: string; endAt: string }>
  >({});
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [reviseText, setReviseText] = useState("");

  const enabled =
    enabledState?.signature === preview.proposalId
      ? enabledState.enabled
      : initialEnabled(preview);

  const toggleBlock = (blockId: string) => {
    setEnabledState({
      signature: preview.proposalId,
      enabled: { ...enabled, [blockId]: !enabled[blockId] }
    });
  };

  const sortedBlocks = [...preview.blocks].sort((left, right) => {
    const leftTime = left.startAt ? Date.parse(left.startAt) : Number.POSITIVE_INFINITY;
    const rightTime = right.startAt ? Date.parse(right.startAt) : Number.POSITIVE_INFINITY;
    return leftTime - rightTime || left.id.localeCompare(right.id);
  });

  const enabledBlocks = preview.blocks.filter((block) => enabled[block.id]);
  const turnedOff = preview.blocks.filter(
    (block) => block.enabledByDefault && !enabled[block.id]
  );
  const turnedOn = preview.blocks.filter(
    (block) => !block.enabledByDefault && enabled[block.id]
  );
  const editedBlocks = enabledBlocks.filter((block) => editedTimes[block.id]);
  const hasAdjustments = turnedOff.length > 0 || turnedOn.length > 0 || editedBlocks.length > 0;

  const handleApply = () => {
    if (hasAdjustments) {
      const parts: string[] = [];
      if (turnedOff.length > 0) {
        parts.push(`lewati ${turnedOff.map((block) => block.title).join(", ")}`);
      }
      if (turnedOn.length > 0) {
        parts.push(`sertakan ${turnedOn.map((block) => block.title).join(", ")}`);
      }
      for (const block of editedBlocks) {
        const time = editedTimes[block.id]!;
        const start = `${formatDateInZone(time.startAt, timezone)} ${formatTimeInZone(time.startAt, timezone)}`;
        const end = formatTimeInZone(time.endAt, timezone);
        parts.push(`jadwalkan ${block.title} pada ${start}–${end}`);
      }
      onRevise(`Sesuaikan usulan "${preview.title}": ${parts.join("; ")}.`);
      return;
    }
    onApply({ blockIds: enabledBlocks.map((block) => block.id), times: {} });
  };

  const handleRevise = () => {
    const instruction = reviseText.trim();
    if (!instruction || revising) return;
    onRevise(instruction);
    setReviseText("");
    setReviseOpen(false);
  };

  return (
    <section
      aria-label={`Usulan AI: ${preview.title}`}
      className="rounded-xl border border-border bg-surface p-4 space-y-3.5"
    >
      <div className="space-y-0.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary">
          Usulan AI
        </p>
        <h3 className="text-sm font-semibold leading-5 text-ink break-words">{preview.title}</h3>
        {preview.summary && (
          <p className="text-xs leading-5 text-muted break-words">{preview.summary}</p>
        )}
      </div>

      {preview.anchorEvent && (
        <div className="rounded-xl border border-primary/35 bg-primary-soft p-3 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone="primary" icon={<CalendarClockIcon size={12} />}>
              Acara Tetap
            </StatusPill>
            <span className="tabular-time text-[11px] text-ink-teal">
              {rangeLabel(
                preview.anchorEvent.startAt,
                preview.anchorEvent.endAt,
                timezone
              )}
            </span>
          </div>
          <p className="text-sm font-semibold text-ink break-words">
            {preview.anchorEvent.title}
          </p>
        </div>
      )}

      {(preview.hasConflict || preview.displacedCount > 0) && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-warning bg-warning-soft p-3 text-ink-amber"
        >
          <AlertIcon size={16} className="mt-0.5 shrink-0 text-warning" />
          <div className="space-y-0.5 text-xs leading-5">
            {preview.hasConflict && <p>Ada bentrok dengan jadwal lain. Periksa blok sebelum menerapkan.</p>}
            {preview.displacedCount > 0 && (
              <p>{preview.displacedCount} jadwal lama akan tergeser.</p>
            )}
          </div>
        </div>
      )}

      {sortedBlocks.length > 0 && (
        <ul className="space-y-2">
          {sortedBlocks.map((block) => {
            const isEnabled = enabled[block.id] ?? block.enabledByDefault;
            const edited = editedTimes[block.id];
            const startAt = edited?.startAt ?? block.startAt;
            const endAt = edited?.endAt ?? block.endAt;
            const editing = editingBlockId === block.id;
            return (
              <li
                key={block.id}
                className={`rounded-xl border p-3 space-y-1.5 ${
                  isEnabled ? "border-border bg-canvas" : "border-border/60 bg-sand opacity-70"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={isEnabled}
                    onChange={() => toggleBlock(block.id)}
                    aria-label={`Aktifkan ${block.title}`}
                    className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-primary)] cursor-pointer"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-ink break-words">{block.title}</p>
                      {block.editable && isEnabled && (
                        <button
                          type="button"
                          onClick={() => setEditingBlockId(editing ? null : block.id)}
                          className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                        >
                          {editing ? "Selesai" : "Ubah jam"}
                        </button>
                      )}
                    </div>
                    {startAt && (
                      <p className="tabular-time text-[11px] text-muted">
                        {rangeLabel(startAt, endAt, timezone)}
                      </p>
                    )}
                    <p className="text-xs leading-5 text-muted break-words">{block.reason}</p>
                    {editing && (
                      <div className="flex flex-wrap items-end gap-2 pt-1">
                        <label className="text-[11px] font-semibold text-ink">
                          Mulai
                          <input
                            type="datetime-local"
                            value={utcIsoToLocalDateTimeInput(startAt, timezone)}
                            onChange={(event) => {
                              const nextStart = localDateTimeToUtcIso(
                                event.target.value,
                                timezone
                              );
                              if (!nextStart) return;
                              setEditedTimes((prev) => ({
                                ...prev,
                                [block.id]: {
                                  startAt: nextStart,
                                  endAt: prev[block.id]?.endAt ?? endAt ?? nextStart
                                }
                              }));
                            }}
                            className="mt-1 block rounded-lg border border-border bg-surface px-2 py-1 text-xs text-ink focus:border-primary focus:outline-none"
                          />
                        </label>
                        <label className="text-[11px] font-semibold text-ink">
                          Selesai
                          <input
                            type="datetime-local"
                            value={utcIsoToLocalDateTimeInput(endAt, timezone)}
                            onChange={(event) => {
                              const nextEnd = localDateTimeToUtcIso(
                                event.target.value,
                                timezone
                              );
                              if (!nextEnd || !startAt) return;
                              setEditedTimes((prev) => ({
                                ...prev,
                                [block.id]: {
                                  startAt: prev[block.id]?.startAt ?? startAt,
                                  endAt: nextEnd
                                }
                              }));
                            }}
                            className="mt-1 block rounded-lg border border-border bg-surface px-2 py-1 text-xs text-ink focus:border-primary focus:outline-none"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {reviseOpen && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            handleRevise();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            autoFocus
            value={reviseText}
            onChange={(event) => setReviseText(event.target.value)}
            placeholder="Contoh: geser blok latihan ke malam hari"
            aria-label="Instruksi perubahan untuk AI"
            className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-primary focus:outline-none"
          />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            loading={revising}
            disabled={reviseText.trim().length === 0}
          >
            Kirim
          </Button>
        </form>
      )}

      {error && (
        <p role="alert" className="text-xs leading-5 text-ink-danger">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <Button
          variant="primary"
          size="sm"
          loading={applying || (hasAdjustments && revising)}
          disabled={enabledBlocks.length === 0}
          onClick={handleApply}
        >
          {hasAdjustments ? "Sesuaikan dengan AI" : "Terapkan ke Kalender"}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setReviseOpen((prev) => !prev)}
          aria-expanded={reviseOpen}
        >
          Minta AI Ubah
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Batal
        </Button>
        {onEscalateToChat && (
          <button
            type="button"
            onClick={onEscalateToChat}
            className="ml-auto text-xs font-semibold text-primary hover:underline cursor-pointer"
          >
            Lanjut diskusi di Chat →
          </button>
        )}
      </div>
    </section>
  );
}
