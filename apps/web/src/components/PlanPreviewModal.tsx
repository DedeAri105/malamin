import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import type {
  ApplyPlanResponse,
  Energy,
  PlanDraft,
  PlanDraftInputStep,
  PreparationStep,
  SessionOverride,
  Task
} from "@malamin/core";

const PLANNER_MIN_SESSION_MINUTES = 25;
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
import {
  formatDateTimeInZone,
  formatTimeInZone,
  getLocalDateKeyInZone,
  getLocalHourMinuteInZone,
  isValidTimezone,
  localDateTimeToUtcIso,
  shiftIsoDate,
  utcIsoToLocalDateTimeInput
} from "../utils/time";

const CONFLICT_LABELS: Record<string, string> = {
  WINDOW_TOO_SHORT: "Jendela waktu terlalu pendek",
  DEADLINE_VIOLATION: "Melewati tenggat",
  INSUFFICIENT_CAPACITY: "Waktu tidak cukup",
  NO_AVAILABLE_SLOTS: "Tidak ada slot kosong",
  COMMITMENT_CONFLICT: "Bentrok dengan komitmen",
  PINNED_CONFLICT: "Jadwal pilihanmu bentrok"
};


export interface PlanPreviewInitialStep {
  title: string;
  estimated_minutes: number;
  order: number;
  energy_requirement?: Energy;
}

export interface PlanPreviewModalProps {
  open: boolean;
  task: Task | null;
  initialProposalSteps?: PlanPreviewInitialStep[] | null;
  timezone: string;
  currentContextVersion: number;
  onClose: () => void;
  onPlanApplied: (result: ApplyPlanResponse) => Promise<void> | void;
  onAskAssistantReschedule?: (prompt: string) => void;
}

interface EditableStep {
  id: string;
  task_id: string;
  title: string;
  estimated_minutes: number;
  order: number;
  energy_requirement?: Energy;
  serverVersion?: number;
  persisted?: boolean;
}

function sessionOverrideKey(taskId: string, preparationStepId: string | null): string {
  return `${taskId}::${preparationStepId ?? "task"}`;
}

function formatAutoScheduleSummary(
  sessions: PlanDraft["sessions"],
  timezone: string
): string {
  const dayKeys = new Set<string>();
  for (const session of sessions) {
    const key = getLocalDateKeyInZone(session.start_at, timezone);
    if (key) dayKeys.add(key);
  }
  if (dayKeys.size >= 2) {
    return `Rencana: dicicil di ${dayKeys.size} hari`;
  }
  return "Rencana: sekaligus di 1 hari";
}

function computeRoundedStart(baseMs: number): Date {
  const start = new Date(baseMs);
  start.setSeconds(0, 0);
  const rem = start.getMinutes() % 5;
  if (rem !== 0) start.setMinutes(start.getMinutes() + (5 - rem));
  return start;
}

function computeSmartStartDate(timezone: string, taskDeadline?: string | null): Date {
  const nowMs = Date.now();
  const baseStart = computeRoundedStart(nowMs + 15 * 60 * 1000);
  if (!taskDeadline) return baseStart;
  const deadlineMs = Date.parse(taskDeadline);
  if (!Number.isFinite(deadlineMs) || deadlineMs <= nowMs) return baseStart;

  // Tight deadline (<= 24 hours): start right away after minimal lead time on the same day.
  if (deadlineMs - nowMs <= 24 * 60 * 60 * 1000) {
    return baseStart;
  }

  const { hour } = getLocalHourMinuteInZone(baseStart.toISOString(), timezone);
  const todayKey = getLocalDateKeyInZone(baseStart.toISOString(), timezone);
  const deadlineKey = getLocalDateKeyInZone(taskDeadline, timezone);
  if (hour >= 21 && deadlineKey !== todayKey && deadlineMs - nowMs >= 12 * 60 * 60 * 1000) {
    const tomorrowKey = shiftIsoDate(todayKey, 1);
    const tomorrowMorningUtc = localDateTimeToUtcIso(`${tomorrowKey}T09:00`, timezone);
    if (tomorrowMorningUtc) {
      const morningMs = Date.parse(tomorrowMorningUtc);
      if (Number.isFinite(morningMs) && morningMs < deadlineMs) {
        return new Date(morningMs);
      }
    }
  }
  return baseStart;
}

