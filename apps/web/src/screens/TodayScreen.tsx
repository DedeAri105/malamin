import { useState } from "react";
import type { Task, TodayResponse } from "@malamin/core";
import type { ApiError } from "../api/client";
import type { CaptureController } from "../hooks/useCaptureController";
import type { NavSection } from "../components/AppShell";
import { CaptureComposer } from "../components/CaptureComposer";
import { CaptureConfirmationCard, type CaptureConfirmation } from "../components/CaptureConfirmationCard";
import { FocusSessionPanel, type FocusStartTarget } from "../components/FocusSessionPanel";
import { PlanRevisionHistory } from "../components/PlanRevisionHistory";
import { ReminderCenter } from "../components/ReminderCenter";
import { AskUserCard } from "../components/hybrid/AskUserCard";
import { AutoAppliedReceiptCard } from "../components/hybrid/AutoAppliedReceiptCard";
import { ProposalPreviewCard } from "../components/hybrid/ProposalPreviewCard";
import {
  askUserQuestionsFromCapture,
  proposalPreviewFromCapture
} from "../components/hybrid/viewModels";
import {
  CalendarClockIcon,
  CalendarGridIcon,
  CheckCircleIcon,
  ClockIcon,
  FlagIcon,
  LayersIcon,
  SlidersIcon
} from "../components/Icons";
import {
  Button,
  ErrorBanner,
  LoadingSkeleton,
  StatusPill
} from "../components/ui";
import {
  PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  getSessionDisplayLabels
} from "../utils/labels";
import { formatDateTimeInZone, formatTimeInZone } from "../utils/time";

export interface TodayScreenProps {
  today: TodayResponse | null;
  loading: boolean;
  error: ApiError | string | null;
  tasks: Task[];
  hasAvailability?: boolean;
  onRetry: () => void;
  onNavigate: (section: NavSection) => void;
  onQuickCreateActivity: () => void;
  captureController: CaptureController;
  onOpenPlanPreview: (task: Task) => void;
  captureConfirmation?: CaptureConfirmation | null;
  onDismissCaptureConfirmation?: () => void;
  onOpenCaptureDraft?: () => void;
  onPrepareCapturePlan?: () => void;
  onOpenSettings?: () => void;
  onOpenRoutineSettings?: () => void;
  onLifecycleChanged?: () => Promise<void> | void;
  onOpenReplan?: () => void;
  preparingCapturePlan?: boolean;
  capturePlanError?: ApiError | string | null;
  onOpenAssistantSession?: (sessionId: string) => void;
}

type TimelineItem =
  | {
      kind: "session";
      id: string;
      startAt: string;
      endAt: string;
      title: string;
      subtitle: string;
      tags: string[];
      durationMinutes: number;
      isOngoing: boolean;
      taskId: string;
    }
  | {
      kind: "commitment";
      id: string;
      startAt: string;
      endAt: string;
      title: string;
    };

