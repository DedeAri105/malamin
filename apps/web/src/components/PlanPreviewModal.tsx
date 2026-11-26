import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ApplyPlanResponse,
  Energy,
  PlanDraft,
  PlanDraftInputStep,
  PreparationStep,
  Task
} from "@malamin/core";
import { api, ApiError } from "../api/client";
import {
  AlertIcon,
  CheckCircleIcon,
  ClockIcon,
  CloseIcon,
  FlagIcon,
  LayersIcon,
  PlusIcon,
  RefreshIcon,
  TrashIcon
} from "./Icons";
import {
  Button,
  ConfirmDialog,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  StatusPill,
  trapFocusKeyDown
} from "./ui";
import { ENERGY_LABELS } from "../utils/labels";
import {
  formatDateTimeInZone,
  formatTimeInZone,
  localDateTimeToUtcIso,
  utcIsoToLocalDateTimeInput
} from "../utils/time";

const CONFLICT_LABELS: Record<string, string> = {
  WINDOW_TOO_SHORT: "Jendela waktu terlalu pendek",
  DEADLINE_VIOLATION: "Melewati tenggat",
  INSUFFICIENT_CAPACITY: "Waktu tidak cukup",
  NO_AVAILABLE_SLOTS: "Tidak ada slot kosong",
  COMMITMENT_CONFLICT: "Bentrok dengan komitmen"
};


export interface PlanPreviewModalProps {
  open: boolean;
  task: Task | null;
  timezone: string;
  currentContextVersion: number;
  onClose: () => void;
  onPlanApplied: (result: ApplyPlanResponse) => Promise<void> | void;
}

interface EditableStep {
  id: string;
  task_id: string;
  title: string;
  estimated_minutes: number;
  order: number;
  energy_requirement: Energy;
  serverVersion?: number;
  persisted?: boolean;
}

function defaultWindowInputs(timezone: string): { startLocal: string; endLocal: string } {
  const now = new Date();
  const start = new Date(now.getTime() + 15 * 60 * 1000);
  // Round up to next 5 minutes
  start.setSeconds(0, 0);
  const rem = start.getMinutes() % 5;
  if (rem !== 0) start.setMinutes(start.getMinutes() + (5 - rem));
  const end = new Date(start.getTime() + 4 * 60 * 60 * 1000);
  return {
    startLocal: utcIsoToLocalDateTimeInput(start.toISOString(), timezone),
    endLocal: utcIsoToLocalDateTimeInput(end.toISOString(), timezone)
  };
}

function getActionablePlanError(err: ApiError): string {
  switch (err.code) {
    case "CONTEXT_VERSION_CONFLICT":
      return "Konteks rencana berubah (tugas, rutinitas, atau komitmen baru saja diperbarui). Hitung ulang pratinjau agar jadwal sesuai data terbaru sebelum menyetujui.";
    case "APPROVAL_REQUIRED":
      return "Persetujuan tidak cocok atau sudah tidak berlaku untuk versi pratinjau ini. Hitung ulang pratinjau lalu setujui ulang.";
    case "CONSTRAINT_VIOLATION":
      return "Ada kendala inti yang belum terpenuhi (misalnya jendela waktu terlalu sempit atau melewati deadline). Ubah langkah persiapan atau perluas jendela waktu.";
    case "PLAN_EXPIRED":
      return "Pratinjau rencana ini sudah kedaluwarsa. Hitung ulang pratinjau baru sebelum menerapkan.";
    default:
      return err.message;
  }
}