function defaultWindowInputs(
  timezone: string,
  taskDeadline?: string | null,
  stepCount = 1
): { startLocal: string; endLocal: string } {
  const start = computeSmartStartDate(timezone, taskDeadline);
  const startMs = start.getTime();
  const maxDefaultMultiDayEnd = startMs + 7 * 24 * 60 * 60 * 1000;
  let endMs = startMs + 4 * 60 * 60 * 1000;

  if (taskDeadline) {
    const deadlineMs = Date.parse(taskDeadline);
    if (Number.isFinite(deadlineMs) && deadlineMs > startMs) {
      const isTight = deadlineMs - Date.now() <= 24 * 60 * 60 * 1000;
      if (isTight) {
        endMs = deadlineMs;
      } else if (stepCount >= 2 || deadlineMs - startMs > 24 * 60 * 60 * 1000) {
        endMs = Math.min(deadlineMs, maxDefaultMultiDayEnd);
      } else if (deadlineMs > startMs + 25 * 60 * 1000) {
        endMs = Math.min(endMs, deadlineMs);
      } else {
        endMs = deadlineMs;
      }
    }
  }
  return {
    startLocal: utcIsoToLocalDateTimeInput(start.toISOString(), timezone),
    endLocal: utcIsoToLocalDateTimeInput(new Date(endMs).toISOString(), timezone)
  };
}

function formatShortDateInZone(isoUtc: string, timezone: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: safeTz,
      weekday: "short",
      day: "numeric",
      month: "short"
    }).format(date);
  } catch {
    return isoUtc;
  }
}

function formatWindowSummary24h(
  startLocal: string,
  endLocal: string,
  timezone: string
): string | null {
  const startUtc = localDateTimeToUtcIso(startLocal, timezone);
  const endUtc = localDateTimeToUtcIso(endLocal, timezone);
  if (!startUtc || !endUtc) return null;
  if (Date.parse(endUtc) <= Date.parse(startUtc)) return null;

  const startDate = formatShortDateInZone(startUtc, timezone);
  const endDate = formatShortDateInZone(endUtc, timezone);
  const startTime = formatTimeInZone(startUtc, timezone);
  const endTime = formatTimeInZone(endUtc, timezone);

  if (getLocalDateKeyInZone(startUtc, timezone) === getLocalDateKeyInZone(endUtc, timezone)) {
    return `${startDate} · ${startTime}–${endTime}`;
  }
  return `${startDate} ${startTime} – ${endDate} ${endTime}`;
}

