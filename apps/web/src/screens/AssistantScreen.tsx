import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type {
  AiStatusResponse,
  AssistantProposal,
  AssistantProposalActionType,
  AssistantProposalStatus,
  CaptureProviderStatus
} from "@malamin/core";
import { api } from "../api/client";
import { AgentThinkingPanel } from "../components/AgentThinkingPanel";
import { ThreeDotsWave } from "../components/AgentWorkingIndicator";
import { AssistantProposalCard } from "../components/AssistantProposalCard";
import { MarkdownMessage } from "../components/MarkdownMessage";
import { AskUserCard } from "../components/hybrid/AskUserCard";
import { AutoAppliedReceiptCard } from "../components/hybrid/AutoAppliedReceiptCard";
import { ProposalPreviewCard } from "../components/hybrid/ProposalPreviewCard";
import {
  askUserQuestionsFromCore,
  proposalPreviewFromAssistant
} from "../components/hybrid/viewModels";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  LayersIcon,
  PlusIcon,
  RefreshIcon,
  SlidersIcon,
  TrashIcon
} from "../components/Icons";
import {
  Button,
  ConfirmDialog,
  ErrorBanner,
  LoadingSkeleton,
  StatusPill
} from "../components/ui";
import type { AssistantController } from "../hooks/useAssistantController";
import { detectLocalTimezone } from "../utils/time";

export type { AssistantController } from "../hooks/useAssistantController";
export type { AssistantProposalActionType, AssistantProposalStatus };

export interface AssistantScreenProps {
  controller: AssistantController;
  onOpenAiSettings: () => void;
  timezone?: string;
  onOpenProposalDetail?: (proposal: AssistantProposal) => void;
}

const MAX_TEXTAREA_HEIGHT_PX = 200;
const AUTO_SCROLL_THRESHOLD_PX = 120;

const STARTER_PROMPTS = [
  "Atur jam tidur 23:00–06:30 dan jam tenang 22:00–07:00",
  "Tambah komitmen kuliah SPK besok jam 10:00–12:00",
  "Jadwalku penuh hari ini, bantu jadwalkan ulang tugas yang ada",
  "Main game hari Minggu jam 10:00–13:00",
  "Ringkas tugas & jadwal saya minggu ini"
] as const;

function assistantProviderFootnote(status: CaptureProviderStatus): string | null {
  if (status === "not_configured") {
    return "Ditangani dalam mode lokal tanpa AI.";
  }
  if (status === "unavailable") {
    return "Provider AI tidak dapat dihubungi saat ini; respons disusun dalam mode lokal.";
  }
  if (status === "partial") {
    return "Respons AI belum lengkap sepenuhnya; periksa detail usulan sebelum menyetujui.";
  }
  return null;
}

function formatMessageTime(isoUtc: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(date);
  } catch {
    return "";
  }
}

function formatTokenCount(value: number): string {
  if (value < 1000) return String(value);
  const thousands = value / 1000;
  return `${Number.isInteger(thousands) ? thousands : thousands.toFixed(1).replace(".", ",")}k`;
}