export function PlanPreviewModal({
  open,
  task,
  timezone,
  currentContextVersion,
  onClose,
  onPlanApplied
}: PlanPreviewModalProps) {
  const [stage, setStage] = useState<"prepare" | "preview">("prepare");
  const [steps, setSteps] = useState<EditableStep[]>([]);
  const [loadingProposal, setLoadingProposal] = useState(false);

  const [windowStartLocal, setWindowStartLocal] = useState("");
  const [windowEndLocal, setWindowEndLocal] = useState("");
  const [currentEnergy, setCurrentEnergy] = useState<Energy>("medium");

  const [computingDraft, setComputingDraft] = useState(false);
  const [planDraft, setPlanDraft] = useState<PlanDraft | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [confirmRejectOpen, setConfirmRejectOpen] = useState(false);

  const [error, setError] = useState<ApiError | string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Initialize when opened for a task
  useEffect(() => {
    if (!open || !task) return;
    setStage("prepare");
    setPlanDraft(null);
    setError(null);
    setConfirmRejectOpen(false);

    const defaults = defaultWindowInputs(timezone);
    setWindowStartLocal(defaults.startLocal);
    setWindowEndLocal(defaults.endLocal);
    setCurrentEnergy(task.energy_requirement);

    let cancelled = false;
    setLoadingProposal(true);
    api
      .createPreparationProposal({ task_id: task.id, source: "template" })
      .then((proposal) => {
        if (cancelled) return;
        setSteps(
          proposal.steps.map((s: PreparationStep) => ({
            id: s.id,
            task_id: s.task_id,
            title: s.title,
            estimated_minutes: s.estimated_minutes,
            order: s.order,
            energy_requirement: s.energy_requirement,
            serverVersion: s.version,
            persisted: true
          }))
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err : "Gagal menyusun usulan langkah persiapan.");
        setSteps([
          {
            id: `step_local_${Date.now()}`,
            task_id: task.id,
            title: `Kerjakan ${task.title}`,
            estimated_minutes: task.estimate_minutes ?? 45,
            order: 1,
            energy_requirement: task.energy_requirement
          }
        ]);
      })
      .finally(() => {
        if (!cancelled) setLoadingProposal(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, task, timezone]);

  // Tick every 5s while preview is open to detect expiry honestly
  useEffect(() => {
    if (!open || stage !== "preview") return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, [open, stage]);

  // Focus trap & Escape
  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !approving && !rejecting && !confirmRejectOpen) {
        onClose();
        return;
      }
      if (!confirmRejectOpen) {
        trapFocusKeyDown(dialogRef.current, event);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, approving, rejecting, confirmRejectOpen, onClose]);

  const isExpired = useMemo(() => {
    if (!planDraft) return false;
    return planDraft.status === "expired" || Date.parse(planDraft.expires_at) <= nowTick;
  }, [planDraft, nowTick]);

  const isContextStale = useMemo(() => {
    if (!planDraft) return false;
    return planDraft.expected_context_version < currentContextVersion;
  }, [planDraft, currentContextVersion]);

  const blockingConflicts = useMemo(
    () => (planDraft?.conflicts ?? []).filter((c) => c.severity === "blocking"),
    [planDraft]
  );

  const canApprove =
    planDraft !== null &&
    planDraft.status === "awaiting_approval" &&
    !isExpired &&
    !isContextStale &&
    blockingConflicts.length === 0;

  if (!open || !task) return null;

  const handleStepChange = (index: number, patch: Partial<EditableStep>) => {
    setSteps((prev) => prev.map((step, i) => (i === index ? { ...step, ...patch } : step)));
  };

  const handleAddStep = () => {
    setSteps((prev) => [
      ...prev,
      {
        id: `step_custom_${Date.now()}_${prev.length + 1}`,
        task_id: task.id,
        title: `Langkah ${prev.length + 1}`,
        estimated_minutes: 30,
        order: prev.length + 1,
        energy_requirement: "medium"
      }
    ]);
  };

  const handleRemoveStep = (index: number) => {
    setSteps((prev) =>
      prev.filter((_, i) => i !== index).map((step, i) => ({ ...step, order: i + 1 }))
    );
  };

  const handleComputePreview = async () => {
    setError(null);
    const startUtc = localDateTimeToUtcIso(windowStartLocal, timezone);
    const endUtc = localDateTimeToUtcIso(windowEndLocal, timezone);
    if (!startUtc || !endUtc) {
      setError("Format jendela waktu mulai atau selesai tidak valid.");
      return;
    }
    if (Date.parse(endUtc) <= Date.parse(startUtc)) {
      setError("Waktu selesai jendela harus setelah waktu mulai.");
      return;
    }

    const validSteps: PlanDraftInputStep[] = [];
    for (let i = 0; i < steps.length; i += 1) {
      const s = steps[i];
      if (!s.title.trim()) {
        setError(`Judul langkah ke-${i + 1} tidak boleh kosong.`);
        return;
      }
      if (!Number.isInteger(s.estimated_minutes) || s.estimated_minutes < 5 || s.estimated_minutes > 1440) {
        setError(`Durasi langkah ke-${i + 1} harus antara 5 sampai 1440 menit.`);
        return;
      }
      validSteps.push({
        id: s.id,
        task_id: task.id,
        title: s.title.trim(),
        estimated_minutes: s.estimated_minutes,
        order: i + 1,
        energy_requirement: s.energy_requirement
      });
    }

    setComputingDraft(true);
    try {
      const draft = await api.createPlanDraft({
        task_ids: [task.id],
        preparation_steps: validSteps.length > 0 ? validSteps : undefined,
        window: {
          start_at: startUtc.replace(/\.\d{3}Z$/, "Z"),
          end_at: endUtc.replace(/\.\d{3}Z$/, "Z"),
          timezone
        },
        current_energy: currentEnergy
      });
      setPlanDraft(draft);
      setStage("preview");
      setNowTick(Date.now());
    } catch (err) {
      if (err instanceof ApiError) {
        setError(
          new ApiError({
            status: err.status,
            code: err.code,
            message: getActionablePlanError(err),
            retryable: err.retryable,
            details: err.details,
            requestId: err.requestId
          })
        );
      } else {
        setError("Gagal menghitung pratinjau rencana deterministik.");
      }
    } finally {
      setComputingDraft(false);
    }
  };

  const handleApproveAndApply = async () => {
    if (!planDraft || !canApprove) return;
    setError(null);
    setApproving(true);
    try {
      const decisionRes = await api.decidePlanDraft(planDraft.id, {
        decision: "approve",
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version
      });
      const approvalToken = decisionRes.approval?.approval_token;
      if (!approvalToken) {
        throw new Error("Token persetujuan tidak diterima dari server.");
      }
      const applied = await api.applyPlanDraft(planDraft.id, {
        draft_id: planDraft.id,
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version,
        approval_token: approvalToken
      });
      await onPlanApplied(applied);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(
          new ApiError({
            status: err.status,
            code: err.code,
            message: getActionablePlanError(err),
            retryable: err.retryable,
            details: err.details,
            requestId: err.requestId
          })
        );
      } else {
        setError(err instanceof Error ? err.message : "Gagal menerapkan rencana.");
      }
    } finally {
      setApproving(false);
    }
  };

  const handleRejectDraft = async () => {
    if (!planDraft) return;
    setError(null);
    setRejecting(true);
    try {
      const res = await api.decidePlanDraft(planDraft.id, {
        decision: "reject",
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version
      });
      setPlanDraft(res.draft);
      setConfirmRejectOpen(false);
      onClose();
    } catch (err) {
      setConfirmRejectOpen(false);
      if (err instanceof ApiError) {
        setError(
          new ApiError({
            status: err.status,
            code: err.code,
            message: getActionablePlanError(err),
            retryable: err.retryable,
            details: err.details,
            requestId: err.requestId
          })
        );
      } else {
        setError("Gagal menolak pratinjau rencana.");
      }
    } finally {
      setRejecting(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 overflow-y-auto"
        role="presentation"
        onClick={(e) => {
          if (e.target === e.currentTarget && !approving && !rejecting) onClose();
        }}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="plan-preview-title"
          className="overlay-lift my-auto w-full max-w-3xl rounded-2xl border border-border bg-surface p-5 sm:p-6 max-h-[90vh] overflow-y-auto"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-border pb-4">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="plan-preview-title" className="text-lg font-semibold text-ink">
                  {stage === "prepare" ? "Susun Langkah & Jendela Rencana" : "Pratinjau Rencana"}
                </h2>
                {stage === "prepare" ? (
                  <StatusPill tone="draft" icon={<LayersIcon size={12} />}>
                    Usulan Editable
                  </StatusPill>
                ) : isExpired ? (
                  <StatusPill tone="danger" icon={<AlertIcon size={12} />}>
                    Kedaluwarsa
                  </StatusPill>
                ) : isContextStale ? (
                  <StatusPill tone="warning" icon={<AlertIcon size={12} />}>
                    Konteks Berubah
                  </StatusPill>
                ) : (
                  <StatusPill tone="warning" icon={<ClockIcon size={12} />}>
                    Menunggu Persetujuan
                  </StatusPill>
                )}
              </div>
              <p className="text-sm font-medium text-ink break-words">{task.title}</p>
              {task.deadline && (
                <div className="pt-0.5">
                  <StatusPill tone="coral" icon={<FlagIcon size={12} />}>
                    Target: {formatDateTimeInZone(task.deadline, timezone)}
                  </StatusPill>
                </div>
              )}
            </div>

            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              disabled={approving || rejecting}
              aria-label="Tutup panel pratinjau rencana"
              className="rounded-lg p-1.5 text-muted hover:bg-sand hover:text-ink cursor-pointer shrink-0"
            >
              <CloseIcon size={18} />
            </button>
          </div>

          <div className="mt-4">
            <ErrorBanner
              error={error}
              onRetry={stage === "preview" ? () => void handleComputePreview() : undefined}
              retryLabel="Hitung Ulang Pratinjau"
              onDismiss={() => setError(null)}
            />
          </div>

          {stage === "prepare" ? (
            <div className="mt-4 space-y-5">
              {/* Step 1: Preparation Steps */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-ink">Langkah Persiapan (Draft)</h3>
                    <p className="text-xs text-muted">
                      Ubah judul, estimasi durasi, atau kebutuhan energi sebelum planner menghitung
                      jadwal. Belum masuk ke rencana aktif.
                    </p>
                  </div>
                  <Button variant="secondary" size="sm" onClick={handleAddStep}>
                    <PlusIcon size={14} />
                    <span>Tambah Langkah</span>
                  </Button>
                </div>

                {loadingProposal ? (
                  <div className="rounded-xl bg-sand p-4 text-xs text-muted">
                    Menyusun usulan langkah persiapan...
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {steps.map((step, index) => (
                      <div
                        key={step.id}
                        className="draft-dashed rounded-xl bg-canvas p-3 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="tabular-time text-xs font-semibold text-primary">
                            Langkah {index + 1}
                          </span>
                          {steps.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveStep(index)}
                              aria-label={`Hapus langkah ${index + 1}`}
                              className="rounded-lg p-1 text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                            >
                              <TrashIcon size={14} />
                            </button>
                          )}
                        </div>
                        <div className="grid gap-2.5 sm:grid-cols-[1fr_110px_150px]">
                          <div>
                            <label
                              htmlFor={`step-title-${index}`}
                              className="sr-only"
                            >
                              Judul langkah {index + 1}
                            </label>
                            <input
                              id={`step-title-${index}`}
                              type="text"
                              value={step.title}
                              onChange={(e) => handleStepChange(index, { title: e.target.value })}
                              className={INPUT_CLASSES}
                              placeholder="Judul langkah persiapan"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`step-min-${index}`}
                              className="sr-only"
                            >
                              Estimasi menit langkah {index + 1}
                            </label>
                            <input
                              id={`step-min-${index}`}
                              type="number"
                              min={5}
                              max={1440}
                              value={step.estimated_minutes}
                              onChange={(e) =>
                                handleStepChange(index, {
                                  estimated_minutes: Number(e.target.value) || 0
                                })
                              }
                              className={`${INPUT_CLASSES} tabular-time`}
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`step-energy-${index}`}
                              className="sr-only"
                            >
                              Energi langkah {index + 1}
                            </label>
                            <select
                              id={`step-energy-${index}`}
                              value={step.energy_requirement}
                              onChange={(e) =>
                                handleStepChange(index, {
                                  energy_requirement: e.target.value as Energy
                                })
                              }
                              className={INPUT_CLASSES}
                            >
                              {(Object.keys(ENERGY_LABELS) as Energy[]).map((en) => (
                                <option key={en} value={en}>
                                  {ENERGY_LABELS[en]}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Step 2: Explicit Window + Energy */}
              <section className="rounded-xl bg-sand p-4 space-y-3">
                <h3 className="text-sm font-semibold text-ink">
                  Jendela Waktu Perencanaan ({timezone})
                </h3>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="plan-window-start" className={LABEL_CLASSES}>
                      Mulai
                    </label>
                    <input
                      id="plan-window-start"
                      type="datetime-local"
                      value={windowStartLocal}
                      onChange={(e) => setWindowStartLocal(e.target.value)}
                      className={`${INPUT_CLASSES} tabular-time`}
                    />
                  </div>
                  <div>
                    <label htmlFor="plan-window-end" className={LABEL_CLASSES}>
                      Selesai
                    </label>
                    <input
                      id="plan-window-end"
                      type="datetime-local"
                      value={windowEndLocal}
                      onChange={(e) => setWindowEndLocal(e.target.value)}
                      className={`${INPUT_CLASSES} tabular-time`}
                    />
                  </div>
                  <div>
                    <label htmlFor="plan-energy" className={LABEL_CLASSES}>
                      Energi saat ini
                    </label>
                    <select
                      id="plan-energy"
                      value={currentEnergy}
                      onChange={(e) => setCurrentEnergy(e.target.value as Energy)}
                      className={INPUT_CLASSES}
                    >
                      {(Object.keys(ENERGY_LABELS) as Energy[]).map((en) => (
                        <option key={en} value={en}>
                          {ENERGY_LABELS[en]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </section>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
                <Button variant="secondary" onClick={onClose} disabled={computingDraft}>
                  Batal
                </Button>
                <Button
                  variant="primary"
                  onClick={() => void handleComputePreview()}
                  loading={computingDraft}
                  disabled={loadingProposal}
                >
                  Hitung Pratinjau Rencana
                </Button>
              </div>
            </div>
          ) : planDraft ? (
            <div className="mt-4 space-y-5">
              {/* Staleness / Expiry alert */}
              {(isExpired || isContextStale) && (
                <div
                  role="alert"
                  className="rounded-xl border border-warning bg-warning-soft p-4 text-ink-amber space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <AlertIcon size={18} className="mt-0.5 shrink-0 text-warning" />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-ink">
                        {isExpired
                          ? "Pratinjau ini sudah kedaluwarsa dan tidak dapat diterapkan."
                          : "Konteks rencana berubah sejak pratinjau dibuat."}
                      </p>
                      <p className="text-xs leading-5">
                        Hitung ulang pratinjau agar planner memvalidasi ulang terhadap komitmen dan
                        kondisi terbaru.
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleComputePreview()}
                    loading={computingDraft}
                  >
                    <RefreshIcon size={14} />
                    <span>Hitung Ulang Pratinjau</span>
                  </Button>
                </div>
              )}

              {/* Conflicts & Alternatives */}
              {planDraft.conflicts.length > 0 && (
                <section
                  aria-label="Konflik dan alternatif jadwal"
                  className="rounded-xl border border-warning bg-warning-soft p-4 space-y-3"
                >
                  <div className="flex items-start gap-2">
                    <AlertIcon size={18} className="mt-0.5 shrink-0 text-warning" />
                    <div>
                      <h3 className="text-sm font-semibold text-ink">
                        Konflik Terdeteksi ({planDraft.conflicts.length})
                      </h3>
                      <p className="text-xs text-ink-amber">
                        {blockingConflicts.length > 0
                          ? "Persetujuan ditahan sampai konflik blocking diselesaikan. Ubah langkah atau perluas jendela waktu."
                          : "Periksa peringatan sebelum menyetujui rencana."}
                      </p>
                    </div>
                  </div>
                  <ul className="space-y-1.5 text-xs text-ink">
                    {planDraft.conflicts.map((conflict, idx) => (
                      <li key={idx} className="rounded-lg bg-surface/80 px-3 py-2">
                        <span className="text-[11px] font-semibold text-ink-amber">
                          {CONFLICT_LABELS[conflict.code]} ·{" "}
                          {conflict.severity === "blocking"
                            ? "harus diselesaikan"
                            : "perlu diperiksa"}
                        </span>
                        <p className="mt-0.5">{conflict.message}</p>
                      </li>
                    ))}
                  </ul>
                  {planDraft.alternatives.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <p className="text-xs font-semibold text-ink">Alternatif yang disarankan:</p>
                      <ul className="space-y-1 text-xs text-ink-amber">
                        {planDraft.alternatives.map((alt, idx) => (
                          <li key={idx}>
                            • <strong>{alt.label}:</strong> {alt.description}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              )}

              {/* Proposed Sessions (Dashed DraftGhost) */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-ink">
                    Usulan Sesi ({planDraft.sessions.length})
                  </h3>
                  <span className="tabular-time text-xs text-muted">
                    Jendela: {formatTimeInZone(planDraft.window.start_at, planDraft.window.timezone)}
                    –{formatTimeInZone(planDraft.window.end_at, planDraft.window.timezone)} (
                    {planDraft.window.timezone})
                  </span>
                </div>

                {planDraft.sessions.length === 0 ? (
                  <div className="rounded-xl bg-sand p-4 text-xs text-muted">
                    Belum ada sesi yang muat pada jendela ini. Klik Ubah untuk menyesuaikan durasi
                    atau memperluas jendela waktu.
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {planDraft.sessions.map((session) => (
                      <li
                        key={session.id}
                        className="draft-dashed rounded-xl bg-surface p-3.5 space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-ink break-words">
                            {session.title}
                          </p>
                          <StatusPill tone="draft">Pratinjau Draft</StatusPill>
                        </div>
                        <p className="tabular-time text-xs font-medium text-primary">
                          {formatDateTimeInZone(session.start_at, planDraft.window.timezone)} –{" "}
                          {formatTimeInZone(session.end_at, planDraft.window.timezone)} ·{" "}
                          {session.duration_minutes} menit
                          {session.chunk_count > 1
                            ? ` (Bagian ${session.chunk_index}/${session.chunk_count})`
                            : ""}
                        </p>
                        <p className="text-xs text-muted">{session.reason}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Reasons & Assumptions in Sand Tray (no nested white cards) */}
              <section className="rounded-xl bg-sand p-4 space-y-3">
                <h3 className="text-sm font-semibold text-ink">Alasan & Asumsi Planner</h3>
                {planDraft.reasons.length > 0 && (
                  <ul className="space-y-1 text-xs leading-5 text-ink">
                    {planDraft.reasons.map((reason, idx) => (
                      <li key={idx}>• {reason}</li>
                    ))}
                  </ul>
                )}
                {planDraft.assumptions.length > 0 && (
                  <div className="border-t border-border pt-2.5 space-y-1">
                    <p className="text-xs font-semibold text-muted">Asumsi aktif:</p>
                    <ul className="space-y-1 text-xs leading-5 text-muted">
                      {planDraft.assumptions.map((assumption, idx) => (
                        <li key={idx}>• {assumption}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              {/* Diff Summary */}
              <section className="rounded-xl bg-sand p-4 space-y-2">
                <h3 className="text-sm font-semibold text-ink">Ringkasan Perubahan (Diff)</h3>
                <div className="grid gap-3 sm:grid-cols-2 text-xs">
                  <div>
                    <p className="font-semibold text-muted">
                      Rencana Sebelumnya ({planDraft.diff.before.length})
                    </p>
                    {planDraft.diff.before.length === 0 ? (
                      <p className="mt-1 text-muted">Belum ada sesi aktif sebelumnya.</p>
                    ) : (
                      <ul className="mt-1 space-y-1 text-muted">
                        {planDraft.diff.before.map((entry, idx) => (
                          <li key={idx} className="tabular-time">
                            − {entry.title} ({formatTimeInZone(entry.start_at, timezone)}–
                            {formatTimeInZone(entry.end_at, timezone)})
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <p className="font-semibold text-ink-teal">
                      Usulan Baru ({planDraft.diff.after.length})
                    </p>
                    {planDraft.diff.after.length === 0 ? (
                      <p className="mt-1 text-muted">Tidak ada sesi baru.</p>
                    ) : (
                      <ul className="mt-1 space-y-1 text-ink">
                        {planDraft.diff.after.map((entry, idx) => (
                          <li key={idx} className="tabular-time">
                            + {entry.title} ({formatTimeInZone(entry.start_at, timezone)}–
                            {formatTimeInZone(entry.end_at, timezone)})
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </section>

              {/* Honest Mono Metadata */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-sand px-3 py-2 font-mono text-[11px] text-muted">
                <span title={planDraft.plan_hash}>
                  planHash: {planDraft.plan_hash.slice(0, 19)}…
                </span>
                <span>contextVersion: v{planDraft.expected_context_version}</span>
                <span className="tabular-time">
                  berlaku s.d. {formatTimeInZone(planDraft.expires_at, timezone)}
                </span>
              </div>

              {/* Three aligned actions: Ubah, Tolak, Setujui Rencana */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setError(null);
                    setStage("prepare");
                  }}
                  disabled={approving || rejecting}
                >
                  Ubah
                </Button>

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="danger-outline"
                    onClick={() => setConfirmRejectOpen(true)}
                    disabled={approving || rejecting || planDraft.status === "rejected"}
                  >
                    Tolak
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => void handleApproveAndApply()}
                    loading={approving}
                    disabled={!canApprove || rejecting}
                  >
                    <CheckCircleIcon size={15} />
                    <span>Setujui Rencana</span>
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <ConfirmDialog
        open={confirmRejectOpen}
        title="Tolak pratinjau rencana?"
        description="Pratinjau ini akan ditandai ditolak dan tidak mengubah rencana aktif maupun jadwal tugasmu."
        confirmLabel="Ya, Tolak Pratinjau"
        destructive
        loading={rejecting}
        onConfirm={() => void handleRejectDraft()}
        onCancel={() => setConfirmRejectOpen(false)}
      />
    </>
  );
}
