import { useEffect, useMemo, useState } from "react";
import type {
  AssistantProposal,
  AssistantProposalStatus,
  AssistantScheduleChangeItem,
  SessionOverride
} from "@malamin/core";
import type { ApiError } from "../api/client";
import {
  formatDateInZone,
  formatTimeInZone,
  getLocalDateKeyInZone,
  isValidTimezone,
  localDateTimeToUtcIso,
  utcIsoToLocalDateTimeInput
} from "../utils/time";
import { CheckCircleIcon, ChevronLeftIcon, ClockIcon, CloseIcon } from "../components/Icons";
import {
  Button,
  ErrorBanner,
  INPUT_CLASSES,
  StatusPill,
  type PillTone
} from "../components/ui";

export interface ScheduleChangeDetailScreenProps {
  proposal: AssistantProposal;
  deciding: boolean;
  revising: boolean;
  error: ApiError | string | null;
  onClearError: () => void;
  onBack: () => void;
  onApprove: (proposal: AssistantProposal) => void | Promise<unknown>;
  onReject: (proposal: AssistantProposal) => void | Promise<unknown>;
  onRevise: (
    proposalId: string,
    proposalHash: string,
    overrides: SessionOverride[]
  ) => Promise<AssistantProposal | null>;
}

const STATUS_META: Record<
  AssistantProposalStatus,
  { tone: PillTone; label: string }
> = {
  pending: { tone: "warning", label: "Menunggu Persetujuan" },
  approved: { tone: "sage", label: "Disetujui & Diterapkan" },
  rejected: { tone: "neutral", label: "Ditolak" },
  expired: { tone: "neutral", label: "Kedaluwarsa" },
  reverted: { tone: "neutral", label: "Dibatalkan (Undo)" }
};

const CHANGE_BADGE: Record<
  AssistantScheduleChangeItem["change"],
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
  },
  unchanged: {
    label: "Tetap",
    className: "border-border bg-sand text-muted"
  }
};

function renderStatusIcon(status: AssistantProposalStatus) {
  if (status === "pending") return <ClockIcon size={12} />;
  if (status === "approved") return <CheckCircleIcon size={12} />;
  if (status === "rejected") return <CloseIcon size={12} />;
  return undefined;
}

function formatSlotSummary(
  slot: { start_at: string; end_at: string },
  timezone: string
): string {
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  const startDay = getLocalDateKeyInZone(slot.start_at, safeTz);
  const endDay = getLocalDateKeyInZone(slot.end_at, safeTz);
  const startClock = formatTimeInZone(slot.start_at, safeTz);
  const endClock = formatTimeInZone(slot.end_at, safeTz);
  if (startDay && endDay && startDay === endDay) {
    return `${startClock}–${endClock}`;
  }
  return `${formatDateInZone(slot.start_at, safeTz)} ${startClock} – ${formatDateInZone(slot.end_at, safeTz)} ${endClock}`;
}

function formatDurationMinutes(slot: { start_at: string; end_at: string }): number | null {
  const startMs = Date.parse(slot.start_at);
  const endMs = Date.parse(slot.end_at);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }
  return Math.round((endMs - startMs) / 60_000);
}

interface DayGroup {
  dateKey: string;
  dayLabel: string;
  items: AssistantScheduleChangeItem[];
}

function buildInitialInputs(proposal: AssistantProposal): Record<string, string> {
  const diff = proposal.schedule_diff;
  if (!diff) return {};
  const next: Record<string, string> = {};
  for (const item of diff.changes) {
    if (item.change !== "removed" && item.after) {
      next[item.key] = utcIsoToLocalDateTimeInput(item.after.start_at, diff.timezone);
    }
  }
  return next;
}