function AutoGrowTextarea({
  value,
  className = "",
  ...props
}: ComponentProps<"textarea">) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 38)}px`;
  }, [value]);

  return (
    <textarea
      ref={textareaRef}
      rows={1}
      value={value}
      className={`${className} resize-none overflow-hidden leading-5`}
      {...props}
    />
  );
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
    case "PROVIDER_UNAVAILABLE":
      return "Penyusun jadwal AI tidak tersedia. Coba lagi atau pilih perencanaan deterministik.";
    default:
      return err.message;
  }
}

export function PlanPreviewModal({
  open,
  task,
  initialProposalSteps = null,
  timezone,
  currentContextVersion,
  onClose,
  onPlanApplied,
  onAskAssistantReschedule
}: PlanPreviewModalProps) {
  const [stage, setStage] = useState<"prepare" | "preview">("prepare");
  const [steps, setSteps] = useState<EditableStep[]>([]);
  const [loadingProposal, setLoadingProposal] = useState(false);

  const [windowStartLocal, setWindowStartLocal] = useState("");
  const [windowEndLocal, setWindowEndLocal] = useState("");

  const [computingDraft, setComputingDraft] = useState(false);
  const [planDraft, setPlanDraft] = useState<PlanDraft | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [appliedOverrides, setAppliedOverrides] = useState<Record<string, SessionOverride>>({});
  const [editedSessionTimes, setEditedSessionTimes] = useState<Record<string, string>>({});
  const [updatingOverrides, setUpdatingOverrides] = useState(false);

  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [confirmRejectOpen, setConfirmRejectOpen] = useState(false);

  const [error, setError] = useState<ApiError | string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const loadTemplateProposalSteps = (targetTask: Task) => {
    setLoadingProposal(true);
    return api
      .createPreparationProposal({ task_id: targetTask.id, source: "template" })
      .then((proposal) => {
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
        setError(err instanceof ApiError ? err : "Gagal menyusun usulan langkah persiapan.");
        setSteps([
          {
            id: `step_local_${Date.now()}`,
            task_id: targetTask.id,
            title: `Kerjakan ${targetTask.title}`,
            estimated_minutes: targetTask.estimate_minutes ?? 45,
            order: 1
          }
        ]);
      })
      .finally(() => {
        setLoadingProposal(false);
      });
  };

  // Initialize when opened for a task
  useEffect(() => {
    if (!open || !task) return;
    setStage("prepare");
    setPlanDraft(null);
    setAppliedOverrides({});
    setEditedSessionTimes({});
    setUpdatingOverrides(false);
    setError(null);
    setConfirmRejectOpen(false);

    const initialStepCount = initialProposalSteps?.length ?? 1;
    const defaults = defaultWindowInputs(timezone, task.deadline, initialStepCount);
    setWindowStartLocal(defaults.startLocal);
    setWindowEndLocal(defaults.endLocal);

    const seedStamp = Date.now();
    setSteps(
      (initialProposalSteps ?? []).map((step, index) => ({
        id: `step_capture_${seedStamp}_${index + 1}`,
        task_id: task.id,
        title: step.title,
        estimated_minutes: step.estimated_minutes,
        order: step.order || index + 1,
        energy_requirement: step.energy_requirement,
        persisted: false
      }))
    );
    setLoadingProposal(false);
  }, [open, task, timezone, initialProposalSteps]);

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
      if (
        event.key === "Escape" &&
        !approving &&
        !rejecting &&
        !updatingOverrides &&
        !confirmRejectOpen
      ) {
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
  }, [open, approving, rejecting, updatingOverrides, confirmRejectOpen, onClose]);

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

  const pendingSessionEdits = useMemo(() => {
    if (!planDraft) return [];
    const edits: Array<{
      key: string;
      session: PlanDraft["sessions"][number];
      localValue: string;
    }> = [];
    for (const [key, localValue] of Object.entries(editedSessionTimes)) {
      const session = planDraft.sessions.find(
        (s) => sessionOverrideKey(s.task_id, s.preparation_step_id) === key
      );
      if (!session) continue;
      const serverLocal = utcIsoToLocalDateTimeInput(
        session.start_at,
        planDraft.window.timezone
      );
      if (localValue !== serverLocal) {
        edits.push({ key, session, localValue });
      }
    }
    return edits;
  }, [planDraft, editedSessionTimes]);

  const hasPendingTimeEdits = pendingSessionEdits.length > 0;

  const autoScheduleSummary = useMemo(() => {
    if (!planDraft || planDraft.sessions.length === 0) return null;
    return formatAutoScheduleSummary(planDraft.sessions, planDraft.window.timezone);
  }, [planDraft]);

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
        order: prev.length + 1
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
        energy_requirement: s.energy_requirement ?? "medium"
      });
    }

    setComputingDraft(true);
    try {
      const draft = await api.createPlanDraft({
        task_ids: [task.id],
        preparation_steps: validSteps,
        window: {
          start_at: startUtc.replace(/\.\d{3}Z$/, "Z"),
          end_at: endUtc.replace(/\.\d{3}Z$/, "Z"),
          timezone
        },
        planning_mode: "auto"
      });
      setPlanDraft(draft);
      setAppliedOverrides({});
      setEditedSessionTimes({});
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
        setError("Gagal menyusun pratinjau jadwal. Coba lagi atau gunakan mode deterministik.");
      }
    } finally {
      setComputingDraft(false);
    }
  };

  const applyOverridesRequest = async (
    nextOverrides: Record<string, SessionOverride>,
    clearEdits: "all" | string
  ) => {
    if (!planDraft) return;
    setError(null);
    setUpdatingOverrides(true);
    try {
      const res = await api.decidePlanDraft(planDraft.id, {
        decision: "request_changes",
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version,
        changes: {
          session_overrides: Object.values(nextOverrides)
        }
      });
      setPlanDraft(res.draft);
      setAppliedOverrides(nextOverrides);
      if (clearEdits === "all") {
        setEditedSessionTimes({});
      } else {
        setEditedSessionTimes((prev) => {
          const copy = { ...prev };
          delete copy[clearEdits];
          return copy;
        });
      }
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
        setError("Gagal memperbarui jadwal sesi pada pratinjau.");
      }
    } finally {
      setUpdatingOverrides(false);
    }
  };

  const handleApplySessionTimeEdits = async () => {
    if (!planDraft || pendingSessionEdits.length === 0) return;
    const nextOverrides: Record<string, SessionOverride> = { ...appliedOverrides };
    for (const edit of pendingSessionEdits) {
      const utcIso = localDateTimeToUtcIso(edit.localValue, planDraft.window.timezone);
      if (!utcIso) {
        setError("Format tanggal atau jam jadwal tidak valid.");
        return;
      }
      nextOverrides[edit.key] = {
        task_id: edit.session.task_id,
        preparation_step_id: edit.session.preparation_step_id,
        start_at: utcIso.replace(/\.\d{3}Z$/, "Z")
      };
    }
    await applyOverridesRequest(nextOverrides, "all");
  };

  const handleRevertSessionOverride = async (key: string) => {
    if (!planDraft) return;
    const nextOverrides: Record<string, SessionOverride> = { ...appliedOverrides };
    delete nextOverrides[key];
    await applyOverridesRequest(nextOverrides, key);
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

  const windowSummary24h = formatWindowSummary24h(windowStartLocal, windowEndLocal, timezone);

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-0 sm:p-4"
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
          className="overlay-lift flex flex-col w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-3xl rounded-none sm:rounded-2xl border-0 sm:border sm:border-border bg-surface overflow-hidden"
        >
          {/* Fixed Header */}
          <div className="shrink-0 flex items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-6 sm:py-4">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="plan-preview-title" className="text-lg font-semibold text-ink">
                  {stage === "prepare" ? "Planning Plan — Langkah & Rentang" : "Pratinjau Planning Plan"}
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
                {stage === "preview" && planDraft && (
                  <StatusPill
                    tone={planDraft.planning_source === "ai" ? "sage" : "draft"}
                    icon={<LayersIcon size={12} />}
                  >
                    {planDraft.planning_source === "ai" ? "Direncanakan AI" : "Mode deterministik"}
                  </StatusPill>
                )}
              </div>
              <p className="text-sm font-medium text-ink break-words">{task.title}</p>
              {(task.deadline || task.tags.length > 0) && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {task.deadline && (
                    <StatusPill tone="coral" icon={<FlagIcon size={12} />}>
                      Target: {formatDateTimeInZone(task.deadline, timezone)}
                    </StatusPill>
                  )}
                  {task.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full bg-sand px-2.5 py-0.5 text-[11px] font-medium text-ink"
                    >
                      #{tag}
                    </span>
                  ))}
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

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-5">
            <ErrorBanner
              error={error}
              onRetry={stage === "preview" ? () => void handleComputePreview() : undefined}
              retryLabel="Hitung Ulang Pratinjau"
              onDismiss={() => setError(null)}
            />

            {stage === "prepare" ? (
              <div className="space-y-5">
                {/* Step 1: Preparation Steps */}
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-ink">Langkah Persiapan (Draft)</h3>
                      <p className="text-xs text-muted">
                        Ubah judul atau estimasi durasi sebelum AI menyusun dan kode memvalidasi jadwal. Belum
                        masuk ke rencana aktif.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {steps.length === 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={loadingProposal}
                          onClick={() => void loadTemplateProposalSteps(task)}
                        >
                          Gunakan template standar
                        </Button>
                      )}
                      <Button variant="secondary" size="sm" onClick={handleAddStep}>
                        <PlusIcon size={14} />
                        <span>Tambah Langkah</span>
                      </Button>
                    </div>
                  </div>

                  {loadingProposal ? (
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex items-center gap-2.5 rounded-xl bg-sand p-4 text-xs text-muted"
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 20 20"
                        className="h-4 w-4 shrink-0 animate-spin text-primary motion-reduce:animate-none"
                      >
                        <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2" opacity="0.25" />
                        <path d="M10 3a7 7 0 0 1 7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                      </svg>
                      Menyusun usulan langkah persiapan...
                    </div>
                  ) : steps.length === 0 ? (
                    <div
                      data-testid="plan-empty-steps"
                      className="draft-dashed rounded-xl bg-canvas p-4 flex flex-wrap items-center justify-between gap-3"
                    >
                      <p className="text-xs text-muted">
                        Tanpa langkah persiapan — dijadwalkan sebagai satu blok
                      </p>
                      <Button variant="secondary" size="sm" onClick={handleAddStep}>
                        <PlusIcon size={14} />
                        <span>Tambah langkah</span>
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {steps.map((step, index) => {
                        const isBelowMinSession =
                          step.estimated_minutes > 0 &&
                          step.estimated_minutes < PLANNER_MIN_SESSION_MINUTES;
                        return (
                          <div
                            key={step.id}
                            className="draft-dashed rounded-xl bg-canvas p-3 space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="tabular-time text-xs font-semibold text-primary">
                                Langkah {index + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRemoveStep(index)}
                                aria-label={`Hapus langkah ${index + 1}`}
                                className="rounded-lg p-1 text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                              >
                                <TrashIcon size={14} />
                              </button>
                            </div>
                            <div className="grid gap-2.5 sm:grid-cols-[1fr_140px]">
                              <div>
                                <label
                                  htmlFor={`step-title-${index}`}
                                  className="block text-[11px] font-semibold text-muted mb-1"
                                >
                                  Judul langkah
                                </label>
                                <AutoGrowTextarea
                                  id={`step-title-${index}`}
                                  value={step.title}
                                  onChange={(e) => handleStepChange(index, { title: e.target.value })}
                                  className={INPUT_CLASSES}
                                  placeholder="Judul langkah persiapan"
                                  aria-label={`Judul langkah ${index + 1}`}
                                />
                              </div>
                              <div>
                                <label
                                  htmlFor={`step-min-${index}`}
                                  className="block text-[11px] font-semibold text-muted mb-1"
                                >
                                  Durasi
                                </label>
                                <div className="flex items-center gap-1.5">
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
                                    aria-label={`Estimasi menit langkah ${index + 1}`}
                                    className={`${INPUT_CLASSES} tabular-time`}
                                  />
                                  <span className="shrink-0 text-xs font-medium text-muted">mnt</span>
                                </div>
                              </div>
                            </div>
                            {isBelowMinSession && (
                              <p className="rounded-lg bg-warning-soft/80 px-2.5 py-1.5 text-[11px] leading-4 text-ink-amber">
                                Di bawah durasi sesi minimum ({PLANNER_MIN_SESSION_MINUTES} menit). AI harus menyesuaikan kandidat atau kode akan menolaknya.
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Step 2: Explicit Window */}
                <section className="rounded-xl bg-sand p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink">
                      Jendela Waktu Perencanaan ({timezone})
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Preset jendela waktu">
                      <button
                        type="button"
                        onClick={() => {
                          const start = computeRoundedStart(Date.now() + 15 * 60 * 1000);
                          const startMs = start.getTime();
                          let endMs = startMs + 2 * 60 * 60 * 1000;
                          if (task.deadline) {
                            const deadlineMs = Date.parse(task.deadline);
                            if (Number.isFinite(deadlineMs) && deadlineMs > startMs + 25 * 60 * 1000) {
                              endMs = Math.min(endMs, deadlineMs);
                            }
                          }
                          setWindowStartLocal(utcIsoToLocalDateTimeInput(start.toISOString(), timezone));
                          setWindowEndLocal(utcIsoToLocalDateTimeInput(new Date(endMs).toISOString(), timezone));
                        }}
                        className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-[11px] font-medium text-ink hover:border-primary/60 cursor-pointer"
                      >
                        Sekarang (+2 jam)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const todayKey = getLocalDateKeyInZone(new Date().toISOString(), timezone);
                          const tomorrowKey = shiftIsoDate(todayKey, 1);
                          setWindowStartLocal(`${tomorrowKey}T09:00`);
                          setWindowEndLocal(`${tomorrowKey}T12:00`);
                        }}
                        className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-[11px] font-medium text-ink hover:border-primary/60 cursor-pointer"
                      >
                        Besok pagi (09.00–12.00)
                      </button>
                      {task.deadline && Number.isFinite(Date.parse(task.deadline)) && Date.parse(task.deadline) > Date.now() + 5 * 60 * 1000 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!task.deadline) return;
                            const deadlineMs = Date.parse(task.deadline);
                            let start = computeSmartStartDate(timezone, task.deadline);
                            if (start.getTime() >= deadlineMs) {
                              start = computeRoundedStart(Date.now() + 5 * 60 * 1000);
                            }
                            setWindowStartLocal(utcIsoToLocalDateTimeInput(start.toISOString(), timezone));
                            setWindowEndLocal(utcIsoToLocalDateTimeInput(task.deadline, timezone));
                          }}
                          className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-[11px] font-medium text-ink hover:border-primary/60 cursor-pointer"
                        >
                          Sampai tenggat
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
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
                  </div>
                  {windowSummary24h && (
                    <p
                      data-testid="plan-window-summary-24h"
                      className="tabular-time text-xs text-muted"
                    >
                      Ringkasan 24 jam:{" "}
                      <span className="font-medium text-ink">{windowSummary24h}</span>
                    </p>
                  )}
                </section>
              </div>
            ) : planDraft ? (
              <div className="space-y-5">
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
                        Susun ulang pratinjau agar kode memvalidasi konteks terbaru, komitmen, dan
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
                    {planDraft.conflicts.map((conflict, idx) => {
                      const isPinnedWarning =
                        conflict.code === "PINNED_CONFLICT" || conflict.severity === "warning";
                      return (
                        <li
                          key={idx}
                          className={`rounded-lg px-3 py-2 border ${
                            isPinnedWarning
                              ? "border-warning/45 bg-surface/90"
                              : "border-danger/35 bg-surface/90"
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusPill tone={isPinnedWarning ? "warning" : "danger"}>
                              {conflict.severity === "blocking" ? "Blocking" : "Peringatan"}
                            </StatusPill>
                            <span
                              className={`text-[11px] font-semibold ${
                                isPinnedWarning ? "text-ink-amber" : "text-danger"
                              }`}
                            >
                              {CONFLICT_LABELS[conflict.code] ?? conflict.code} ·{" "}
                              {conflict.severity === "blocking"
                                ? "harus diselesaikan"
                                : "perlu diperiksa"}
                            </span>
                          </div>
                          <p className="mt-1">{conflict.message}</p>
                        </li>
                      );
                    })}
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
                  {onAskAssistantReschedule && (
                    <div className="pt-1">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          const prompt = `Jadwalkan ulang kegiatan "${task.title}" karena waktu pada rentang yang dipilih penuh/bentrok (${planDraft.conflicts[0]?.message ?? "kapasitas penuh"}). Tolong carikan slot pengganti atau cicil langkahnya sebelum tenggat.`;
                          onClose();
                          onAskAssistantReschedule(prompt);
                        }}
                      >
                        <RefreshIcon size={14} />
                        <span>Minta Asisten Bantu Reschedule</span>
                      </Button>
                    </div>
                  )}
                </section>
              )}

              {/* Proposed Sessions (Dashed DraftGhost + Direct Time Overrides) */}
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

                {autoScheduleSummary && (
                  <div
                    data-testid="plan-auto-schedule-info"
                    className="rounded-xl bg-sand px-3.5 py-2.5 text-xs space-y-1"
                  >
                    <p className="font-semibold text-ink">{autoScheduleSummary}</p>
                    {planDraft.reasons.length > 0 && (
                      <p className="text-muted">{planDraft.reasons[0]}</p>
                    )}
                    {planDraft.sessions.length > 0 && !hasPendingTimeEdits && (
                      <p className="text-muted">
                        Ketuk tanggal atau jam di bawah bila ingin menyesuaikan jadwal secara manual.
                      </p>
                    )}
                  </div>
                )}

                {planDraft.sessions.length > 0 && hasPendingTimeEdits && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary-soft/50 px-3.5 py-2">
                    <p className="text-xs font-medium text-ink">
                      Ada perubahan jam yang belum diterapkan ke pratinjau.
                    </p>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      loading={updatingOverrides}
                      disabled={
                        updatingOverrides ||
                        approving ||
                        rejecting ||
                        isExpired ||
                        isContextStale
                      }
                      onClick={() => void handleApplySessionTimeEdits()}
                    >
                      Terapkan perubahan jam
                    </Button>
                  </div>
                )}

                {planDraft.sessions.length === 0 ? (
                  <div className="rounded-xl bg-sand p-4 text-xs text-muted">
                    Belum ada sesi yang muat pada jendela ini. Klik Ubah untuk menyesuaikan durasi
                    atau memperluas jendela waktu.
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {planDraft.sessions.map((session) => {
                      const overrideKey = sessionOverrideKey(
                        session.task_id,
                        session.preparation_step_id
                      );
                      const isAppliedOverride = Boolean(appliedOverrides[overrideKey]);
                      const serverStartLocal = utcIsoToLocalDateTimeInput(
                        session.start_at,
                        planDraft.window.timezone
                      );
                      const inputValue = editedSessionTimes[overrideKey] ?? serverStartLocal;
                      const controlsDisabled =
                        updatingOverrides ||
                        approving ||
                        rejecting ||
                        isExpired ||
                        isContextStale;

                      return (
                        <li
                          key={session.id}
                          className="draft-dashed rounded-xl bg-surface p-3.5 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-ink break-words">
                              {session.title}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {isAppliedOverride ? (
                                <StatusPill tone="primary">Diatur manual</StatusPill>
                              ) : (
                                <StatusPill tone="neutral">Pratinjau Draft</StatusPill>
                              )}
                            </div>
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

                          {session.chunk_index === 1 && (
                            <div className="flex flex-wrap items-end justify-between gap-2 border-t border-border/60 pt-2">
                              <div className="min-w-[210px] flex-1 max-w-xs">
                                <label
                                  htmlFor={`session-start-${session.id}`}
                                  className="block text-[11px] font-semibold text-muted mb-1"
                                >
                                  Tanggal &amp; jam mulai ({planDraft.window.timezone})
                                </label>
                                <input
                                  id={`session-start-${session.id}`}
                                  type="datetime-local"
                                  value={inputValue}
                                  disabled={controlsDisabled}
                                  onChange={(e) =>
                                    setEditedSessionTimes((prev) => ({
                                      ...prev,
                                      [overrideKey]: e.target.value
                                    }))
                                  }
                                  className={`${INPUT_CLASSES} tabular-time`}
                                />
                              </div>
                              {isAppliedOverride && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={controlsDisabled}
                                  onClick={() => void handleRevertSessionOverride(overrideKey)}
                                >
                                  Kembalikan otomatis
                                </Button>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Reasons & Assumptions in Sand Tray (no nested white cards) */}
              <section className="rounded-xl bg-sand p-4 space-y-3">
                <h3 className="text-sm font-semibold text-ink">Alasan & Asumsi Rencana</h3>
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
              </div>
            ) : null}
          </div>

          {/* Sticky Footer */}
          {stage === "prepare" ? (
            <div className="shrink-0 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface px-5 py-3.5 sm:px-6">
              <Button variant="secondary" onClick={onClose} disabled={computingDraft}>
                Batal
              </Button>
              <Button
                variant="primary"
                onClick={() => void handleComputePreview()}
                loading={computingDraft}
                disabled={loadingProposal}
              >
                {computingDraft ? "Menyusun jadwal..." : "Susun Jadwal"}
              </Button>
            </div>
          ) : planDraft ? (
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface px-5 py-3.5 sm:px-6">
              <Button
                variant="secondary"
                onClick={() => {
                  setError(null);
                  setStage("prepare");
                }}
                disabled={approving || rejecting || updatingOverrides}
              >
                Ubah
              </Button>

              <div className="flex flex-wrap gap-2">
                <Button
                  variant="danger-outline"
                  onClick={() => setConfirmRejectOpen(true)}
                  disabled={approving || rejecting || updatingOverrides || planDraft.status === "rejected"}
                >
                  Tolak
                </Button>
                <Button
                  variant="primary"
                  onClick={() => void handleApproveAndApply()}
                  loading={approving}
                  disabled={!canApprove || rejecting || updatingOverrides || hasPendingTimeEdits}
                >
                  <CheckCircleIcon size={15} />
                  <span>Setujui Rencana</span>
                </Button>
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
