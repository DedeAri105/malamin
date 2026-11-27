import { useCallback, useRef, useState } from "react";
import type {
  ApproveAssistantProposalResponse,
  AssistantMessage,
  AssistantProposal,
  AssistantSessionSummary,
  CaptureActivity
} from "@malamin/core";
import { api, ApiError } from "../api/client";

export interface UseAssistantControllerOptions {
  timezone: string;
  onProposalApproved?: (
    res: ApproveAssistantProposalResponse,
    proposal: AssistantProposal
  ) => void | Promise<void>;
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
  const [error, setError] = useState<ApiError | string | null>(null);
  const [draftInput, setDraftInput] = useState("");
  const [decidingProposalId, setDecidingProposalId] = useState<string | null>(null);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [exportingSessionId, setExportingSessionId] = useState<string | null>(null);

  const generationRef = useRef(0);
  const detailRequestIdRef = useRef(0);
  const sendingRef = useRef(false);
  const decidingRef = useRef(false);
  const activeSessionIdRef = useRef<string | null>(null);
  const sessionsRef = useRef<AssistantSessionSummary[]>([]);
  const draftInputRef = useRef("");
  const latestOptionsRef = useRef(options);

  latestOptionsRef.current = options;
  sessionsRef.current = sessions;
  draftInputRef.current = draftInput;

  const commitActiveSessionId = useCallback((nextId: string | null) => {
    activeSessionIdRef.current = nextId;
    setActiveSessionId(nextId);
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const selectSession = useCallback(
    async (sessionId: string) => {
      const gen = generationRef.current;
      const detailReq = ++detailRequestIdRef.current;
      commitActiveSessionId(sessionId);
      setLoadingDetail(true);
      setError(null);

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
    [commitActiveSessionId]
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

      try {
        const created = await api.createAssistantSession(title ? { title } : {});
        if (generationRef.current !== gen) return null;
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
    [commitActiveSessionId, selectSession]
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
      sendingRef.current = true;
      setSending(true);
      setActivity(null);
      setError(null);

      try {
        let targetSessionId = activeSessionIdRef.current;
        if (!targetSessionId) {
          const created = await createSession();
          if (!created || generationRef.current !== gen) {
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
          undefined,
          (nextActivity) => {
            if (generationRef.current === gen) {
              setActivity(nextActivity);
            }
          }
        );

        if (generationRef.current !== gen) return false;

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

        if (overrideContent === undefined) {
          setDraftInput("");
        }
        return true;
      } catch (err) {
        if (generationRef.current !== gen) return false;
        if (err instanceof ApiError && err.status === 401) return false;
        setError(
          err instanceof ApiError
            ? err
            : "Gagal mengirim pesan ke Asisten. Periksa koneksi server lokal lalu coba lagi."
        );
        return false;
      } finally {
        if (generationRef.current === gen) {
          sendingRef.current = false;
          setSending(false);
          setActivity(null);
        }
      }
    },
    [createSession]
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

  const reset = useCallback(() => {
    generationRef.current += 1;
    detailRequestIdRef.current += 1;
    sendingRef.current = false;
    decidingRef.current = false;
    sessionsRef.current = [];
    setSessions([]);
    commitActiveSessionId(null);
    setMessages([]);
    setProposals([]);
    setLoadingSessions(false);
    setLoadingDetail(false);
    setSending(false);
    setActivity(null);
    setError(null);
    setDraftInput("");
    setDecidingProposalId(null);
    setDeletingSessionId(null);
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
    error,
    clearError,
    draftInput,
    setDraftInput,
    decidingProposalId,
    deletingSessionId,
    exportingSessionId,
    loadSessions,
    createSession,
    selectSession,
    deleteSession,
    exportSession,
    sendMessage,
    approveProposal,
    rejectProposal,
    reset
  };
}
