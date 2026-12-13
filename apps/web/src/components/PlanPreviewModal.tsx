import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import type {
  ApplyPlanResponse,
  Energy,
  PlanDraft,
  PlanDistributionMode,
  PlanDraftInputStep,
  PreparationStep,
  SessionOverride,
  Task
} from "@malamin/core";

const PLAN_THINKING_MESSAGES = [
  "Membaca tugas, tenggat, dan komitmen...",
  "Memeriksa ruang kosong dan konflik...",
  "Menyusun sesi persiapan...",
  "Memvalidasi jadwal sebelum menampilkan..."
];
import { api, ApiError } from "../api/client";
import {
  AlertIcon,
  CheckCircleIcon,
  CloseIcon,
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

const DISTRIBUTION_HELP: Record<PlanDistributionMode, string> = {
  auto: "Planner memilih penyebaran sesi berdasarkan durasi dan tenggat.",
  same_day: "Setiap kegiatan atau langkah diselesaikan dalam satu hari; kegiatan berbeda boleh di hari berbeda.",
  spread_days: "Sesi diusahakan tersebar ke beberapa hari yang tersedia."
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
  initialDraft?: PlanDraft | null;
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
}

function sessionOverrideKey(taskId: string, preparationStepId: string | null): string {
  return `${taskId}::${preparationStepId ?? "task"}`;
}

function toOverrideRecord(
  overrides: readonly SessionOverride[]
): Record<string, SessionOverride> {
  return Object.fromEntries(
    overrides.map((override) => [
      sessionOverrideKey(override.task_id, override.preparation_step_id),
      override
    ])
  );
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
  if (hour < 6) {
    const morningUtc = localDateTimeToUtcIso(`${todayKey}T08:00`, timezone);
    if (morningUtc && Date.parse(morningUtc) < deadlineMs) {
      return new Date(morningUtc);
    }
  }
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
  initialDraft = null,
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
  const [revisionNote, setRevisionNote] = useState("");
  const [thinkingStep, setThinkingStep] = useState(0);
  const [distributionChoice, setDistributionChoice] = useState<PlanDistributionMode>("auto");
  const [updatingDistribution, setUpdatingDistribution] = useState(false);
  const [planRequest, setPlanRequest] = useState("");

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const latestRef = useRef({
    approving,
    rejecting,
    updatingOverrides,
    updatingDistribution,
    confirmRejectOpen,
    onClose
  });
  latestRef.current = {
    approving,
    rejecting,
    updatingOverrides,
    updatingDistribution,
    confirmRejectOpen,
    onClose
  };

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

  // Initialize when opened for a task or an already-computed replan draft
  useEffect(() => {
    if (!open) return;
    setAppliedOverrides({});
    setEditedSessionTimes({});
    setUpdatingOverrides(false);
    setError(null);
    setConfirmRejectOpen(false);

    if (initialDraft) {
      setStage("preview");
      setPlanDraft(initialDraft);
      setDistributionChoice(initialDraft.distribution);
      setAppliedOverrides(toOverrideRecord(initialDraft.session_overrides));
      setNowTick(Date.now());
      return;
    }

    if (!task) return;
    setStage("prepare");
    setPlanDraft(null);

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
      }))
    );
    setLoadingProposal(false);
  }, [open, task, timezone, initialProposalSteps, initialDraft]);

  // Tick every 5s while preview is open to detect expiry honestly
  useEffect(() => {
    if (!open || stage !== "preview") return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, [open, stage]);

  useEffect(() => {
    if (!computingDraft) {
      setThinkingStep(0);
      return;
    }
    const id = window.setInterval(() => {
      setThinkingStep((step) => (step + 1) % PLAN_THINKING_MESSAGES.length);
    }, 1600);
    return () => window.clearInterval(id);
  }, [computingDraft]);

  // Focus trap & Escape. Depends only on `open` so inline callbacks or busy
  // flags cannot tear the effect down and steal focus back to the close button.
  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      const latest = latestRef.current;
      if (
        event.key === "Escape" &&
        !latest.approving &&
        !latest.rejecting &&
        !latest.updatingOverrides &&
        !latest.updatingDistribution &&
        !latest.confirmRejectOpen
      ) {
        latest.onClose();
        return;
      }
      if (!latest.confirmRejectOpen) {
        trapFocusKeyDown(dialogRef.current, event);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open]);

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
    blockingConflicts.length === 0 &&
    distributionChoice === planDraft.distribution &&
    !updatingDistribution;

  if (!open || (!task && !initialDraft)) return null;
  const isReplan = initialDraft !== null;

  const handleStepChange = (index: number, patch: Partial<EditableStep>) => {
    setSteps((prev) => prev.map((step, i) => (i === index ? { ...step, ...patch } : step)));
  };

  const handleAddStep = () => {
    if (!task) return;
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

  const handleComputePreview = async (note = revisionNote) => {
    if (!task) return;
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

    const isRevision = note.trim().length > 0;
    const effectiveEndUtc = isRevision
      ? (() => {
          const expanded = defaultWindowInputs(
            timezone,
            task.deadline,
            Math.max(steps.length, 3)
          );
          const expandedEnd = localDateTimeToUtcIso(expanded.endLocal, timezone);
          return expandedEnd && Date.parse(expandedEnd) > Date.parse(endUtc)
            ? expandedEnd
            : endUtc;
        })()
      : endUtc;

    setComputingDraft(true);
    try {
      const draft = await api.createPlanDraft({
        task_ids: [task.id],
        preparation_steps: validSteps,
        window: {
          start_at: startUtc.replace(/\.\d{3}Z$/, "Z"),
          end_at: effectiveEndUtc.replace(/\.\d{3}Z$/, "Z"),
          timezone
        },
        planning_mode: isRevision ? "ai" : "auto",
        planning_note: note.trim() || undefined,
        distribution: distributionChoice,
        ...(isRevision ? { session_overrides: Object.values(appliedOverrides) } : {})
      });
      setPlanDraft(draft);
      setDistributionChoice(draft.distribution);
      setAppliedOverrides(toOverrideRecord(draft.session_overrides));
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
      setDistributionChoice(res.draft.distribution);
      setAppliedOverrides(toOverrideRecord(res.draft.session_overrides));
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

  const handleRedistribute = async () => {
    if (
      !planDraft ||
      updatingOverrides ||
      updatingDistribution ||
      distributionChoice === planDraft.distribution
    ) {
      return;
    }
    setError(null);
    setUpdatingDistribution(true);
    try {
      const res = await api.decidePlanDraft(planDraft.id, {
        decision: "request_changes",
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version,
        changes: { distribution: distributionChoice }
      });
      setPlanDraft(res.draft);
      setDistributionChoice(res.draft.distribution);
      setAppliedOverrides(toOverrideRecord(res.draft.session_overrides));
      setEditedSessionTimes({});
      setNowTick(Date.now());
    } catch (err) {
      setError(
        err instanceof ApiError
          ? new ApiError({
              status: err.status,
              code: err.code,
              message: getActionablePlanError(err),
              retryable: err.retryable,
              details: err.details,
              requestId: err.requestId
            })
          : "Gagal menyebar ulang jadwal. Coba lagi atau ubah batas waktunya."
      );
    } finally {
      setUpdatingDistribution(false);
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
  const sessionDays: Array<{ key: string; label: string; sessions: PlanDraft["sessions"] }> = [];
  for (const session of planDraft?.sessions ?? []) {
    const key = getLocalDateKeyInZone(session.start_at, planDraft!.window.timezone);
    let group = sessionDays.find((item) => item.key === key);
    if (!group) {
      group = {
        key,
        label: formatShortDateInZone(session.start_at, planDraft!.window.timezone),
        sessions: []
      };
      sessionDays.push(group);
    }
    group.sessions.push(session);
  }
  const planStatusLabel = isExpired
    ? "Kedaluwarsa"
    : blockingConflicts.length > 0
      ? "Perlu penyesuaian"
      : "Menunggu persetujuan";

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-0 sm:p-4"
        role="presentation"
        onClick={(e) => {
          if (e.target === e.currentTarget && !approving && !computingDraft) onClose();
        }}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="plan-preview-title"
          className="flex h-full max-h-full w-full flex-col overflow-hidden border border-border bg-surface shadow-xl sm:h-auto sm:max-h-[92vh] sm:max-w-3xl sm:rounded-2xl"
        >
          <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div className="min-w-0">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <StatusPill tone={planDraft ? (isExpired ? "danger" : "warning") : "sage"}>
                  {planDraft ? planStatusLabel : "Usulan AI"}
                </StatusPill>
                {planDraft?.planning_source === "ai" ? (
                  <StatusPill tone="sage">Direncanakan AI</StatusPill>
                ) : planDraft ? (
                  <StatusPill tone="neutral">Fallback deterministik</StatusPill>
                ) : null}
              </div>
              <h2 id="plan-preview-title" className="text-xl font-semibold text-ink">
                Usulan Rencana
              </h2>
              <p className="mt-1 truncate text-sm text-muted">
                {task?.title ?? "Rencana aktif disesuaikan"}
              </p>
              {task?.deadline ? (
                <p className="mt-1 text-xs text-muted">
                  Target {formatDateTimeInZone(task.deadline, timezone)}
                </p>
              ) : null}
              {task && task.tags.length > 0 ? (
                <p className="mt-1 flex flex-wrap gap-1.5 text-xs text-muted">
                  {task.tags.map((tag) => (
                    <span key={tag}>#{tag}</span>
                  ))}
                </p>
              ) : null}
            </div>
            <button
              ref={closeBtnRef}
              type="button"
              aria-label="Tutup panel pratinjau rencana"
              className="rounded-lg p-2 text-muted hover:bg-sand hover:text-ink"
              onClick={onClose}
              disabled={approving}
            >
              <CloseIcon size={18} />
            </button>
          </header>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {error ? (
              <ErrorBanner
                error={error instanceof ApiError ? error : String(error)}
                onDismiss={() => setError(null)}
              />
            ) : null}

            {computingDraft ? (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-3 rounded-xl border border-primary/30 bg-primary-soft/30 p-3"
              >
                <span className="flex gap-1" aria-hidden="true">
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.3s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.15s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary" />
                </span>
                <p className="text-sm text-ink">{PLAN_THINKING_MESSAGES[thinkingStep]}</p>
              </div>
            ) : null}

            {task ? (
              <>
            <section className="rounded-xl border border-border bg-sand/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                    Jendela penjadwalan
                  </p>
                  <p className="mt-1 text-sm text-ink">
                    {task.deadline
                      ? `AI menjadwalkan sebelum ${formatDateTimeInZone(task.deadline, timezone)}`
                      : "AI menjadwalkan mulai sekarang"}
                  </p>
                  {windowSummary24h ? (
                    <p className="mt-0.5 text-xs text-muted">{windowSummary24h}</p>
                  ) : null}
                </div>
                <details className="text-sm text-muted">
                  <summary className="cursor-pointer text-xs font-medium text-primary">
                    Ubah batas waktu
                  </summary>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="block">
                      <span className={LABEL_CLASSES}>Mulai</span>
                      <input
                        type="datetime-local"
                        className={INPUT_CLASSES}
                        value={windowStartLocal}
                        onChange={(e) => setWindowStartLocal(e.target.value)}
                      />
                    </label>
                    <label className="block">
                      <span className={LABEL_CLASSES}>Selesai</span>
                      <input
                        type="datetime-local"
                        className={INPUT_CLASSES}
                        value={windowEndLocal}
                        onChange={(e) => setWindowEndLocal(e.target.value)}
                      />
                    </label>
                  </div>
                </details>
              </div>
            </section>

            <details className="rounded-xl border border-border bg-surface p-3" open>
              <summary className="cursor-pointer text-sm font-medium text-ink">
                Persiapan AI {"\u2014"} {steps.length} langkah
                <span className="ml-2 text-xs font-normal text-muted">Lihat / ubah langkah</span>
              </summary>
              <div className="mt-3 space-y-2">
                {steps.map((step, index) => (
                  <div key={step.id} className="grid gap-2 sm:grid-cols-[1fr_96px_40px]">
                    <label className="sr-only" htmlFor={`step-title-${index}`}>
                      Judul langkah {index + 1}
                    </label>
                    <input
                      id={`step-title-${index}`}
                      className={INPUT_CLASSES}
                      value={step.title}
                      onChange={(e) => handleStepChange(index, { title: e.target.value })}
                      aria-label={`Judul langkah ${index + 1}`}
                    />
                    <input
                      className={INPUT_CLASSES}
                      type="number"
                      min={5}
                      max={1440}
                      value={step.estimated_minutes}
                      onChange={(e) =>
                        handleStepChange(index, { estimated_minutes: Number(e.target.value) })
                      }
                      aria-label={`Estimasi menit langkah ${index + 1}`}
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveStep(index)}
                      className="rounded-lg p-2 text-muted hover:bg-danger-soft hover:text-danger"
                      aria-label={`Hapus langkah ${index + 1}`}
                    >
                      <TrashIcon size={15} />
                    </button>
                  </div>
                ))}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={handleAddStep}>
                    <PlusIcon size={14} /> Tambah langkah
                  </Button>
                  {steps.length === 0 ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void loadTemplateProposalSteps(task)}
                      loading={loadingProposal}
                    >
                      Gunakan template standar
                    </Button>
                  ) : null}
                </div>
                {steps.length === 0 ? (
                  <p className="text-xs text-muted">
                    Tanpa langkah persiapan {"\u2014"} dijadwalkan sebagai satu blok.
                  </p>
                ) : null}
              </div>
            </details>

            {!planDraft ? (
              <section
                aria-label="Minta AI buatkan rencana"
                className="rounded-xl border border-border bg-surface p-3 space-y-2"
              >
                <label htmlFor="plan-request-note" className={LABEL_CLASSES}>
                  Minta AI buatkan rencana
                </label>
                <p className="text-xs leading-5 text-muted">
                  Tulis kebutuhanmu bila ingin AI menyusun urutan dan waktu jadwal. Kamu tetap
                  meninjau usulannya sebelum menerapkan.
                </p>
                <AutoGrowTextarea
                  id="plan-request-note"
                  className={INPUT_CLASSES}
                  value={planRequest}
                  onChange={(event) => setPlanRequest(event.target.value)}
                  placeholder="Contoh: Tolong buatkan rencananya, utamakan malam hari."
                  aria-label="Permintaan rencana untuk AI"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    void handleComputePreview(planRequest.trim() || "Tolong buatkan rencananya")
                  }
                  loading={computingDraft}
                >
                  <RefreshIcon size={14} /> Minta AI buatkan rencana
                </Button>
              </section>
            ) : null}
              </>
            ) : null}

            {planDraft ? (
              <>
                {isExpired || isContextStale ? (
                  <div className="rounded-xl border border-warning/40 bg-warning-soft/50 p-3 text-sm text-ink">
                    <p className="flex items-center gap-2 font-medium">
                      <AlertIcon size={15} /> Rencana perlu disusun ulang
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      {isExpired ? "Usulan ini sudah kedaluwarsa." : "Data tugas, rutinitas, atau komitmen berubah."}
                    </p>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="mt-2"
                      onClick={() => {
                        if (isReplan) {
                          onClose();
                          return;
                        }
                        void handleComputePreview();
                      }}
                      loading={computingDraft}
                    >
                      {isReplan ? "Tutup & susun ulang" : "Susun ulang"}
                    </Button>
                  </div>
                ) : null}

                <section aria-label="Distribusi jadwal" className="rounded-xl border border-border bg-surface p-3">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="min-w-0">
                      <label htmlFor="plan-distribution" className={LABEL_CLASSES}>
                        Distribusi jadwal
                      </label>
                      <p className="mt-1 text-xs text-muted">{DISTRIBUTION_HELP[distributionChoice]}</p>
                      <p className="mt-1 text-xs text-muted">
                        Pin waktu yang sudah diatur tetap dipertahankan.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-end gap-2">
                      <select
                        id="plan-distribution"
                        className={INPUT_CLASSES}
                        value={distributionChoice}
                        onChange={(event) =>
                          setDistributionChoice(event.target.value as PlanDistributionMode)
                        }
                        disabled={computingDraft || updatingOverrides || updatingDistribution}
                      >
                        <option value="auto">Otomatis</option>
                        <option value="same_day">Hari yang sama</option>
                        <option value="spread_days">Sebar beberapa hari</option>
                      </select>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleRedistribute()}
                        loading={updatingDistribution}
                        disabled={
                          distributionChoice === planDraft.distribution ||
                          computingDraft ||
                          updatingOverrides
                        }
                      >
                        <RefreshIcon size={14} /> Sebar ulang
                      </Button>
                    </div>
                  </div>
                </section>

                <section aria-label="Linimasa usulan rencana" className="space-y-3">
                  {sessionDays.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-border p-3 text-sm text-muted">
                      AI belum menempatkan sesi. Ubah batas waktu atau minta AI menyesuaikan.
                    </p>
                  ) : null}
                  {sessionDays.map((day) => (
                    <div key={day.key}>
                      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
                        {day.label}
                      </p>
                      <ul className="space-y-1.5">
                        {day.sessions.map((session) => (
                          <li
                            key={session.id}
                            className="flex items-start gap-3 rounded-lg border border-dashed border-primary/40 bg-primary-soft/25 px-3 py-2"
                          >
                            <span className="w-24 shrink-0 text-xs font-medium tabular-nums text-ink-teal">
                              {formatTimeInZone(session.start_at, planDraft.window.timezone)}{"\u2013"}
                              {formatTimeInZone(session.end_at, planDraft.window.timezone)}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-ink">{session.title}</p>
                              <p className="text-xs text-muted">
                                {session.duration_minutes} menit {"\u00b7"} sesi {session.chunk_index}/{session.chunk_count}
                              </p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                  {autoScheduleSummary ? (
                    <p className="text-xs text-muted">{autoScheduleSummary}</p>
                  ) : null}
                </section>

                {blockingConflicts.length > 0 ? (
                  <section
                    aria-label="Konflik dan alternatif jadwal"
                    className="rounded-xl border border-danger/35 bg-danger-soft/40 p-3"
                  >
                    <p className="flex items-center gap-2 text-sm font-medium text-ink">
                      <AlertIcon size={15} /> {blockingConflicts.length} hal perlu disesuaikan
                    </p>
                    <ul className="mt-2 space-y-1 text-xs text-ink">
                      {blockingConflicts.map((conflict, index) => (
                        <li key={`${conflict.code}-${index}`}>
                          {CONFLICT_LABELS[conflict.code] ?? conflict.code}: {conflict.message}
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                {planDraft.conflicts.filter((conflict) => conflict.severity === "warning").length > 0 ? (
                  <section className="rounded-xl border border-warning/35 bg-warning-soft/35 p-3 text-xs text-ink">
                    <p className="font-medium">Peringatan</p>
                    <ul className="mt-1 space-y-1">
                      {planDraft.conflicts
                        .filter((conflict) => conflict.severity === "warning")
                        .map((conflict, index) => (
                          <li key={`warning-${conflict.code}-${index}`}>
                            {CONFLICT_LABELS[conflict.code] ?? conflict.code}: {conflict.message}
                          </li>
                        ))}
                    </ul>
                  </section>
                ) : null}

                {!isReplan ? (
                <section className="rounded-xl border border-border bg-sand/30 p-3">
                  <p className="text-sm font-medium text-ink">Minta AI ubah</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {["Lebih pendek", "Pindahkan ke sore", "Jangan pakai Minggu", "Bagi lebih merata"].map(
                      (chip) => (
                        <button
                          key={chip}
                          type="button"
                          className="rounded-full border border-border px-2.5 py-1 text-xs text-muted hover:border-primary hover:text-primary"
                          onClick={() => {
                            setRevisionNote(chip);
                            void handleComputePreview(chip);
                          }}
                          disabled={computingDraft || updatingOverrides || updatingDistribution}
                        >
                          {chip}
                        </button>
                      )
                    )}
                  </div>
                  <div className="mt-2 flex items-end gap-2">
                    <AutoGrowTextarea
                      className={INPUT_CLASSES}
                      value={revisionNote}
                      onChange={(event) => setRevisionNote(event.target.value)}
                      placeholder="Contoh: geser sesi kedua ke akhir pekan"
                      aria-label="Instruksi perubahan rencana"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={computingDraft || updatingOverrides || updatingDistribution}
                      loading={computingDraft}
                      onClick={() => {
                        const note = revisionNote.trim();
                        if (!note) {
                          setError("Tulis instruksi perubahan terlebih dahulu.");
                          return;
                        }
                        void handleComputePreview(note);
                      }}
                    >
                      <RefreshIcon size={14} /> Minta AI ubah
                    </Button>
                  </div>
                </section>
                ) : null}

                <details className="rounded-xl border border-border bg-surface p-3">
                  <summary className="cursor-pointer text-sm font-medium text-ink">
                    Alasan & asumsi
                  </summary>
                  <div className="mt-2 space-y-2 text-xs text-muted">
                    {planDraft.reasons.length > 0 ? (
                      <ul className="list-disc space-y-1 pl-4">
                        {planDraft.reasons.map((reason, index) => (
                          <li key={`reason-${index}`}>{reason}</li>
                        ))}
                      </ul>
                    ) : (
                      <p>Tidak ada catatan alasan tambahan.</p>
                    )}
                    {planDraft.assumptions.length > 0 ? (
                      <ul className="list-disc space-y-1 pl-4">
                        {planDraft.assumptions.map((assumption, index) => (
                          <li key={`assumption-${index}`}>{assumption}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </details>

                <details className="rounded-xl border border-border bg-surface p-3">
                  <summary className="cursor-pointer text-sm font-medium text-ink">Edit manual</summary>
                  <div className="mt-2 space-y-2">
                    {planDraft.sessions.map((session) => {
                      const key = sessionOverrideKey(session.task_id, session.preparation_step_id);
                      const sessionLabel =
                        session.chunk_count > 1
                          ? `${session.title} (${session.chunk_index}/${session.chunk_count})`
                          : session.title;
                      const value =
                        editedSessionTimes[key] ??
                        utcIsoToLocalDateTimeInput(session.start_at, planDraft.window.timezone);
                      return (
                        <label key={session.id} className="grid gap-1 text-xs text-muted sm:grid-cols-[1fr_auto] sm:items-center">
                          <span className="truncate">{session.title}</span>
                          <input
                            type="datetime-local"
                            className={INPUT_CLASSES}
                            value={value}
                            onChange={(e) =>
                              setEditedSessionTimes((prev) => ({ ...prev, [key]: e.target.value }))
                            }
                            aria-label={`Ubah waktu ${sessionLabel}`}
                          />
                        </label>
                      );
                    })}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleApplySessionTimeEdits()}
                        disabled={!hasPendingTimeEdits || updatingDistribution}
                        loading={updatingOverrides}
                      >
                        Terapkan perubahan jam
                      </Button>
                      {Object.keys(appliedOverrides).length > 0 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void applyOverridesRequest({}, "all")}
                          disabled={updatingOverrides || updatingDistribution}
                        >
                          Kembalikan ke usulan AI
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </details>
              </>
            ) : null}
          </div>

          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
            <Button variant="ghost" onClick={onClose} disabled={approving || computingDraft || updatingDistribution}>
              Tutup
            </Button>
            <div className="flex flex-wrap gap-2">
              {planDraft ? (
                <Button
                  variant="danger-outline"
                  onClick={() => setConfirmRejectOpen(true)}
                  disabled={approving || rejecting || updatingOverrides || updatingDistribution}
                >
                  Tolak
                </Button>
              ) : null}
              {planDraft ? (
                <Button
                  variant="primary"
                  onClick={() => void handleApproveAndApply()}
                  loading={approving}
                  disabled={!canApprove || rejecting || updatingOverrides || updatingDistribution || hasPendingTimeEdits}
                >
                  <CheckCircleIcon size={15} />
                  <span>Terapkan Perubahan</span>
                </Button>
              ) : (
                <Button
                  variant="primary"
                  onClick={() => void handleComputePreview()}
                  loading={computingDraft}
                  disabled={steps.some((step) => !step.title.trim())}
                >
                  <LayersIcon size={15} /> Susun Jadwal
                </Button>
              )}
            </div>
          </footer>
        </div>
      </div>

      <ConfirmDialog
        open={confirmRejectOpen}
        title="Tolak usulan rencana?"
        description="Usulan ini akan ditandai ditolak dan tidak mengubah rencana aktif maupun jadwal tugasmu."
        confirmLabel="Ya, Tolak Usulan"
        destructive
        loading={rejecting}
        onConfirm={() => void handleRejectDraft()}
        onCancel={() => setConfirmRejectOpen(false)}
      />
    </>
  );
}