export function TodayScreen({
  today,
  loading,
  error,
  tasks,
  hasAvailability,
  onRetry,
  onNavigate,
  onQuickCreateActivity,
  captureController,
  onOpenPlanPreview,
  captureConfirmation = null,
  onDismissCaptureConfirmation,
  onOpenCaptureDraft,
  onPrepareCapturePlan,
  onOpenSettings,
  onOpenRoutineSettings,
  onLifecycleChanged,
  onOpenReplan,
  onOpenAssistantSession,
  preparingCapturePlan = false,
  capturePlanError = null,
}: TodayScreenProps) {
  const [focusTaskId, setFocusTaskId] = useState<string | null>(null);
  const agentSession = captureController.agentCapture?.session ?? null;
  const agentQuestions =
    agentSession?.status === "waiting_for_user" ? agentSession.questions : [];
  const agentProposal =
    agentSession?.status === "waiting_for_confirmation" ? agentSession.proposal : null;
  const unifiedProposal =
    agentProposal?.unified?.proposals[agentProposal.unified.proposals.length - 1];
  const agentPreview = agentProposal
    ? proposalPreviewFromCapture(agentProposal, unifiedProposal)
    : null;
  const captureErrorText =
    typeof captureController.error === "string"
      ? captureController.error
      : captureController.error?.message ?? null;
  const escalateToChat = onOpenAssistantSession
    ? () => {
        const pending = captureController.escalateAgentCapture?.();
        if (!pending) return;
        void pending.then((sessionId) => {
          if (sessionId) onOpenAssistantSession(sessionId);
        });
      }
    : undefined;

  if (loading && !today) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton rows={4} />
      </div>
    );
  }

  if (error && !today) {
    return <ErrorBanner error={error} onRetry={onRetry} retryLabel="Muat Ulang Hari Ini" />;
  }

  const timezone = today?.timezone ?? "Asia/Jakarta";
  const nextSession = today?.next_session ?? null;
  const activeRevision = today?.active_revision ?? null;
  const activeTasks = tasks.filter(
    (task) => task.status !== "completed" && task.status !== "archived"
  );
  const routineConfigured = hasAvailability ?? Boolean(today?.quiet_hours);
  const openSettingsAi = onOpenSettings ?? (() => onNavigate("settings"));
  const openSettingsRoutine = onOpenRoutineSettings ?? (() => onNavigate("settings"));
  const selectedFocusTask = focusTaskId
    ? activeTasks.find((task) => task.id === focusTaskId) ?? null
    : null;
  const nextSessionLabels = nextSession
    ? getSessionDisplayLabels(nextSession.title, nextSession.task_title)
    : null;
  const focusStart: FocusStartTarget | null = selectedFocusTask
    ? {
        taskId: selectedFocusTask.id,
        taskTitle: selectedFocusTask.title,
        preparationStepId: null,
        planSessionId: null,
        detail: selectedFocusTask.estimate_minutes
          ? `Fokus tanpa sesi kalender · estimasi ${selectedFocusTask.estimate_minutes} menit`
          : "Fokus tanpa sesi kalender"
      }
    : nextSession && nextSessionLabels
      ? {
          taskId: nextSession.task_id,
          taskTitle: nextSession.task_title,
          preparationStepId: nextSession.preparation_step_id,
          planSessionId: nextSession.id,
          detail: `${nextSessionLabels.primary} · ${nextSession.duration_minutes} menit`
        }
      : null;

  const timelineItems: TimelineItem[] = [
    ...(today?.sessions ?? []).map((s) => {
      const labels = getSessionDisplayLabels(s.title, s.task_title);
      return {
        kind: "session" as const,
        id: s.id,
        startAt: s.start_at,
        endAt: s.end_at,
        title: labels.primary,
        subtitle: labels.context ?? "",
        tags: s.tags ?? [],
        durationMinutes: s.duration_minutes,
        isOngoing: s.is_ongoing,
        taskId: s.task_id
      };
    }),
    ...(today?.commitments ?? []).map((c) => ({
      kind: "commitment" as const,
      id: c.id,
      startAt: c.start_at,
      endAt: c.end_at,
      title: c.title
    }))
  ].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt) || a.id.localeCompare(b.id));

  const progress = today?.progress ?? {
    completed_tasks_count: 0,
    total_active_tasks_count: 0,
    scheduled_sessions_count: 0,
    total_planned_minutes: 0,
    average_task_progress: 0
  };

  return (
    <div className="space-y-6">
      <ErrorBanner error={error} onRetry={onRetry} retryLabel="Muat Ulang" />

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        {/* Main Column: NL Capture Composer + Priority / Next Session Hero + Alur Waktu Hari Ini */}
        <div className="space-y-6 min-w-0">

          <CaptureComposer
            controller={captureController}
            onQuickCreateActivity={onQuickCreateActivity}
            onOpenSettings={openSettingsAi}
          />

          {/* Batal sesi klarifikasi (eks-modal) tetap ada inline; saat submitting kartu
              digantikan indikator progres composer agar tidak menahan kartu lama. */}
          {agentQuestions.length > 0 && !captureController.submitting && (
            <>
              <AskUserCard
                questions={askUserQuestionsFromCapture(agentQuestions)}
                submitting={captureController.submitting}
                error={captureErrorText}
                onSubmit={(answers) => void captureController.submitAgentAnswers(answers)}
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => captureController.reset({ keepText: true })}
                  className="rounded-lg border border-border px-3 py-2 text-sm text-muted hover:text-ink cursor-pointer"
                >
                  Batal
                </button>
              </div>
            </>
          )}

          {agentPreview && (
            <ProposalPreviewCard
              preview={agentPreview}
              timezone={timezone}
              applying={captureController.submitting}
              revising={captureController.revisingAgentProposal}
              error={captureErrorText}
              onApply={() => void captureController.confirmAgentCapture(true)}
              onRevise={(instruction) => void captureController.reviseAgentProposal?.(instruction)}
              onCancel={() => void captureController.confirmAgentCapture(false)}
              onEscalateToChat={escalateToChat}
            />
          )}

          {(captureController.receipts ?? []).map((receipt) => (
            <AutoAppliedReceiptCard
              key={receipt.receiptId}
              receipt={receipt}
              timezone={timezone}
              undoing={captureController.undoingReceiptId === receipt.receiptId}
              undoError={captureController.receiptError}
              onUndo={
                receipt.undoable && receipt.proposalId
                  ? (receiptId) => {
                      const pending = captureController.undoReceipt?.(receiptId);
                      if (!pending) return;
                      void pending.then((undone) => {
                        if (undone) void onLifecycleChanged?.();
                      });
                    }
                  : undefined
              }
              onEdit={escalateToChat}
            />
          ))}

          {escalateToChat &&
            agentPreview === null &&
            (agentQuestions.length > 0 || (captureController.receipts ?? []).length > 0) && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={escalateToChat}
                  className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                >
                  Lanjut diskusi di Chat →
                </button>
              </div>
            )}

          {captureConfirmation && (
            <CaptureConfirmationCard
              confirmation={captureConfirmation}
              timezone={timezone}
              onDismiss={onDismissCaptureConfirmation}
              onOpenDraft={onOpenCaptureDraft}
              onPreparePlan={onPrepareCapturePlan}
              onOpenSettings={openSettingsAi}
              preparingPlan={preparingCapturePlan}
              prepareError={capturePlanError}
            />
          )}

          {/* Hero: Sesi Berikutnya */}
          <section
            aria-label="Sesi Berikutnya"
            className="rounded-xl border border-border bg-surface p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Sesi Berikutnya</h2>
              {activeRevision ? (
                <StatusPill tone="primary" icon={<CheckCircleIcon size={12} />}>
                  Rencana Aktif · Rev #{activeRevision.revision_number}
                </StatusPill>
              ) : (
                <StatusPill tone="neutral" icon={<ClockIcon size={12} />}>
                  Belum Ada Rencana Aktif
                </StatusPill>
              )}
            </div>

            {nextSession ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {nextSession.is_ongoing && (
                      <StatusPill tone="sage">Berlangsung</StatusPill>
                    )}
                    {nextSession.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full border border-primary/35 bg-primary-soft px-2.5 py-0.5 text-xs font-semibold text-ink-teal"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                  <h3 className="text-xl font-semibold leading-snug text-ink break-words">
                    {nextSessionLabels?.primary ?? nextSession.task_title}
                  </h3>
                  {nextSessionLabels?.context && (
                    <p className="text-sm font-medium text-primary break-words">
                      Kegiatan: {nextSessionLabels.context}
                    </p>
                  )}
                  <p className="tabular-time text-sm text-muted">
                    {formatTimeInZone(nextSession.start_at, timezone)}–
                    {formatTimeInZone(nextSession.end_at, timezone)} ({timezone}) ·{" "}
                    {nextSession.duration_minutes} menit
                    {nextSession.chunk_count > 1
                      ? ` · Bagian ${nextSession.chunk_index}/${nextSession.chunk_count}`
                      : ""}
                  </p>
                </div>

                <div className="rounded-xl border border-border bg-canvas p-3.5 text-xs leading-5 text-muted">
                  <span className="font-semibold text-ink">Info penjadwalan: </span>
                  {nextSession.reason}
                </div>

                {activeRevision && (
                  <details className="text-xs text-muted">
                    <summary className="cursor-pointer select-none">
                      Detail teknis rencana
                    </summary>
                    <p className="mt-1 font-mono text-[11px]">
                      planHash: {activeRevision.plan_hash.slice(0, 19)}… · contextVersion: v
                      {activeRevision.context_version}
                    </p>
                  </details>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <Button variant="primary" size="sm" onClick={() => onNavigate("calendar")}>
                    <CalendarGridIcon size={14} />
                    <span>Lihat di Kalender</span>
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => onNavigate("tasks")}>
                    <span>Buka Daftar Tugas</span>
                  </Button>
                  {activeRevision && onOpenReplan ? (
                    <Button variant="ghost" size="sm" onClick={onOpenReplan}>
                      Rencanaku terganggu
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : activeRevision === null && activeTasks.length === 0 ? (
              <div className="rounded-xl bg-sand p-4 space-y-3">
                <h3 className="text-sm font-semibold text-ink">
                  Ceritakan kegiatanmu, biar asisten menyusunnya
                </h3>
                <p className="text-xs leading-5 text-muted">
                  Tulis kegiatan dengan bahasa sehari-hari — misalnya “Belajar SPK besok jam
                  10–12” — asisten akan membaca jadwalmu, menanyakan hal yang belum jelas bila
                  perlu, lalu mengusulkan rencana untuk kamu setujui. Tidak ada form rumit:
                  cukup tulis seperti bicara.
                </p>
                <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-5 text-ink">
                  <li>Tulis kegiatanmu di kotak atas dengan bahasa sehari-hari</li>
                  <li>Asisten menanyakan hal yang belum jelas, lalu menyiapkan usulan rencana</li>
                  <li>Setujui usulan → jadwalmu muncul di Kalender</li>
                </ol>
                {!routineConfigured && (
                  <div className="pt-1">
                    <Button variant="secondary" size="sm" onClick={openSettingsRoutine}>
                      <SlidersIcon size={14} />
                      <span>Pengaturan › Rutinitas</span>
                    </Button>
                  </div>
                )}
              </div>
            ) : activeRevision === null ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-sand p-4">
                <p className="text-xs leading-5 text-ink">
                  Belum ada jadwal aktif hari ini — ceritakan kegiatan baru di kotak atas, atau
                  pilih kegiatan yang sudah ada di Tugas.
                </p>
                <Button variant="secondary" size="sm" onClick={() => onNavigate("tasks")}>
                  Lihat Tugas
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-sand p-4">
                <p className="text-xs leading-5 text-muted">
                  Tidak ada sesi tersisa untuk hari ini. Lihat rencana penuh di Kalender.
                </p>
                <Button variant="secondary" size="sm" onClick={() => onNavigate("calendar")}>
                  Buka Kalender
                </Button>
              </div>
            )}
          </section>

          <FocusSessionPanel
            activeFocus={today?.active_focus ?? null}
            startTarget={focusStart}
            onChanged={onLifecycleChanged ?? onRetry}
            onRequestReplan={onOpenReplan ?? (() => onNavigate("calendar"))}
          />

          {/* Alur waktu hari ini */}
          <section
            aria-label="Alur waktu hari ini"
            className="rounded-xl border border-border bg-surface p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Alur waktu hari ini</h2>
              <Button variant="ghost" size="sm" onClick={() => onNavigate("calendar")}>
                Buka Kalender
              </Button>
            </div>

            {timelineItems.length === 0 ? (
              <p className="text-xs leading-5 text-muted">
                Belum ada komitmen tetap maupun sesi terencana untuk hari ini.
              </p>
            ) : (
              <ol className="space-y-2.5">
                {timelineItems.map((item) =>
                  item.kind === "session" ? (
                    <li
                      key={item.id}
                      className="rounded-xl border border-primary bg-primary-soft p-3.5 text-ink-teal"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="tabular-time text-xs font-semibold">
                          {formatTimeInZone(item.startAt, timezone)}–
                          {formatTimeInZone(item.endAt, timezone)} · {item.durationMinutes}m
                        </span>
                        <StatusPill tone={item.isOngoing ? "sage" : "primary"}>
                          {item.isOngoing ? "Berlangsung" : "Sesi Terencana"}
                        </StatusPill>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-ink break-words">
                        {item.title}
                      </p>
                      {item.subtitle.trim().toLowerCase() !== item.title.trim().toLowerCase() && (
                        <p className="text-xs text-ink-teal break-words">{item.subtitle}</p>
                      )}
                      {item.tags.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {item.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-full border border-primary/30 bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink-teal"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </li>
                  ) : (
                    <li
                      key={item.id}
                      className="rounded-xl border border-border bg-sand p-3.5 text-ink"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="tabular-time text-xs font-semibold text-muted">
                          {formatTimeInZone(item.startAt, timezone)}–
                          {formatTimeInZone(item.endAt, timezone)}
                        </span>
                        <StatusPill tone="neutral" icon={<CalendarClockIcon size={12} />}>
                          Komitmen Tetap
                        </StatusPill>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-ink break-words">
                        {item.title}
                      </p>
                    </li>
                  )
                )}
              </ol>
            )}

            {/* Quiet Hours Horizon */}
            {today?.quiet_hours && (
              <div className="tabular-time flex items-center gap-2 rounded-lg bg-sand px-3 py-2 text-xs text-muted">
                <ClockIcon size={14} className="shrink-0" />
                <span>
                  {today.quiet_hours.start} · Jam Tenang dimulai hingga {today.quiet_hours.end} (
                  {timezone})
                </span>
              </div>
            )}
          </section>
        </div>

        {/* Right Rail: Progres, Prioritas, Komitmen Terdekat */}
        <aside className="space-y-4 min-w-0">
          <ReminderCenter
            reminders={today?.reminders ?? []}
            timezone={timezone}
            onChanged={onLifecycleChanged ?? onRetry}
          />

          {/* Progres Hari Ini */}
          <section className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-2.5 sm:space-y-3">
            <h2 className="text-base font-semibold text-ink">Progres Hari Ini</h2>
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
              <div className="rounded-lg bg-sand p-2.5 sm:p-3">
                <p className="text-xs text-muted">Sesi Terencana</p>
                <p className="tabular-time mt-0.5 sm:mt-1 text-lg sm:text-xl font-bold text-ink">
                  {progress.scheduled_sessions_count}
                </p>
                <p className="tabular-time text-[11px] text-muted">
                  {progress.total_planned_minutes} menit fokus
                </p>
              </div>
              <div className="rounded-lg bg-sand p-2.5 sm:p-3">
                <p className="text-xs text-muted">Kegiatan Aktif</p>
                <p className="tabular-time mt-0.5 sm:mt-1 text-lg sm:text-xl font-bold text-ink">
                  {progress.total_active_tasks_count}
                </p>
                <p className="tabular-time text-[11px] text-muted">
                  {today?.unscheduled_tasks_count ?? 0} belum terjadwal
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted">Rata-rata progres tugas</span>
                <span className="tabular-time font-semibold text-ink">
                  {progress.average_task_progress}%
                </span>
              </div>
              <div
                className="h-2 w-full overflow-hidden rounded-full bg-sand"
                role="progressbar"
                aria-valuenow={progress.average_task_progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Rata-rata progres tugas"
              >
                <div
                  className="h-full rounded-full bg-sage"
                  style={{ width: `${progress.average_task_progress}%` }}
                />
              </div>
            </div>
          </section>

          <PlanRevisionHistory
            timezone={timezone}
            refreshKey={activeRevision?.id ?? null}
          />

          {/* Prioritas Utama */}
          <section className="rounded-xl border border-border bg-surface p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Prioritas Utama</h2>
              <Button variant="ghost" size="sm" onClick={() => onNavigate("tasks")}>
                Semua
              </Button>
            </div>

            {!today || today.priorities.length === 0 ? (
              <div className="rounded-xl bg-sand p-4 text-xs leading-5 text-muted">
                Belum ada kegiatan aktif. Ceritakan kegiatanmu di kotak atas, asisten akan membantu menyusun prioritasnya.
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {today.priorities.map((item) => {
                  const fullTask = tasks.find((t) => t.id === item.task_id) ?? null;
                  return (
                    <li key={item.task_id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-semibold text-ink break-words">{item.title}</p>
                        <StatusPill
                          tone={item.status === "scheduled" ? "primary" : "draft"}
                          className="shrink-0"
                        >
                          {TASK_STATUS_LABELS[item.status]}
                        </StatusPill>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                        {item.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full border border-primary/30 bg-primary-soft px-2 py-0.5 text-[11px] font-semibold text-ink-teal"
                          >
                            #{tag}
                          </span>
                        ))}
                        <span>Prioritas {PRIORITY_LABELS[item.priority]}</span>
                      </div>
                      {item.deadline && (
                        <p className="tabular-time inline-flex items-center gap-1 text-xs text-ink-coral">
                          <FlagIcon size={12} />
                          <span>{formatDateTimeInZone(item.deadline, timezone)}</span>
                        </p>
                      )}
                      {(fullTask && item.status === "draft") || !today?.active_focus ? (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {fullTask ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setFocusTaskId(fullTask.id)}
                            >
                              <CalendarClockIcon size={13} />
                              <span>Mulai fokus</span>
                            </Button>
                          ) : null}
                          {fullTask && item.status === "draft" ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => onOpenPlanPreview(fullTask)}
                            >
                              <LayersIcon size={13} />
                              <span>Minta asisten menyusun rencana</span>
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Komitmen Terdekat */}
          <section className="rounded-xl border border-border bg-surface p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Komitmen Terdekat</h2>
              <Button variant="ghost" size="sm" onClick={openSettingsRoutine}>
                Kelola
              </Button>
            </div>

            {!today || today.nearest_commitments.length === 0 ? (
              <div className="rounded-xl bg-sand p-4 space-y-2">
                <p className="text-sm font-semibold text-ink">Belum ada komitmen mendatang</p>
                <p className="text-xs leading-5 text-muted">
                  Tambahkan jadwal tetap seperti kuliah, rapat, atau janji agar planner tidak
                  menabraknya.
                </p>
                <Button variant="secondary" size="sm" onClick={() => onNavigate("calendar")}>
                  Tambah Komitmen
                </Button>
              </div>
            ) : (
              <ul className="space-y-2">
                {today.nearest_commitments.map((commitment) => (
                  <li key={commitment.id} className="rounded-xl bg-sand p-3 space-y-0.5">
                    <p className="text-sm font-semibold text-ink break-words">
                      {commitment.title}
                    </p>
                    <p className="tabular-time text-xs text-muted">
                      {formatDateTimeInZone(commitment.start_at, timezone)} –{" "}
                      {formatTimeInZone(commitment.end_at, timezone)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
