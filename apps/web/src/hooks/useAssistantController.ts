import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ApproveAssistantProposalResponse,
  AskUserQuestion,
  AssistantMessage,
  AssistantProposal,
  AssistantSessionSummary,
  AssistantStreamEvent,
  CaptureActivity,
  SessionOverride
} from "@malamin/core";
import { api, ApiError } from "../api/client";
import {
  isAppliedReceiptCard,
  receiptFromAssistant,
  reconcileReceiptCards
} from "../components/hybrid/viewModels";
import type { ReceiptCardModel } from "../components/hybrid/types";

export interface AssistantStreamStep {
  id: string;
  tool: string;
  label: string;
  status: "start" | "end";
}

export interface AssistantStreamingState {
  startedAtMs: number;
  thinkingText: string;
  textBuffer: string;
  steps: AssistantStreamStep[];
  hasThinking: boolean;
}

export interface AssistantProcessSummary {
  durationSeconds: number;
  thinkingText: string;
  steps: AssistantStreamStep[];
  hasThinking: boolean;
}


function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (typeof err !== "object" || err === null || !("name" in err)) return false;
  return err.name === "AbortError";
}
type ClientStreamEvent =
  | { kind: "thinking"; delta: string }
  | { kind: "text"; delta: string; reset?: boolean }
  | { kind: "step"; tool: string; label: string; status: "start" | "end" };

export function normalizeStreamEvent(
  raw: AssistantStreamEvent | ClientStreamEvent
): ClientStreamEvent | null {
  if ("kind" in raw) {
    return raw;
  }
  if ("event" in raw) {
    if (raw.event === "thinking") {
      return { kind: "thinking", delta: raw.data.delta };
    }
    if (raw.event === "text") {
      return {
        kind: "text",
        delta: raw.data.delta,
        ...(raw.data.reset !== undefined ? { reset: raw.data.reset } : {})
      };
    }
    if (raw.event === "step") {
      return {
        kind: "step",
        tool: raw.data.tool,
        label: raw.data.label,
        status: raw.data.status
      };
    }
  }
  return null;
}

export function applyStreamEvent(
  prev: AssistantStreamingState,
  event: ClientStreamEvent
): AssistantStreamingState {
  if (event.kind === "thinking") {
    return {
      ...prev,
      thinkingText: prev.thinkingText + event.delta,
      hasThinking: true
    };
  }

  if (event.kind === "text") {
    return {
      ...prev,
      textBuffer: event.reset ? event.delta : prev.textBuffer + event.delta
    };
  }

  // event.kind === "step"
  if (event.status === "start") {
    const nextStep: AssistantStreamStep = {
      id: `${event.tool}-${prev.steps.length + 1}`,
      tool: event.tool,
      label: event.label,
      status: "start"
    };
    return {
      ...prev,
      steps: [...prev.steps, nextStep]
    };
  }

  const nextSteps = [...prev.steps];
  for (let i = nextSteps.length - 1; i >= 0; i -= 1) {
    if (nextSteps[i]!.tool === event.tool && nextSteps[i]!.status === "start") {
      nextSteps[i] = {
        ...nextSteps[i]!,
        label: event.label || nextSteps[i]!.label,
        status: "end"
      };
      return { ...prev, steps: nextSteps };
    }
  }

  return {
    ...prev,
    steps: [
      ...nextSteps,
      {
        id: `${event.tool}-${nextSteps.length + 1}`,
        tool: event.tool,
        label: event.label,
        status: "end"
      }
    ]
  };
}

export interface PendingAskUser {
  sessionId: string;
  toolCallId: string;
  questions: AskUserQuestion[];
}

export interface UseAssistantControllerOptions {
  timezone: string;
  onProposalApproved?: (
    res: ApproveAssistantProposalResponse,
    proposal: AssistantProposal
  ) => void | Promise<void>;
  onProposalsAutoApplied?: (proposals: AssistantProposal[]) => void | Promise<void>;
  onProposalUndone?: (proposal: AssistantProposal) => void | Promise<void>;
}

