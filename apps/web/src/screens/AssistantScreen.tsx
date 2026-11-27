import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type {
  AiStatusResponse,
  AssistantMessage,
  AssistantProposal,
  AssistantProposalActionType,
  AssistantProposalStatus,
  AssistantSessionSummary,
  CaptureActivity,
  CaptureProviderStatus
} from "@malamin/core";
import { api, type ApiError } from "../api/client";
import { AgentWorkingIndicator, ThreeDotsWave } from "../components/AgentWorkingIndicator";
import { AssistantProposalCard } from "../components/AssistantProposalCard";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  LayersIcon,
  PlusIcon,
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

export type { AssistantProposalActionType, AssistantProposalStatus };

export interface AssistantController {
  sessions: AssistantSessionSummary[];
  activeSessionId: string | null;
  messages: AssistantMessage[];
  proposals: AssistantProposal[];
  loadingSessions: boolean;
  loadingDetail: boolean;
  sending: boolean;
  activity: CaptureActivity | null;
  error: ApiError | string | null;
  clearError: () => void;
  draftInput: string;
  setDraftInput: (next: string) => void;
  decidingProposalId: string | null;
  deletingSessionId: string | null;
  exportingSessionId: string | null;
  loadSessions: () => Promise<void>;
  createSession: (title?: string) => Promise<AssistantSessionSummary | null>;
  selectSession: (sessionId: string) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<boolean>;
  exportSession: (sessionId: string) => Promise<void>;
  sendMessage: (overrideContent?: string) => Promise<boolean>;
  approveProposal: (proposal: AssistantProposal) => Promise<boolean>;
  rejectProposal: (proposal: AssistantProposal) => Promise<boolean>;
  reset: () => void;
}

export interface AssistantScreenProps {
  controller: AssistantController;
  onOpenAiSettings: () => void;
}

const MAX_TEXTAREA_HEIGHT_PX = 200;

const STARTER_PROMPTS = [
  "Atur jam tidur 23:00–06:30 dan jam tenang 22:00–07:00",
  "Tambah komitmen kuliah SPK besok jam 10:00–12:00",
  "Jadwalku penuh hari ini, bantu jadwalkan ulang tugas yang ada",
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

export function AssistantScreen({ controller, onOpenAiSettings }: AssistantScreenProps) {
  const {
    sessions,
    activeSessionId,
    messages,
    proposals,
    loadingSessions,
    loadingDetail,
    sending,
    activity,
    error,
    clearError,
    draftInput,
    setDraftInput,
    decidingProposalId,
    deletingSessionId,
    exportingSessionId,
    createSession,
    selectSession,
    deleteSession,
    exportSession,
    sendMessage,
    approveProposal,
    rejectProposal
  } = controller;

  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);
  const [aiStatusFailed, setAiStatusFailed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, sending, activity?.stage]);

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
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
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
    <div className="space-y-4">
      {/* Mobile (< lg) collapsible session switcher bar */}
      <div className="lg:hidden rounded-xl border border-border bg-surface p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            aria-expanded={mobileDrawerOpen}
            aria-controls="assistant-mobile-sessions"
            onClick={() => setMobileDrawerOpen((prev) => !prev)}
            className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-ink hover:bg-sand cursor-pointer"
          >
            {mobileDrawerOpen ? <ChevronLeftIcon size={16} /> : <ChevronRightIcon size={16} />}
            <span className="tabular-time">Sesi Konsultasi ({sessions.length})</span>
          </button>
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

        {mobileDrawerOpen && (
          <div id="assistant-mobile-sessions" className="border-t border-border pt-3">
            {renderSessionList()}
          </div>
        )}
      </div>

      <div className="lg:grid lg:grid-cols-[280px_minmax(0,1fr)] gap-5 items-start">
        {/* Desktop left session sidebar */}
        <aside
          aria-label="Sesi Konsultasi"
          className="hidden lg:block rounded-xl border border-border bg-surface p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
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
          {renderSessionList()}
        </aside>

        {/* Main consultation thread panel */}
        <section
          aria-label="Percakapan Asisten MalamIn"
          className="rounded-xl border border-border bg-surface flex flex-col min-w-0"
        >
          {/* Active session header bar */}
          <header className="border-b border-border px-4 py-3 sm:px-5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-ink truncate">
                  {activeSession ? activeSession.title : "Konsultasi Asisten"}
                </h2>
              </div>
              {activeSession && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                  >
                    Ekspor JSON
                  </Button>
                  <Button
                    type="button"
                    variant="danger-outline"
                    size="sm"
                    disabled={deletingSessionId === activeSession.id}
                    onClick={() => setConfirmDeleteOpen(true)}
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
                    <span className="text-muted">
                      Perubahan data tetap memerlukan persetujuanmu.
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
                    <span className="text-muted">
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
          </header>

          {/* Thread content */}
          <div className="p-4 sm:p-5 space-y-4">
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
                        Asisten membaca jadwal dan komitmenmu, lalu menyiapkan kartu persetujuan
                        berisi perbandingan sebelum dan sesudah sebelum perubahan disimpan.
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
                  <AgentWorkingIndicator
                    variant="bubble"
                    activity={activity}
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
                {messages.map((msg) => {
                  const isUser = msg.role === "user";
                  const attachedProposals = proposals.filter((p) => p.message_id === msg.id);
                  const footnote = !isUser ? assistantProviderFootnote(msg.provider_status) : null;
                  const timeLabel = formatMessageTime(msg.created_at);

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
                      <div className="max-w-[92%] rounded-xl border border-border bg-surface px-4 py-3 text-ink space-y-1.5">
                        <div className="flex items-center justify-between gap-3 text-[11px] font-semibold text-primary">
                          <span>Asisten MalamIn</span>
                          {timeLabel && <span className="tabular-time text-muted">{timeLabel}</span>}
                        </div>
                        <p className="whitespace-pre-wrap break-words text-sm leading-5 text-ink">
                          {msg.content}
                        </p>
                        {footnote && (
                          <p className="pt-1 text-[11px] leading-4 text-muted">{footnote}</p>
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
                              onReject={(p) => void rejectProposal(p)}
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
                        onReject={(p) => void rejectProposal(p)}
                      />
                    ))}
                  </div>
                )}

                {sending && (
                  <AgentWorkingIndicator
                    variant="bubble"
                    activity={activity}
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

          {/* Composer footer */}
          <div className="border-t border-border p-4 sm:p-5 space-y-3">
            <ErrorBanner error={error} onDismiss={clearError} />

            <form onSubmit={handleSubmit} className="space-y-2.5" noValidate>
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
                className="w-full min-h-[64px] max-h-[200px] resize-none overflow-y-auto rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-sm leading-5 text-ink placeholder:text-muted/80 focus:border-primary focus:bg-surface disabled:opacity-60"
              />

              <div className="flex min-h-10 flex-wrap items-center justify-between gap-2">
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
                    <p className="text-xs text-muted">
                      <span className="font-mono text-[11px]">Ctrl/Cmd+Enter</span> untuk kirim
                    </p>
                  )}
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  disabled={!canSend}
                  loading={sending}
                  className="shrink-0"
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