export function AssistantScreen({
  controller,
  onOpenAiSettings,
  timezone = detectLocalTimezone(),
  onOpenProposalDetail
}: AssistantScreenProps) {
  const {
    sessions,
    activeSessionId,
    messages,
    proposals,
    loadingSessions,
    loadingDetail,
    sending,
    activity,
    streamingState,
    processSummaries,
    error,
    lastFailedContent,
    clearError,
    draftInput,
    setDraftInput,
    executionMode,
    setExecutionMode,
    decidingProposalId,
    deletingSessionId,
    exportingSessionId,
    createSession,
    selectSession,
    deleteSession,
    exportSession,
    sendMessage,
    retryLastMessage,
    retryFailedSend,
    approveProposal,
    undoProposal,
    rejectProposal,
    pendingAskUser,
    proposalPreview,
    receipts,
    answeringAskUser,
    revisingPreview,
    undoingReceiptId,
    receiptError,
    answerAskUser,
    applyProposalPreview,
    reviseProposalPreview,
    dismissProposalPreview,
    undoReceipt
  } = controller;
  const errorText = typeof error === "string" ? error : error?.message ?? null;

  // Context footprint is the last assistant turn's prompt size; older rows stay null.
  let contextUsage: { used: number; window: number; percent: number } | null = null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.role === "assistant" && message.input_tokens && message.context_window) {
      contextUsage = {
        used: message.input_tokens,
        window: message.context_window,
        percent: Math.min(100, Math.round((message.input_tokens / message.context_window) * 100))
      };
      break;
    }
  }

  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);
  const [aiStatusFailed, setAiStatusFailed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const threadScrollRef = useRef<HTMLDivElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const prevLoadingDetailRef = useRef(loadingDetail);

  useEffect(() => {
    let active = true;
    api
      .getAiStatus()
      .then((res) => {
        if (!active) return;
        setAiStatus(res);
        setAiStatusFailed(false);
      })
      .catch(() => {
        if (!active) return;
        setAiStatus(null);
        setAiStatusFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(Math.max(el.scrollHeight, 64), MAX_TEXTAREA_HEIGHT_PX);
    el.style.height = `${nextHeight}px`;
  }, [draftInput]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior) => {
    const el = threadScrollRef.current;
    if (el) {
      if (behavior === "auto") {
        el.scrollTop = el.scrollHeight;
      } else if (typeof el.scrollTo === "function") {
        el.scrollTo({ top: el.scrollHeight, behavior });
      } else {
        el.scrollTop = el.scrollHeight;
      }
    } else if (typeof threadEndRef.current?.scrollIntoView === "function") {
      threadEndRef.current.scrollIntoView({ behavior, block: "end" });
    }
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
  }, []);

  const handleThreadScroll = useCallback(() => {
    const el = threadScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= AUTO_SCROLL_THRESHOLD_PX;
    isNearBottomRef.current = nearBottom;
    setShowScrollToBottom(!nearBottom && el.scrollHeight > el.clientHeight + 24);
  }, []);

  // Snap to bottom when opening Assistant, switching session, or finishing session detail fetch.
  useEffect(() => {
    const finishedLoading = prevLoadingDetailRef.current && !loadingDetail;
    prevLoadingDetailRef.current = loadingDetail;
    if (loadingDetail && !finishedLoading) return;
    scrollToBottom("auto");
  }, [activeSessionId, loadingDetail, scrollToBottom]);

  // Smooth auto-scroll on new messages or stream deltas ONLY if the user is near the bottom.
  useEffect(() => {
    if (loadingDetail) return;
    if (isNearBottomRef.current) {
      scrollToBottom("smooth");
      return;
    }
    const el = threadScrollRef.current;
    if (el) {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      setShowScrollToBottom(
        distanceFromBottom > AUTO_SCROLL_THRESHOLD_PX && el.scrollHeight > el.clientHeight + 24
      );
    }
  }, [
    loadingDetail,
    messages.length,
    proposals.length,
    sending,
    activity?.stage,
    streamingState?.thinkingText,
    streamingState?.textBuffer,
    streamingState?.steps.length,
    scrollToBottom
  ]);

  const configuredProviderIds = new Set(
    (aiStatus?.providers ?? []).filter((p) => p.configured).map((p) => p.provider)
  );
  const activeSelection =
    aiStatus?.selection && configuredProviderIds.has(aiStatus.selection.provider)
      ? aiStatus.selection
      : null;

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const displayedMessageIds = new Set(messages.map((m) => m.id));
  const orphanProposals = proposals.filter((p) => !displayedMessageIds.has(p.message_id));

  const trimmedDraft = draftInput.trim();
  const canSend = !sending && trimmedDraft.length > 0;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSend) return;
    void sendMessage();
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.currentTarget.blur();
      return;
    }
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      if (canSend) {
        void sendMessage();
      }
    }
  };

  const handleSelectSession = (sessionId: string) => {
    setMobileDrawerOpen(false);
    void selectSession(sessionId);
  };

  const handleCreateSession = () => {
    setMobileDrawerOpen(false);
    void createSession();
  };

  const handleConfirmDelete = async () => {
    if (!activeSession) return;
    const deleted = await deleteSession(activeSession.id);
    if (deleted) {
      setConfirmDeleteOpen(false);
    }
  };

  const renderSessionList = () => {
    if (loadingSessions && sessions.length === 0) {
      return <LoadingSkeleton rows={3} embedded />;
    }
    if (sessions.length === 0) {
      return (
        <p className="rounded-lg bg-sand px-3 py-3 text-xs leading-5 text-muted">
          Belum ada sesi konsultasi. Mulai sesi baru atau kirim pesan untuk memulai percakapan.
        </p>
      );
    }
    return (
      <ul className="space-y-1.5" aria-label="Daftar sesi konsultasi">
        {sessions.map((session) => {
          const isActive = session.id === activeSessionId;
          return (
            <li key={session.id}>
              <button
                type="button"
                aria-current={isActive ? "page" : undefined}
                onClick={() => handleSelectSession(session.id)}
                className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                  isActive
                    ? "border-primary bg-primary-soft/65 text-ink"
                    : "border-transparent bg-canvas hover:bg-sand text-ink"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-semibold text-ink break-words line-clamp-2">
                    {session.title}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-muted">
                  <span className="tabular-time">{session.message_count} pesan</span>
                  {session.pending_proposals_count > 0 && (
                    <span className="inline-flex items-center rounded-full border border-warning bg-warning-soft px-2 py-0.5 font-semibold text-ink-amber tabular-time">
                      {session.pending_proposals_count} menunggu
                    </span>
                  )}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <div className="h-[calc(100dvh-11.5rem)] lg:h-[calc(100dvh-9.25rem)] min-h-[420px] flex flex-col gap-2.5 lg:gap-0">
      {/* Mobile (< lg) collapsible session switcher bar */}
      <div className="lg:hidden shrink-0 rounded-xl border border-border bg-surface px-3 py-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            aria-expanded={mobileDrawerOpen}
            aria-controls="assistant-mobile-sessions"
            onClick={() => setMobileDrawerOpen((prev) => !prev)}
            className="inline-flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs sm:text-sm font-semibold text-ink hover:bg-sand cursor-pointer"
          >
            {mobileDrawerOpen ? <ChevronLeftIcon size={15} /> : <ChevronRightIcon size={15} />}
            <span className="tabular-time truncate">Sesi Konsultasi ({sessions.length})</span>
          </button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleCreateSession}
            disabled={sending}
            className="shrink-0"
          >
            <PlusIcon size={14} />
            <span>Sesi Baru</span>
          </Button>
        </div>

        {mobileDrawerOpen && (
          <div
            id="assistant-mobile-sessions"
            className="max-h-52 overflow-y-auto border-t border-border pt-2.5"
          >
            {renderSessionList()}
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[280px_minmax(0,1fr)] lg:gap-5">
        {/* Desktop left session sidebar */}
        <aside
          aria-label="Sesi Konsultasi"
          className="hidden lg:flex lg:flex-col lg:min-h-0 lg:h-full rounded-xl border border-border bg-surface p-4 gap-3"
        >
          <div className="shrink-0 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-ink">Sesi Konsultasi</h2>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleCreateSession}
              disabled={sending}
            >
              <PlusIcon size={14} />
              <span>Sesi Baru</span>
            </Button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto pr-0.5">{renderSessionList()}</div>
        </aside>

        {/* Main consultation thread panel */}
        <section
          aria-label="Percakapan Asisten MalamIn"
          className="flex-1 min-h-0 h-full overflow-hidden rounded-xl border border-border bg-surface flex flex-col min-w-0"
        >
          {/* Active session header bar */}
          <header className="shrink-0 border-b border-border px-3.5 py-2.5 sm:px-5 sm:py-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <h2 className="text-sm sm:text-base font-semibold text-ink truncate">
                  {activeSession ? activeSession.title : "Konsultasi Asisten"}
                </h2>
              </div>
              {activeSession && (
                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={exportingSessionId === activeSession.id}
                    disabled={
                      exportingSessionId === activeSession.id ||
                      deletingSessionId === activeSession.id
                    }
                    onClick={() => void exportSession(activeSession.id)}
                    className="px-2.5 sm:px-3"
                  >
                    Ekspor JSON
                  </Button>
                  <Button
                    type="button"
                    variant="danger-outline"
                    size="sm"
                    disabled={deletingSessionId === activeSession.id}
                    onClick={() => setConfirmDeleteOpen(true)}
                    className="px-2.5 sm:px-3"
                  >
                    <TrashIcon size={14} />
                    <span>Hapus</span>
                  </Button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sand px-3 py-1.5 text-xs">
              {activeSelection ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <StatusPill tone="primary">
                      AI: {activeSelection.provider} · {activeSelection.model}
                    </StatusPill>
                    <span className="hidden sm:inline text-muted">
                      {executionMode === "smart_auto"
                        ? "Perubahan aman diterapkan otomatis dengan Undo."
                        : "Semua perubahan menunggu persetujuanmu."}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenAiSettings}
                    className="inline-flex items-center gap-1 font-semibold text-primary hover:underline cursor-pointer shrink-0"
                  >
                    <SlidersIcon size={13} />
                    <span>Pengaturan AI</span>
                  </button>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <StatusPill tone="neutral">Mode Lokal</StatusPill>
                    <span className="hidden sm:inline text-muted">
                      {aiStatusFailed
                        ? "Konsultasi tetap berjalan secara lokal tanpa AI."
                        : "Mode lokal bekerja rapi tanpa API key."}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenAiSettings}
                    className="inline-flex items-center gap-1 font-semibold text-primary hover:underline cursor-pointer shrink-0"
                  >
                    <SlidersIcon size={13} />
                    <span>Atur AI di Pengaturan</span>
                  </button>
                </>
              )}
            </div>

            {contextUsage && (
              <div
                className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg border px-3 py-1.5 text-xs ${
                  contextUsage.percent >= 75
                    ? "border-warning/40 bg-warning-soft text-ink-amber"
                    : "border-border bg-canvas text-muted"
                }`}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-semibold">Konteks</span>
                  <span
                    role="progressbar"
                    aria-label="Pemakaian konteks sesi"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={contextUsage.percent}
                    className="h-1.5 w-24 overflow-hidden rounded-full bg-border"
                  >
                    <span
                      className={`block h-full rounded-full ${
                        contextUsage.percent >= 75 ? "bg-warning" : "bg-primary"
                      }`}
                      style={{ width: `${contextUsage.percent}%` }}
                    />
                  </span>
                  <span className="tabular-time font-semibold text-ink">
                    {formatTokenCount(contextUsage.used)}/{formatTokenCount(contextUsage.window)}
                  </span>
                  <span className="tabular-time">{contextUsage.percent}%</span>
                </div>
                {contextUsage.percent >= 75 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span>Sesi ini sudah panjang. Mulai sesi baru agar konteksnya tetap akurat.</span>
                    <button
                      type="button"
                      onClick={() => void createSession()}
                      className="shrink-0 font-semibold text-primary hover:underline cursor-pointer"
                    >
                      Sesi baru
                    </button>
                  </div>
                )}
              </div>
            )}
          </header>

          {/* Scrollable thread viewport */}
          <div className="relative flex-1 min-h-0 flex flex-col">
            <div
              ref={threadScrollRef}
              onScroll={handleThreadScroll}
              className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-5 space-y-3.5 sm:space-y-4"
            >
              {loadingDetail ? (
                <LoadingSkeleton rows={3} embedded />
              ) : messages.length === 0 ? (
                <div className="space-y-4">
                  <div className="rounded-xl bg-sand p-5 space-y-4">
                    <div className="flex items-start gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface text-primary border border-border">
                        <LayersIcon size={18} />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <h3 className="text-sm font-semibold text-ink">
                          Konsultasikan jadwal, rutinitas, atau tugas sebelum mengubah apa pun
                        </h3>
                        <p className="text-xs leading-5 text-muted">
                          Asisten membaca jadwal dan komitmenmu. Perubahan aman langsung diterapkan
                          dengan Undo; perubahan berisiko menampilkan satu kartu persetujuan.
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-ink">Mulai dari contoh pertanyaan:</p>
                      <div className="flex flex-wrap gap-2">
                        {STARTER_PROMPTS.map((prompt) => (
                          <button
                            key={prompt}
                            type="button"
                            disabled={sending}
                            onClick={() => void sendMessage(prompt)}
                            className="rounded-lg border border-border bg-surface px-3 py-2 text-left text-xs font-medium text-ink transition-colors hover:border-primary hover:bg-primary-soft/40 cursor-pointer disabled:opacity-50"
                          >
                            {prompt}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {sending && (
                    <AgentThinkingPanel
                      mode="live"
                      activity={activity}
                      streamingState={streamingState}
                      title="Asisten MalamIn sedang meninjau"
                      fallbackPhrases={[
                        "Membaca konteks jadwal dan komitmenmu...",
                        "Menganalisis ruang waktu yang tersedia...",
                        "Menyiapkan saran atau kartu persetujuan..."
                      ]}
                    />
                  )}
                  <div ref={threadEndRef} />
                </div>
              ) : (
                <div className="space-y-4" aria-label="Riwayat pesan konsultasi">
                  {messages.map((msg, index) => {
                    const isUser = msg.role === "user";
                    const attachedProposals = proposals.filter((p) => p.message_id === msg.id);
                    const footnote = !isUser ? assistantProviderFootnote(msg.provider_status) : null;
                    const timeLabel = formatMessageTime(msg.created_at);
                    const processSummary = !isUser ? processSummaries[msg.id] : undefined;
                    const canRetryMessage =
                      !isUser &&
                      !sending &&
                      index === messages.length - 1 &&
                      index > 0 &&
                      messages[index - 1]?.role === "user" &&
                      !attachedProposals.some((p) => p.status === "approved");

                    if (isUser) {
                      return (
                        <div key={msg.id} className="flex justify-end">
                          <div className="max-w-[85%] rounded-xl border border-primary/20 bg-primary-soft/60 px-4 py-3 text-ink space-y-1">
                            <div className="flex items-center justify-between gap-3 text-[11px] font-semibold text-ink-teal">
                              <span>Kamu</span>
                              {timeLabel && <span className="tabular-time text-muted">{timeLabel}</span>}
                            </div>
                            <p className="whitespace-pre-wrap break-words text-sm leading-5 text-ink">
                              {msg.content}
                            </p>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={msg.id} className="space-y-3">
                        <div className="max-w-[92%] rounded-xl border border-border bg-surface px-4 py-3 text-ink space-y-2">
                          <div className="flex items-center justify-between gap-3 text-[11px] font-semibold text-primary">
                            <span>Asisten MalamIn</span>
                            {timeLabel && <span className="tabular-time text-muted">{timeLabel}</span>}
                          </div>

                          {processSummary && (
                            <AgentThinkingPanel mode="summary" summary={processSummary} />
                          )}

                          <MarkdownMessage content={msg.content} />

                          {(footnote || canRetryMessage) && (
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              {footnote ? (
                                <p className="text-[11px] leading-4 text-muted">{footnote}</p>
                              ) : (
                                <span />
                              )}
                              {canRetryMessage && (
                                <button
                                  type="button"
                                  onClick={() => void retryLastMessage(msg.id)}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-canvas px-2.5 py-1 text-xs font-semibold text-ink hover:bg-sand cursor-pointer"
                                >
                                  <RefreshIcon size={13} />
                                  <span>Coba lagi</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {attachedProposals.length > 0 && (
                          <div className="space-y-3 pl-0 sm:pl-2">
                            {attachedProposals.map((proposal) => (
                              <AssistantProposalCard
                                key={proposal.id}
                                proposal={proposal}
                                deciding={decidingProposalId === proposal.id}
                                onApprove={(p) => void approveProposal(p)}
                                onUndo={(p) => void undoProposal(p)}
                                onReject={(p) => void rejectProposal(p)}
                                onOpenDetail={onOpenProposalDetail}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {orphanProposals.length > 0 && (
                    <div className="space-y-3">
                      {orphanProposals.map((proposal) => (
                        <AssistantProposalCard
                          key={proposal.id}
                          proposal={proposal}
                          deciding={decidingProposalId === proposal.id}
                          onApprove={(p) => void approveProposal(p)}
                          onUndo={(p) => void undoProposal(p)}
                          onReject={(p) => void rejectProposal(p)}
                          onOpenDetail={onOpenProposalDetail}
                        />
                      ))}
                    </div>
                  )}

                  {proposalPreview && (
                    <ProposalPreviewCard
                      preview={proposalPreviewFromAssistant(proposalPreview)}
                      timezone={timezone}
                      revising={revisingPreview}
                      error={errorText}
                      onApply={() => void applyProposalPreview?.()}
                      onRevise={(instruction) => void reviseProposalPreview?.(instruction)}
                      onCancel={() => void dismissProposalPreview?.()}
                    />
                  )}

                  {pendingAskUser && (
                    <AskUserCard
                      questions={askUserQuestionsFromCore(pendingAskUser.questions)}
                      submitting={answeringAskUser}
                      error={errorText}
                      onSubmit={(answers) => void answerAskUser?.(answers)}
                    />
                  )}

                  {(receipts ?? []).map((receipt) => (
                    <AutoAppliedReceiptCard
                      key={receipt.receiptId}
                      receipt={receipt}
                      timezone={timezone}
                      undoing={undoingReceiptId === receipt.receiptId}
                      undoError={receiptError}
                      onUndo={(receiptId) => void undoReceipt?.(receiptId)}
                      onEdit={() => setDraftInput(`Ubah jadwal "${receipt.title}": `)}
                    />
                  ))}

                  {sending && (
                    <AgentThinkingPanel
                      mode="live"
                      activity={activity}
                      streamingState={streamingState}
                      title="Asisten MalamIn sedang meninjau"
                      fallbackPhrases={[
                        "Membaca konteks jadwal dan komitmenmu...",
                        "Menganalisis ruang waktu yang tersedia...",
                        "Menyiapkan saran atau kartu persetujuan..."
                      ]}
                    />
                  )}
                  <div ref={threadEndRef} />
                </div>
              )}
            </div>

            {showScrollToBottom && (
              <div className="pointer-events-none absolute bottom-3 right-4 z-10">
                <button
                  type="button"
                  onClick={() => scrollToBottom("smooth")}
                  className="pointer-events-auto overlay-lift inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-surface px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary-soft cursor-pointer"
                >
                  ↓ Pesan terbaru
                </button>
              </div>
            )}
          </div>

          {/* Sticky bottom composer footer */}
          <div className="shrink-0 border-t border-border bg-surface p-3 sm:p-4 space-y-2">
            <ErrorBanner
              error={error}
              onDismiss={clearError}
              onRetry={lastFailedContent ? () => void retryFailedSend() : undefined}
              retryLabel="Coba lagi"
            />

            <form onSubmit={handleSubmit} className="space-y-2" noValidate>
              <label className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <span className="font-semibold text-ink">Mode eksekusi</span>
                <select
                  value={executionMode}
                  onChange={(event) =>
                    setExecutionMode(event.target.value as "smart_auto" | "confirm_all")
                  }
                  disabled={sending}
                  className="rounded-lg border border-border bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink focus:border-primary disabled:opacity-60"
                >
                  <option value="smart_auto">Smart Auto + Undo</option>
                  <option value="confirm_all">Konfirmasi Semua</option>
                </select>
                <span>
                  {executionMode === "smart_auto"
                    ? "Slot bebas dan draft aman langsung diterapkan."
                    : "Setiap perubahan menunggu tombol Setujui."}
                </span>
              </label>
              <textarea
                ref={textareaRef}
                rows={2}
                value={draftInput}
                onChange={(e) => setDraftInput(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
                disabled={sending}
                maxLength={4000}
                aria-label="Tulis pesan untuk Asisten MalamIn"
                placeholder="Tanyakan jadwal, minta penyesuaian jam tidur, atau usulkan perubahan komitmen..."
                className="w-full min-h-[52px] sm:min-h-[64px] max-h-[200px] resize-none overflow-y-auto rounded-lg border border-border bg-canvas px-3.5 py-2 text-sm leading-5 text-ink placeholder:text-muted/80 focus:border-primary focus:bg-surface disabled:opacity-60"
              />

              <div className="flex min-h-9 sm:min-h-10 flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  {sending ? (
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex items-center gap-2 text-xs text-ink min-w-0"
                    >
                      <ThreeDotsWave className="shrink-0" />
                      <span className="font-medium truncate">
                        {activity?.label
                          ? `Asisten sedang meninjau... · ${activity.label}`
                          : "Asisten sedang meninjau..."}
                      </span>
                    </div>
                  ) : (
                    <p className="hidden sm:block text-xs text-muted">
                      Enter untuk kirim · Shift+Enter baris baru
                    </p>
                  )}
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={!canSend}
                  loading={sending}
                  className="shrink-0 sm:min-h-10 sm:px-4 sm:py-2 sm:text-sm"
                >
                  Kirim
                </Button>
              </div>
            </form>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Hapus sesi konsultasi ini?"
        description="Seluruh riwayat pesan dan usulan perubahan yang belum disetujui di sesi ini akan dihapus permanen."
        impactNote="Perubahan jadwal atau tugas yang sebelumnya sudah kamu setujui tetap tersimpan."
        confirmLabel="Ya, Hapus Sesi"
        destructive={true}
        loading={activeSession ? deletingSessionId === activeSession.id : false}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </div>
  );
}