export interface AssistantController {
  sessions: AssistantSessionSummary[];
  activeSessionId: string | null;
  messages: AssistantMessage[];
  proposals: AssistantProposal[];
  loadingSessions: boolean;
  loadingDetail: boolean;
  sending: boolean;
  activity: CaptureActivity | null;
  streamingState: AssistantStreamingState | null;
  processSummaries: Record<string, AssistantProcessSummary>;
  error: ApiError | string | null;
  lastFailedContent: string | null;
  clearError: () => void;
  draftInput: string;
  setDraftInput: (next: string) => void;
  composerFocusNonce?: number;
  prefillComposer?: (text: string) => Promise<void>;
  decidingProposalId: string | null;
  revisingProposalId: string | null;
  deletingSessionId: string | null;
  exportingSessionId: string | null;
  loadSessions: () => Promise<void>;
  createSession: (title?: string) => Promise<AssistantSessionSummary | null>;
  selectSession: (sessionId: string) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<boolean>;
  exportSession: (sessionId: string) => Promise<void>;
  sendMessage: (overrideContent?: string) => Promise<boolean>;
  retryLastMessage: (assistantMessageId: string) => Promise<boolean>;
  retryFailedSend: () => Promise<boolean>;
  /** Aborts the in-flight streamed turn without surfacing an error banner. */
  cancelStreaming?: () => void;
  approveProposal: (proposal: AssistantProposal) => Promise<boolean>;
  undoProposal: (proposal: AssistantProposal) => Promise<boolean>;
  rejectProposal: (proposal: AssistantProposal) => Promise<boolean>;
  reviseProposal: (
    proposalId: string,
    proposalHash: string,
    sessionOverrides: SessionOverride[]
  ) => Promise<AssistantProposal | null>;
  reset: () => void;
  pendingAskUser?: PendingAskUser | null;
  proposalPreview?: AssistantProposal | null;
  receipts?: ReceiptCardModel[];
  answeringAskUser?: boolean;
  revisingPreview?: boolean;
  undoingReceiptId?: string | null;
  receiptError?: string | null;
  answerAskUser?: (answers: Record<string, string>) => Promise<boolean>;
  applyProposalPreview?: () => Promise<boolean>;
  reviseProposalPreview?: (instruction: string) => Promise<boolean>;
  dismissProposalPreview?: () => Promise<boolean>;
  undoReceipt?: (receiptId: string) => Promise<boolean>;
}

/**
 * Picks the single preview card to show: a streamed preview stays visible
 * until its server copy arrives, then the next pending proposal takes over.
 */
export function deriveProposalPreview(
  proposals: AssistantProposal[],
  streamedPreview: AssistantProposal | null
): AssistantProposal | null {
  if (streamedPreview) {
    const live = proposals.find((item) => item.id === streamedPreview.id);
    if (!live) return streamedPreview;
    if (live.status === "pending") return live;
  }
  return proposals.find((item) => item.status === "pending") ?? null;
}

function upsertSessionSummary(
  list: AssistantSessionSummary[],
  next: AssistantSessionSummary,
  moveToTop = false
): AssistantSessionSummary[] {
  const without = list.filter((item) => item.id !== next.id);
  if (moveToTop) {
    return [next, ...without];
  }
  const index = list.findIndex((item) => item.id === next.id);
  if (index === -1) {
    return [next, ...list];
  }
  const copy = [...list];
  copy[index] = next;
  return copy;
}

/**
 * Manages persistent Assistant consultation sessions, messages, and diff approval cards
 * at the App level so in-flight requests and active threads survive tab navigation.
 */