export function ScheduleChangeDetailScreen({
  proposal,
  deciding,
  revising,
  error,
  onClearError,
  onBack,
  onApprove,
  onReject,
  onRevise
}: ScheduleChangeDetailScreenProps) {
  const initialInputs = useMemo(() => buildInitialInputs(proposal), [proposal]);
  const [startInputs, setStartInputs] = useState<Record<string, string>>(initialInputs);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setStartInputs(initialInputs);
    setLocalError(null);
  }, [initialInputs, proposal.id, proposal.proposal_hash]);

  const scheduleDiff = proposal.schedule_diff;
  const timezone = scheduleDiff?.timezone ?? "Asia/Jakarta";
  const statusMeta = STATUS_META[proposal.status];
  const busy = deciding || revising;
  const isPending = proposal.status === "pending";

  const dayGroups = useMemo<DayGroup[]>(() => {
    if (!scheduleDiff) return [];
    const grouped = new Map<string, { anchorIso: string; items: AssistantScheduleChangeItem[] }>();
    for (const item of scheduleDiff.changes) {
      const anchorIso = item.after?.start_at ?? item.before?.start_at ?? proposal.created_at;
      const dateKey = getLocalDateKeyInZone(anchorIso, scheduleDiff.timezone) || "lainnya";
      const existing = grouped.get(dateKey);
      if (existing) {
        existing.items.push(item);
      } else {
        grouped.set(dateKey, { anchorIso, items: [item] });
      }
    }

    return Array.from(grouped.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, group]) => ({
        dateKey,
        dayLabel:
          dateKey === "lainnya"
            ? "Jadwal lainnya"
            : formatDateInZone(group.anchorIso, scheduleDiff.timezone),
        items: [...group.items].sort((a, b) => {
          const aTime = a.after?.start_at ?? a.before?.start_at ?? "";
          const bTime = b.after?.start_at ?? b.before?.start_at ?? "";
          return aTime.localeCompare(bTime);
        })
      }));
  }, [scheduleDiff, proposal.created_at]);

  const editedItems = useMemo(() => {
    if (!scheduleDiff || !isPending) return [];
    return scheduleDiff.changes.filter((item) => {
      if (item.change === "removed" || !item.after) return false;
      const current = startInputs[item.key] ?? "";
      const initial = initialInputs[item.key] ?? "";
      return current !== initial;
    });
  }, [scheduleDiff, isPending, startInputs, initialInputs]);

  const hasEdits = editedItems.length > 0;

  const handleRecalculate = async () => {
    if (!scheduleDiff || !isPending || busy) return;
    setLocalError(null);
    onClearError();

    if (editedItems.length === 0) {
      setLocalError(
        "Ubah minimal satu waktu mulai pada kolom Sesudah terlebih dahulu sebelum menghitung ulang."
      );
      return;
    }

    const overrides: SessionOverride[] = [];
    for (const item of editedItems) {
      const rawValue = startInputs[item.key] ?? "";
      const utcIso = localDateTimeToUtcIso(rawValue, scheduleDiff.timezone);
      if (!utcIso) {
        setLocalError(
          `Waktu mulai untuk "${item.title}" tidak valid atau tidak dapat diselesaikan di zona ${scheduleDiff.timezone}.`
        );
        return;
      }
      overrides.push({
        task_id: item.task_id,
        preparation_step_id: item.preparation_step_id,
        start_at: utcIso.replace(/\.\d{3}Z$/, "Z")
      });
    }

    await onRevise(proposal.id, proposal.proposal_hash, overrides);
  };

  return (
    <div className="space-y-5">
      {/* Top navigation & status header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="secondary" size="sm" onClick={onBack} disabled={busy}>
          <ChevronLeftIcon size={15} />
          <span>Kembali ke Asisten</span>
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          <StatusPill tone={statusMeta.tone} icon={renderStatusIcon(proposal.status)}>
            {statusMeta.label}
          </StatusPill>
          <span className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-muted">
            Jadwal Ulang Rencana
          </span>
        </div>
      </div>

      {/* Main summary card */}
      <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
        <div className="space-y-1.5">
          <h2 className="text-lg font-bold text-ink">Detail Perubahan Jadwal</h2>
          <p className="text-sm font-semibold text-primary">{proposal.title}</p>
          {proposal.summary && (
            <p className="text-sm leading-6 text-muted">{proposal.summary}</p>
          )}
          <p className="font-mono text-[11px] text-muted">Zona waktu: {timezone}</p>
        </div>

        <ErrorBanner
          error={localError ?? error}
          onDismiss={() => {
            setLocalError(null);
            onClearError();
          }}
        />

        {proposal.diff.length > 0 && (
          <div className="rounded-lg bg-sand p-3.5 space-y-2">
            <h3 className="text-xs font-semibold text-ink">Alasan &amp; Catatan Rencana</h3>
            <dl className="space-y-1.5 text-xs leading-5">
              {proposal.diff.map((row) => (
                <div key={row.field} className="grid gap-1 sm:grid-cols-[160px_minmax(0,1fr)]">
                  <dt className="font-medium text-muted">{row.label || row.field}</dt>
                  <dd className="text-ink break-words">
                    {row.after ?? row.before ?? "—"}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {/* Day-grouped Before vs After timeline */}
        {scheduleDiff ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink">
                Perbandingan Sebelum vs Sesudah
              </h3>
              {isPending && (
                <p className="text-xs text-muted">
                  Geser waktu pada kolom Sesudah lalu klik Hitung ulang jika perlu penyesuaian.
                </p>
              )}
            </div>

            {dayGroups.length === 0 ? (
              <p className="rounded-lg border border-border bg-canvas px-4 py-3 text-xs text-muted">
                Belum ada rincian blok jadwal pada usulan ini.
              </p>
            ) : (
              <div className="space-y-4">
                {dayGroups.map((group) => (
                  <div
                    key={group.dateKey}
                    className="rounded-xl border border-border bg-canvas/60 overflow-hidden"
                  >
                    <div className="border-b border-border bg-sand/70 px-4 py-2.5">
                      <h4 className="text-xs font-semibold text-ink">{group.dayLabel}</h4>
                    </div>

                    <ul className="divide-y divide-border/80">
                      {group.items.map((item) => {
                        const badge = CHANGE_BADGE[item.change];
                        const durationMins = item.after
                          ? formatDurationMinutes(item.after)
                          : item.before
                            ? formatDurationMinutes(item.before)
                            : null;
                        const canEdit = isPending && item.change !== "removed" && item.after !== null;
                        const currentInput = startInputs[item.key] ?? "";
                        const initialInput = initialInputs[item.key] ?? "";
                        const isModified = canEdit && currentInput !== initialInput;

                        return (
                          <li key={item.key} className="p-4 space-y-3 bg-surface">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <span className="text-sm font-semibold text-ink break-words">
                                  {item.title}
                                </span>
                                {durationMins !== null && (
                                  <span className="tabular-time text-xs text-muted">
                                    · {durationMins} mnt
                                  </span>
                                )}
                              </div>
                              <span
                                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            </div>

                            <div className="grid gap-3 sm:grid-cols-2">
                              <div className="rounded-lg border border-border/80 bg-sand/50 px-3 py-2.5 space-y-1">
                                <p className="text-[11px] font-semibold text-muted">Sebelum</p>
                                {item.before ? (
                                  <p
                                    className={`tabular-time text-xs ${
                                      item.change === "moved" || item.change === "removed"
                                        ? "line-through text-muted"
                                        : "text-ink"
                                    }`}
                                  >
                                    {formatSlotSummary(item.before, scheduleDiff.timezone)}
                                  </p>
                                ) : (
                                  <p className="text-xs text-muted">Belum terjadwal</p>
                                )}
                              </div>

                              <div className="rounded-lg border border-border bg-canvas/70 px-3 py-2.5 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="text-[11px] font-semibold text-primary">Sesudah</p>
                                  {isModified && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setStartInputs((prev) => ({
                                          ...prev,
                                          [item.key]: initialInput
                                        }))
                                      }
                                      className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                                    >
                                      Reset jam
                                    </button>
                                  )}
                                </div>

                                {item.change === "removed" || !item.after ? (
                                  <p className="text-xs font-medium text-ink-danger">
                                    Dihapus dari rencana
                                  </p>
                                ) : (
                                  <div className="space-y-2">
                                    <p className="tabular-time text-xs font-semibold text-ink">
                                      {formatSlotSummary(item.after, scheduleDiff.timezone)}
                                    </p>

                                    {canEdit && (
                                      <div>
                                        <label
                                          htmlFor={`schedule-override-${item.key}`}
                                          className="block text-[11px] font-medium text-muted mb-1"
                                        >
                                          Ubah waktu mulai ({scheduleDiff.timezone})
                                        </label>
                                        <input
                                          id={`schedule-override-${item.key}`}
                                          type="datetime-local"
                                          value={currentInput}
                                          disabled={busy}
                                          onChange={(e) => {
                                            const value = e.target.value;
                                            setLocalError(null);
                                            setStartInputs((prev) => ({
                                              ...prev,
                                              [item.key]: value
                                            }));
                                          }}
                                          aria-label={`Ubah waktu mulai ${item.title}`}
                                          className={`${INPUT_CLASSES} tabular-time`}
                                        />
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="rounded-lg border border-border bg-canvas px-4 py-3 text-xs text-muted">
            Ringkasan jadwal terstruktur tidak tersedia untuk usulan ini.
          </p>
        )}

        {/* Decision & Recalculate Actions */}
        {isPending && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <div>
              {scheduleDiff && (
                <Button
                  type="button"
                  variant="secondary"
                  loading={revising}
                  disabled={busy || !hasEdits}
                  onClick={() => void handleRecalculate()}
                >
                  Hitung ulang
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => void onReject(proposal)}
              >
                Tolak
              </Button>
              <Button
                type="button"
                variant="primary"
                loading={deciding}
                disabled={busy}
                onClick={() => void onApprove(proposal)}
              >
                Setujui Perubahan
              </Button>
            </div>
          </div>
        )}

        <details className="border-t border-border pt-3 text-xs text-muted">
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
      </section>
    </div>
  );
}