export function useAssistantController(
  options: UseAssistantControllerOptions
): AssistantController {
  const [sessions, setSessions] = useState<AssistantSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [proposals, setProposals] = useState<AssistantProposal[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [sending, setSending] = useState(false);
  const [activity, setActivity] = useState<CaptureActivity | null>(null);
  const [streamingState, setStreamingState] = useState<AssistantStreamingState | null>(null);
  const [processSummaries, setProcessSummaries] = useState<
    Record<string, AssistantProcessSummary>
  >({});
  const [error, setError] = useState<ApiError | string | null>(null);
  const [lastFailedContent, setLastFailedContent] = useState<string | null>(null);
  const [draftInput, setDraftInput] = useState("");
  const [composerFocusNonce, setComposerFocusNonce] = useState(0);
  const [decidingProposalId, setDecidingProposalId] = useState<string | null>(null);
  const [revisingProposalId, setRevisingProposalId] = useState<string | null>(null);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [exportingSessionId, setExportingSessionId] = useState<string | null>(null);
  const [pendingAskUser, setPendingAskUser] = useState<PendingAskUser | null>(null);
  const [streamedPreview, setStreamedPreview] = useState<AssistantProposal | null>(null);
  const [receipts, setReceipts] = useState<ReceiptCardModel[]>([]);
  const [answeringAskUser, setAnsweringAskUser] = useState(false);
  const [revisingPreview, setRevisingPreview] = useState(false);
  const [undoingReceiptId, setUndoingReceiptId] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  const generationRef = useRef(0);
  const detailRequestIdRef = useRef(0);
  const sendingRef = useRef(false);
  const decidingRef = useRef(false);
  const activeSessionIdRef = useRef<string | null>(null);
  const sessionsRef = useRef<AssistantSessionSummary[]>([]);
  const messagesRef = useRef<AssistantMessage[]>([]);
  const proposalsRef = useRef<AssistantProposal[]>([]);
  const draftInputRef = useRef("");
  const lastFailedContentRef = useRef<string | null>(null);
  const latestOptionsRef = useRef(options);
  const answeringRef = useRef(false);
  const streamedProposalsRef = useRef<AssistantProposal[]>([]);
  const streamAbortRef = useRef<AbortController | null>(null);

  latestOptionsRef.current = options;
  sessionsRef.current = sessions;
  messagesRef.current = messages;
  proposalsRef.current = proposals;
  draftInputRef.current = draftInput;
  lastFailedContentRef.current = lastFailedContent;
  // One preview at a time: the streamed preview wins until the server copy of
  // the proposal lands, then the oldest pending proposal takes over.
  const proposalPreview = deriveProposalPreview(proposals, streamedPreview);

  const commitActiveSessionId = useCallback((nextId: string | null) => {
    activeSessionIdRef.current = nextId;
    setActiveSessionId(nextId);
  }, []);

  useEffect(() => {
    setReceipts((prev) => reconcileReceiptCards(prev, proposals));
  }, [proposals]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const cancelStreaming = useCallback(() => {
    streamAbortRef.current?.abort();
  }, []);

  /** Clears the ephemeral unified cards that belong to the previously active session. */
  const clearTurnCards = useCallback(() => {
    setPendingAskUser(null);
    setStreamedPreview(null);
    setReceipts([]);
    setReceiptError(null);
    streamedProposalsRef.current = [];
  }, []);

  /**
   * Handles one SSE frame from a unified turn. Shared by send, retry, and the
   * ask_user resume so every turn path surfaces the same three hybrid cards.
   */
  const handleStreamFrame = useCallback(
    (
      rawEvent: AssistantStreamEvent,
      gen: number,
      streamAcc: { current: AssistantStreamingState }
    ) => {
      if (generationRef.current !== gen) return;
      if (rawEvent.event === "ask_user") {
        setPendingAskUser({
          sessionId: rawEvent.data.session_id,
          toolCallId: rawEvent.data.tool_call_id,
          questions: rawEvent.data.questions
        });
        return;
      }
      if (rawEvent.event === "proposal_preview") {
        streamedProposalsRef.current = [
          ...streamedProposalsRef.current.filter(
            (item) => item.id !== rawEvent.data.proposal.id
          ),
          rawEvent.data.proposal
        ];
        setStreamedPreview(rawEvent.data.proposal);
        return;
      }
      if (rawEvent.event === "receipt") {
        if (rawEvent.data.status && rawEvent.data.status !== "applied") return;
        const model = receiptFromAssistant(rawEvent.data, [
          ...proposalsRef.current,
          ...streamedProposalsRef.current
        ]);
        if (!isAppliedReceiptCard(model)) return;
        setReceipts((prev) =>
          prev.some((item) => item.receiptId === model.receiptId) ? prev : [...prev, model]
        );
        return;
      }
      const normalized = normalizeStreamEvent(rawEvent);
      if (!normalized) return;
      streamAcc.current = applyStreamEvent(streamAcc.current, normalized);
      setStreamingState(streamAcc.current);
    },
    []
  );

  const selectSession = useCallback(
    async (sessionId: string) => {
      const gen = generationRef.current;
      clearTurnCards();
      const detailReq = ++detailRequestIdRef.current;
      commitActiveSessionId(sessionId);
      setLoadingDetail(true);
      setError(null);
      setLastFailedContent(null);

      try {
        const detail = await api.getAssistantSession(sessionId);
        if (generationRef.current !== gen || detailRequestIdRef.current !== detailReq) {
          return;
        }
        commitActiveSessionId(detail.session.id);
        setMessages(detail.messages);
        setProposals(detail.proposals);
        setSessions((prev) => upsertSessionSummary(prev, detail.session, false));
      } catch (err) {
        if (generationRef.current !== gen || detailRequestIdRef.current !== detailReq) {
          return;
        }
        if (err instanceof ApiError && err.status === 401) return;
        setError(
          err instanceof ApiError ? err : "Gagal memuat detail percakapan Asisten."
        );
      } finally {
        if (generationRef.current === gen && detailRequestIdRef.current === detailReq) {
          setLoadingDetail(false);
        }
      }
    },
    [clearTurnCards, commitActiveSessionId]
  );

  const loadSessions = useCallback(async () => {
    const gen = generationRef.current;
    setLoadingSessions(true);
    setError(null);

    let items: AssistantSessionSummary[] = [];
    try {
      const res = await api.listAssistantSessions();
      if (generationRef.current !== gen) return;
      items = res.items;
      sessionsRef.current = items;
      setSessions(items);
    } catch (err) {
      if (generationRef.current !== gen) return;
      if (err instanceof ApiError && err.status === 401) return;
      setError(
        err instanceof ApiError ? err : "Gagal memuat daftar percakapan Asisten."
      );
      return;
    } finally {
      if (generationRef.current === gen) {
        setLoadingSessions(false);
      }
    }

    if (sendingRef.current) return;

    const currentActiveId = activeSessionIdRef.current;
    const stillExists =
      currentActiveId !== null && items.some((item) => item.id === currentActiveId);

    if (stillExists && currentActiveId) {
      await selectSession(currentActiveId);
    } else if (items.length > 0) {
      await selectSession(items[0]!.id);
    } else {
      detailRequestIdRef.current += 1;
      commitActiveSessionId(null);
      setMessages([]);
      setProposals([]);
    }
  }, [commitActiveSessionId, selectSession]);

  const createSession = useCallback(
    async (title?: string): Promise<AssistantSessionSummary | null> => {
      const gen = generationRef.current;
      setError(null);
      setLastFailedContent(null);

      try {
        const created = await api.createAssistantSession(title ? { title } : {});
        if (generationRef.current !== gen) return null;
        clearTurnCards();
        detailRequestIdRef.current += 1;
        setLoadingDetail(false);
        setSessions((prev) => {
          const next = upsertSessionSummary(prev, created, true);
          sessionsRef.current = next;
          return next;
        });
        commitActiveSessionId(created.id);
        setMessages([]);
        setProposals([]);
        return created;
      } catch (err) {
        if (generationRef.current !== gen) return null;
        if (err instanceof ApiError && err.status === 401) return null;
        setError(
          err instanceof ApiError ? err : "Gagal membuat percakapan baru dengan Asisten."
        );
        return null;
      }
    },
    [commitActiveSessionId]
  );

  /**
   * Starts a fresh session and fills the composer with `text` WITHOUT sending
   * it. Used by the agent-first entry points (Rencanakan/Jadwalkan/Atur ulang
   * dengan AI) so the user completes the details before pressing Kirim.
   * The focus nonce lets AssistantScreen focus the textarea once it is shown.
   */
  const prefillComposer = useCallback(
    async (text: string) => {
      await createSession();
      setDraftInput(text);
      setComposerFocusNonce((nonce) => nonce + 1);
    },
    [createSession]
  );

  const deleteSession = useCallback(
    async (sessionId: string): Promise<boolean> => {
      const gen = generationRef.current;
      setDeletingSessionId(sessionId);
      setError(null);

      try {
        await api.deleteAssistantSession(sessionId);
        if (generationRef.current !== gen) return false;

        const remaining = sessionsRef.current.filter((item) => item.id !== sessionId);
        sessionsRef.current = remaining;
        setSessions(remaining);

        if (activeSessionIdRef.current === sessionId) {
          clearTurnCards();
          detailRequestIdRef.current += 1;
          if (remaining.length > 0) {
            await selectSession(remaining[0]!.id);
          } else {
            commitActiveSessionId(null);
            setMessages([]);
            setProposals([]);
            setLoadingDetail(false);
          }
        }
        return true;
      } catch (err) {
        if (generationRef.current !== gen) return false;
        if (err instanceof ApiError && err.status === 401) return false;
        setError(err instanceof ApiError ? err : "Gagal menghapus percakapan Asisten.");
        return false;
      } finally {
        if (generationRef.current === gen) {
          setDeletingSessionId(null);
        }
      }
    },
    [clearTurnCards, commitActiveSessionId, selectSession]
  );

  const exportSession = useCallback(async (sessionId: string) => {
    const gen = generationRef.current;
    setExportingSessionId(sessionId);
    setError(null);

    try {
      const exported = await api.exportAssistantSession(sessionId);
      if (generationRef.current !== gen) return;

      if (
        typeof document !== "undefined" &&
        typeof URL !== "undefined" &&
        typeof URL.createObjectURL === "function"
      ) {
        const blob = new Blob([JSON.stringify(exported, null, 2)], {
          type: "application/json"
        });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `malamin-asisten-${sessionId}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      if (generationRef.current !== gen) return;
      if (err instanceof ApiError && err.status === 401) return;
      setError(err instanceof ApiError ? err : "Gagal mengekspor percakapan Asisten.");
    } finally {
      if (generationRef.current === gen) {
        setExportingSessionId(null);
      }
    }
  }, []);

  const sendMessage = useCallback(
    async (overrideContent?: string): Promise<boolean> => {
      const rawContent =
        overrideContent !== undefined ? overrideContent : draftInputRef.current;
      const content = rawContent.trim();
      if (!content || sendingRef.current) return false;

      const gen = generationRef.current;
      const initialStream: AssistantStreamingState = {
        startedAtMs: Date.now(),
        thinkingText: "",
        textBuffer: "",
        steps: [],
        hasThinking: false
      };
      const streamAcc = { current: initialStream };
      const abortController = new AbortController();
      streamAbortRef.current = abortController;

      sendingRef.current = true;
      setSending(true);
      setActivity(null);
      setStreamingState(initialStream);
      setError(null);
      setLastFailedContent(null);
      setPendingAskUser(null);
      streamedProposalsRef.current = [];

      try {
        let targetSessionId = activeSessionIdRef.current;
        if (!targetSessionId) {
          const created = await createSession();
          if (!created || generationRef.current !== gen) {
            if (generationRef.current === gen) {
              setLastFailedContent(content);
            }
            return false;
          }
          targetSessionId = created.id;
        }

        const res = await api.sendAssistantMessage(
          targetSessionId,
          {
            content,
            timezone: latestOptionsRef.current.timezone
          },
          abortController.signal,
          (nextActivity) => {
            if (generationRef.current === gen) {
              setActivity(nextActivity);
            }
          },
          (rawEvent) => handleStreamFrame(rawEvent, gen, streamAcc)
        );

        if (generationRef.current !== gen) return false;

        const durationSeconds = Math.max(
          1,
          Math.round((Date.now() - streamAcc.current.startedAtMs) / 1000)
        );
        setProcessSummaries((prev) => ({
          ...prev,
          [res.assistant_message.id]: {
            durationSeconds,
            thinkingText: streamAcc.current.thinkingText,
            steps: streamAcc.current.steps,
            hasThinking: streamAcc.current.hasThinking
          }
        }));

        setSessions((prev) => {
          const next = upsertSessionSummary(prev, res.session, true);
          sessionsRef.current = next;
          return next;
        });

        if (
          activeSessionIdRef.current === res.session.id ||
          activeSessionIdRef.current === targetSessionId
        ) {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            const additions = [res.user_message, res.assistant_message].filter(
              (m) => !seen.has(m.id)
            );
            return [...prev, ...additions];
          });
          if (res.proposals.length > 0) {
            setProposals((prev) => {
              const seen = new Set(prev.map((p) => p.id));
              const additions = res.proposals.filter((p) => !seen.has(p.id));
              return [...prev, ...additions];
            });
          }
        }

        const autoApplied = res.proposals.filter((proposal) => proposal.auto_applied);
        if (autoApplied.length > 0) {
          await latestOptionsRef.current.onProposalsAutoApplied?.(autoApplied);
        }

        if (overrideContent === undefined) {
          setDraftInput("");
        }
        return true;
      } catch (err) {
        if (generationRef.current !== gen) return false;
        if (isAbortError(err, abortController.signal)) return false;
        if (err instanceof ApiError && err.status === 401) return false;
        setLastFailedContent(content);
        setError(
          err instanceof ApiError
            ? err
            : "Gagal mengirim pesan ke Asisten. Periksa koneksi server lokal lalu coba lagi."
        );
        return false;
      } finally {
        if (streamAbortRef.current === abortController) streamAbortRef.current = null;
        if (generationRef.current === gen) {
          sendingRef.current = false;
          setSending(false);
          setActivity(null);
          setStreamingState(null);
        }
      }
    },
    [createSession, handleStreamFrame]
  );

  const retryFailedSend = useCallback(async (): Promise<boolean> => {
    const failed = lastFailedContentRef.current;
    if (!failed || sendingRef.current) return false;
    if (draftInputRef.current.trim() === failed) {
      return sendMessage();
    }
    return sendMessage(failed);
  }, [sendMessage]);

  const retryLastMessage = useCallback(
    async (assistantMessageId: string): Promise<boolean> => {
      if (sendingRef.current) return false;
      const targetSessionId = activeSessionIdRef.current;
      if (!targetSessionId) return false;

      const currentMessages = messagesRef.current;
      const assistantIndex = currentMessages.findIndex((m) => m.id === assistantMessageId);
      if (
        assistantIndex < 1 ||
        assistantIndex !== currentMessages.length - 1 ||
        currentMessages[assistantIndex]?.role !== "assistant"
      ) {
        return false;
      }

      const prevUserMsg = currentMessages[assistantIndex - 1];
      if (!prevUserMsg || prevUserMsg.role !== "user") {
        return false;
      }

      const hasApprovedAttachment = proposalsRef.current.some(
        (p) => p.message_id === assistantMessageId && p.status === "approved"
      );
      if (hasApprovedAttachment) {
        return false;
      }

      const gen = generationRef.current;
      const initialStream: AssistantStreamingState = {
        startedAtMs: Date.now(),
        thinkingText: "",
        textBuffer: "",
        steps: [],
        hasThinking: false
      };
      const streamAcc = { current: initialStream };
      const abortController = new AbortController();
      streamAbortRef.current = abortController;

      sendingRef.current = true;
      setSending(true);
      setActivity(null);
      setStreamingState(initialStream);
      setError(null);
      setLastFailedContent(null);
      setPendingAskUser(null);
      streamedProposalsRef.current = [];

      try {
        const res = await api.sendAssistantMessage(
          targetSessionId,
          {
            content: prevUserMsg.content,
            timezone: latestOptionsRef.current.timezone,
            retry_of_message_id: assistantMessageId
          },
          abortController.signal,
          (nextActivity) => {
            if (generationRef.current === gen) {
              setActivity(nextActivity);
            }
          },
          (rawEvent) => handleStreamFrame(rawEvent, gen, streamAcc)
        );

        if (generationRef.current !== gen) return false;

        const durationSeconds = Math.max(
          1,
          Math.round((Date.now() - streamAcc.current.startedAtMs) / 1000)
        );
        setProcessSummaries((prev) => {
          const next = { ...prev };
          delete next[assistantMessageId];
          next[res.assistant_message.id] = {
            durationSeconds,
            thinkingText: streamAcc.current.thinkingText,
            steps: streamAcc.current.steps,
            hasThinking: streamAcc.current.hasThinking
          };
          return next;
        });

        setSessions((prev) => {
          const next = upsertSessionSummary(prev, res.session, true);
          sessionsRef.current = next;
          return next;
        });

        if (
          activeSessionIdRef.current === res.session.id ||
          activeSessionIdRef.current === targetSessionId
        ) {
          setMessages((prev) => {
            const withoutOldPair = prev.filter(
              (m) => m.id !== prevUserMsg.id && m.id !== assistantMessageId
            );
            const seen = new Set(withoutOldPair.map((m) => m.id));
            const additions = [res.user_message, res.assistant_message].filter(
              (m) => !seen.has(m.id)
            );
            return [...withoutOldPair, ...additions];
          });

          setProposals((prev) => {
            const withoutOldProposals = prev.filter(
              (p) => p.message_id !== assistantMessageId && p.message_id !== prevUserMsg.id
            );
            const seen = new Set(withoutOldProposals.map((p) => p.id));
            const additions = res.proposals.filter((p) => !seen.has(p.id));
            return [...withoutOldProposals, ...additions];
          });
        }

        const autoApplied = res.proposals.filter((proposal) => proposal.auto_applied);
        if (autoApplied.length > 0) {
          await latestOptionsRef.current.onProposalsAutoApplied?.(autoApplied);
        }

        return true;
      } catch (err) {
        if (generationRef.current !== gen) return false;
        if (isAbortError(err, abortController.signal)) return false;
        if (err instanceof ApiError && err.status === 401) return false;
        setError(
          err instanceof ApiError
            ? err
            : "Gagal mencoba ulang pesan Asisten. Periksa koneksi server lokal lalu coba lagi."
        );
        return false;
      } finally {
        if (streamAbortRef.current === abortController) streamAbortRef.current = null;
        if (generationRef.current === gen) {
          sendingRef.current = false;
          setSending(false);
          setActivity(null);
          setStreamingState(null);
        }
      }
    },
    [handleStreamFrame]
  );

  const approveProposal = useCallback(
    async (proposal: AssistantProposal): Promise<boolean> => {
      if (decidingRef.current) return false;
      const gen = generationRef.current;
      decidingRef.current = true;
      setDecidingProposalId(proposal.id);
      setError(null);

      try {
        const res = await api.approveAssistantProposal(proposal.id, {
          proposal_hash: proposal.proposal_hash
        });
        if (generationRef.current !== gen) return false;

        setProposals((prev) =>
          prev.map((item) => (item.id === res.proposal.id ? res.proposal : item))
        );
        setStreamedPreview((prev) => (prev && prev.id === res.proposal.id ? null : prev));
        setSessions((prev) =>
          prev.map((session) =>
            session.id === res.proposal.session_id &&
            proposal.status === "pending" &&
            res.proposal.status !== "pending"
              ? {
                  ...session,
                  pending_proposals_count: Math.max(0, session.pending_proposals_count - 1)
                }
              : session
          )
        );
        await latestOptionsRef.current.onProposalApproved?.(res, proposal);
        return true;
      } catch (err) {
        if (generationRef.current !== gen) return false;
        if (err instanceof ApiError && err.status === 401) return false;
        setError(
          err instanceof ApiError ? err : "Gagal menyetujui usulan perubahan Asisten."
        );
        return false;
      } finally {
        if (generationRef.current === gen) {
          decidingRef.current = false;
          setDecidingProposalId(null);
        }
      }
    },
    []
  );

  const undoProposal = useCallback(
    async (proposal: AssistantProposal): Promise<boolean> => {
      if (decidingRef.current) return false;
      const gen = generationRef.current;
      decidingRef.current = true;
      setDecidingProposalId(proposal.id);
      setError(null);

      try {
        const res = await api.undoAssistantProposal(proposal.id);
        if (generationRef.current !== gen) return false;
        setProposals((prev) =>
          prev.map((item) => (item.id === res.proposal.id ? res.proposal : item))
        );
        await latestOptionsRef.current.onProposalUndone?.(res.proposal);
        return true;
      } catch (err) {
        if (generationRef.current !== gen) return false;
        if (err instanceof ApiError && err.status === 401) return false;
        setError(
          err instanceof ApiError ? err : "Gagal membatalkan perubahan Asisten. Muat ulang jadwal."
        );
        return false;
      } finally {
        if (generationRef.current === gen) {
          decidingRef.current = false;
          setDecidingProposalId(null);
        }
      }
    },
    []
  );

  const rejectProposal = useCallback(
    async (proposal: AssistantProposal): Promise<boolean> => {
      if (decidingRef.current) return false;
      const gen = generationRef.current;
      decidingRef.current = true;
      setDecidingProposalId(proposal.id);
      setError(null);

      try {
        const res = await api.rejectAssistantProposal(proposal.id);
        if (generationRef.current !== gen) return false;

        setProposals((prev) =>
          prev.map((item) => (item.id === res.proposal.id ? res.proposal : item))
        );
        setStreamedPreview((prev) => (prev && prev.id === res.proposal.id ? null : prev));
        setSessions((prev) =>
          prev.map((session) =>
            session.id === res.proposal.session_id &&
            proposal.status === "pending" &&
            res.proposal.status !== "pending"
              ? {
                  ...session,
                  pending_proposals_count: Math.max(0, session.pending_proposals_count - 1)
                }
              : session
          )
        );
        return true;
      } catch (err) {
        if (generationRef.current !== gen) return false;
        if (err instanceof ApiError && err.status === 401) return false;
        setError(
          err instanceof ApiError ? err : "Gagal menolak usulan perubahan Asisten."
        );
        return false;
      } finally {
        if (generationRef.current === gen) {
          decidingRef.current = false;
          setDecidingProposalId(null);
        }
      }
    },
    []
  );

  const reviseProposal = useCallback(
    async (
      proposalId: string,
      proposalHash: string,
      sessionOverrides: SessionOverride[]
    ): Promise<AssistantProposal | null> => {
      if (decidingRef.current) return null;
      const gen = generationRef.current;
      decidingRef.current = true;
      setRevisingProposalId(proposalId);
      setError(null);

      try {
        const res = await api.reviseAssistantProposal(proposalId, {
          proposal_hash: proposalHash,
          session_overrides: sessionOverrides
        });
        if (generationRef.current !== gen) return null;

        const oldProposal = proposalsRef.current.find((item) => item.id === proposalId);

        setProposals((prev) => {
          const updatedOld = prev.map((item) =>
            item.id === proposalId ? { ...item, status: "expired" as const } : item
          );
          const exists = updatedOld.some((item) => item.id === res.proposal.id);
          if (exists) {
            return updatedOld.map((item) =>
              item.id === res.proposal.id ? res.proposal : item
            );
          }
          return [...updatedOld, res.proposal];
        });

        setSessions((prev) =>
          prev.map((session) => {
            if (session.id !== res.proposal.session_id) return session;
            const delta =
              (oldProposal?.status === "pending" ? -1 : 0) +
              (res.proposal.status === "pending" ? 1 : 0);
            if (delta === 0) return session;
            return {
              ...session,
              pending_proposals_count: Math.max(0, session.pending_proposals_count + delta)
            };
          })
        );

        return res.proposal;
      } catch (err) {
        if (generationRef.current !== gen) return null;
        if (err instanceof ApiError && err.status === 401) return null;
        setError(
          err instanceof ApiError ? err : "Gagal menghitung ulang usulan jadwal Asisten."
        );
        return null;
      } finally {
        if (generationRef.current === gen) {
          decidingRef.current = false;
          setRevisingProposalId(null);
        }
      }
    },
    []
  );

  const answerAskUser = useCallback(
    async (answers: Record<string, string>): Promise<boolean> => {
      const pending = pendingAskUser;
      if (!pending || answeringRef.current) return false;
      const gen = generationRef.current;
      const initialStream: AssistantStreamingState = {
        startedAtMs: Date.now(),
        thinkingText: "",
        textBuffer: "",
        steps: [],
        hasThinking: false
      };
      const streamAcc = { current: initialStream };
      const abortController = new AbortController();
      streamAbortRef.current = abortController;
      answeringRef.current = true;
      setAnsweringAskUser(true);
      setActivity(null);
      setStreamingState(initialStream);
      setError(null);
      try {
        const res = await api.resumeAssistantAskUser(pending.sessionId, answers, {
          timezone: latestOptionsRef.current.timezone,
          questions: pending.questions,
          signal: abortController.signal,
          onActivity: (nextActivity) => {
            if (generationRef.current === gen) setActivity(nextActivity);
          },
          onStream: (rawEvent) => handleStreamFrame(rawEvent, gen, streamAcc)
        });
        if (generationRef.current !== gen) return false;

        const durationSeconds = Math.max(
          1,
          Math.round((Date.now() - streamAcc.current.startedAtMs) / 1000)
        );
        setProcessSummaries((prev) => ({
          ...prev,
          [res.assistant_message.id]: {
            durationSeconds,
            thinkingText: streamAcc.current.thinkingText,
            steps: streamAcc.current.steps,
            hasThinking: streamAcc.current.hasThinking
          }
        }));
        setSessions((prev) => {
          const next = upsertSessionSummary(prev, res.session, true);
          sessionsRef.current = next;
          return next;
        });
        // A resumed turn may pause on a new ask_user; only clear the one answered.
        setPendingAskUser((prev) =>
          prev && prev.toolCallId === pending.toolCallId ? null : prev
        );
        if (activeSessionIdRef.current === pending.sessionId) {
          setMessages((prev) => {
            const seen = new Set(prev.map((item) => item.id));
            const additions = [res.user_message, res.assistant_message].filter(
              (item) => !seen.has(item.id)
            );
            return [...prev, ...additions];
          });
          if (res.proposals.length > 0) {
            setProposals((prev) => {
              const seen = new Set(prev.map((item) => item.id));
              return [...prev, ...res.proposals.filter((item) => !seen.has(item.id))];
            });
          }
        }
        const autoApplied = res.proposals.filter((item) => item.auto_applied);
        if (autoApplied.length > 0) {
          await latestOptionsRef.current.onProposalsAutoApplied?.(autoApplied);
        }
        return true;
      } catch (err) {
        if (generationRef.current !== gen) return false;
        if (isAbortError(err, abortController.signal)) return false;
        if (err instanceof ApiError && err.status === 401) return false;
        setError(err instanceof ApiError ? err : "Gagal mengirim jawaban ke Asisten.");
        return false;
      } finally {
        if (streamAbortRef.current === abortController) streamAbortRef.current = null;
        answeringRef.current = false;
        setAnsweringAskUser(false);
        if (generationRef.current === gen) {
          setActivity(null);
          setStreamingState(null);
        }
      }
    },
    [pendingAskUser, handleStreamFrame]
  );

  const applyProposalPreview = useCallback(async (): Promise<boolean> => {
    const proposal = proposalPreview;
    if (!proposal) return false;
    return approveProposal(proposal);
  }, [proposalPreview, approveProposal]);

  const dismissProposalPreview = useCallback(async (): Promise<boolean> => {
    const proposal = proposalPreview;
    if (!proposal) return false;
    return rejectProposal(proposal);
  }, [proposalPreview, rejectProposal]);

  const reviseProposalPreview = useCallback(
    async (instruction: string): Promise<boolean> => {
      const proposal = proposalPreview;
      const trimmed = instruction.trim();
      if (!proposal || trimmed.length === 0 || sendingRef.current) return false;
      setRevisingPreview(true);
      try {
        // The old preview is superseded: reject it before asking the AI to redo it.
        const rejected = await rejectProposal(proposal);
        if (!rejected) return false;
        return await sendMessage(`Ubah usulan "${proposal.title}": ${trimmed}`);
      } finally {
        setRevisingPreview(false);
      }
    },
    [proposalPreview, rejectProposal, sendMessage]
  );

  const undoReceipt = useCallback(
    async (receiptId: string): Promise<boolean> => {
      const receipt = receipts.find((item) => item.receiptId === receiptId);
      if (!receipt?.proposalId) {
        setReceiptError("Perubahan ini belum bisa dibatalkan otomatis.");
        return false;
      }
      setUndoingReceiptId(receiptId);
      setReceiptError(null);
      try {
        const res = await api.undoAssistantProposal(receipt.proposalId);
        setProposals((prev) =>
          prev.map((item) => (item.id === res.proposal.id ? res.proposal : item))
        );
        setReceipts((prev) => prev.filter((item) => item.receiptId !== receiptId));
        await latestOptionsRef.current.onProposalUndone?.(res.proposal);
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return false;
        setReceiptError(
          err instanceof ApiError ? err.message : "Gagal membatalkan perubahan."
        );
        return false;
      } finally {
        setUndoingReceiptId(null);
      }
    },
    [receipts]
  );

  const reset = useCallback(() => {
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    generationRef.current += 1;
    sendingRef.current = false;
    decidingRef.current = false;
    sessionsRef.current = [];
    messagesRef.current = [];
    proposalsRef.current = [];
    lastFailedContentRef.current = null;
    setSessions([]);
    commitActiveSessionId(null);
    setMessages([]);
    setProposals([]);
    setLoadingSessions(false);
    setLoadingDetail(false);
    setSending(false);
    setActivity(null);
    setStreamingState(null);
    setProcessSummaries({});
    setError(null);
    setLastFailedContent(null);
    setDraftInput("");
    setDecidingProposalId(null);
    setRevisingProposalId(null);
    setDeletingSessionId(null);
    answeringRef.current = false;
    streamedProposalsRef.current = [];
    setPendingAskUser(null);
    setStreamedPreview(null);
    setReceipts([]);
    setAnsweringAskUser(false);
    setRevisingPreview(false);
    setUndoingReceiptId(null);
    setReceiptError(null);
    setExportingSessionId(null);
  }, [commitActiveSessionId]);

  return {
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
    composerFocusNonce,
    prefillComposer,
    decidingProposalId,
    revisingProposalId,
    deletingSessionId,
    exportingSessionId,
    loadSessions,
    createSession,
    selectSession,
    deleteSession,
    exportSession,
    sendMessage,
    retryLastMessage,
    retryFailedSend,
    cancelStreaming,
    approveProposal,
    undoProposal,
    rejectProposal,
    reviseProposal,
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
    undoReceipt,
    reset
  };
}
