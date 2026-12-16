import { useCallback, useRef, useState } from "react";
import type { AssistantStreamEvent, CaptureActivity, CaptureResponse } from "@malamin/core";
import {
  api,
  ApiError,
  type AgentCaptureReceipt,
  type AgentCaptureSessionResponse,
  type AgentCaptureUnifiedState
} from "../api/client";
import { isAppliedReceiptCard, receiptFromCapture } from "../components/hybrid/viewModels";
import type { ReceiptCardModel } from "../components/hybrid/types";

export type { CaptureResponse } from "@malamin/core";

export interface OutOfScopeState {
  explanation: string;
  nearestAction: string | null;
}

export type CaptureCompletionOutcome =
  | { kind: "draft_created"; response: CaptureResponse }
  | { kind: "needs_clarification"; response: CaptureResponse }
  | { kind: "out_of_scope"; response: CaptureResponse }
  | { kind: "error"; error: ApiError | string };

export interface UseCaptureControllerOptions {
  timezone: string;
  onDraftCreated: (response: CaptureResponse) => void | Promise<void>;
  onSettled?: (outcome: CaptureCompletionOutcome) => void;
}

export interface AgentCaptureState {
  session: AgentCaptureSessionResponse;
  answers: Record<string, string>;
}

export interface CaptureController {
  text: string;
  setText: (nextText: string) => void;
  /** Reserved for streamed capture activity; agent capture currently emits none. */
  activity: CaptureActivity | null;
  submitting: boolean;
  error: ApiError | string | null;
  clearError: () => void;
  agentCapture: AgentCaptureState | null;
  setAgentAnswer: (questionId: string, value: string) => void;
  submitAgentAnswers: (answers?: Record<string, string>) => Promise<void>;
  confirmAgentCapture: (approved: boolean) => Promise<void>;
  revisingAgentProposal?: boolean;
  reviseAgentProposal?: (instruction: string) => Promise<void>;
  escalateAgentCapture?: () => Promise<string | null>;
  receipts?: ReceiptCardModel[];
  undoingReceiptId?: string | null;
  receiptError?: string | null;
  undoReceipt?: (receiptId: string) => Promise<boolean>;
  outOfScope: OutOfScopeState | null;
  clearOutOfScope: () => void;
  submitCapture: () => Promise<void>;
  /** Aborts the in-flight capture request, unlocks the composer, and surfaces a retryable error. */
  cancelSubmit?: () => void;
  /** Clears dangling submit/error/capture state unless a valid user action is still pending. */
  recoverStaleState?: () => void;
  reset: (options?: { keepText?: boolean }) => void;
}

type AgentActionKey = { identity: string; key: string };

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (typeof err !== "object" || err === null || !("name" in err)) return false;
  return err.name === "AbortError";
}

function retryableCaptureError(message: string): ApiError {
  return new ApiError({
    status: 0,
    code: "INTERNAL_ERROR",
    message,
    retryable: true,
    requestId: "local_capture"
  });
}

function hasRenderableAgentAction(session: AgentCaptureSessionResponse): boolean {
  return (
    (session.status === "waiting_for_user" &&
      Array.isArray(session.questions) &&
      session.questions.length > 0) ||
    (session.status === "waiting_for_confirmation" && session.proposal !== null)
  );
}

function captureReceiptFromStream(event: AssistantStreamEvent): AgentCaptureReceipt | null {
  if (event.event !== "receipt") return null;
  const data = event.data;
  if (!data.receipt_id) return null;
  return {
    receipt_id: data.receipt_id,
    ...(data.status ? { status: data.status } : {}),
    ...(data.summary ? { summary: data.summary } : {}),
    ...(data.proposal_id !== undefined ? { proposal_id: data.proposal_id } : {}),
    ...(data.created_at ? { created_at: data.created_at } : {})
  };
}

function mergeCaptureReceipts(input: {
  finalReceipts?: AgentCaptureReceipt[] | null;
  streamedReceipts: AgentCaptureReceipt[];
  aggregateReceipt?: AgentCaptureReceipt | null;
  appliedProposalIds?: string[];
}): AgentCaptureReceipt[] {
  const merged: AgentCaptureReceipt[] = [];
  const seen = new Set<string>();
  const push = (receipt: AgentCaptureReceipt | null | undefined) => {
    if (!receipt?.receipt_id || seen.has(receipt.receipt_id)) return;
    if (receipt.status && receipt.status !== "applied") return;
    seen.add(receipt.receipt_id);
    merged.push(receipt);
  };
  for (const receipt of input.finalReceipts ?? []) push(receipt);
  for (const receipt of input.streamedReceipts) push(receipt);
  if (merged.length === 0) push(input.aggregateReceipt);

  const appliedProposalIds =
    input.appliedProposalIds ?? input.aggregateReceipt?.applied_proposal_ids ?? [];
  return merged.map((receipt, index) => {
    const fallbackProposalId =
      appliedProposalIds.length === merged.length
        ? appliedProposalIds[index] ?? null
        : merged.length === 1
          ? input.aggregateReceipt?.proposal_id ?? appliedProposalIds[0] ?? null
          : null;
    const proposalId = receipt.proposal_id ?? fallbackProposalId;
    return {
      ...receipt,
      ...(proposalId !== null ? { proposal_id: proposalId } : {}),
      undoable: proposalId !== null ? true : receipt.undoable
    };
  });
}

function nextAgentActionKey(current: AgentActionKey | null, identity: string): AgentActionKey {
  if (current?.identity === identity) return current;
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return { identity, key: `agent-capture-${suffix}` };
}

/**
 * Manages the natural-language capture lifecycle at the App level so in-flight requests,
 * errors, and drafts survive navigation away from Hari Ini.
 */
export function useCaptureController(options: UseCaptureControllerOptions): CaptureController {
  const [text, setTextState] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [outOfScope, setOutOfScope] = useState<OutOfScopeState | null>(null);
  const [agentCapture, setAgentCapture] = useState<AgentCaptureState | null>(null);
  const [receipts, setReceipts] = useState<ReceiptCardModel[]>([]);
  const [undoingReceiptId, setUndoingReceiptId] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [revisingAgentProposal, setRevisingAgentProposal] = useState(false);

  const submittingRef = useRef(false);
  const runGenerationRef = useRef(0);
  const latestOptionsRef = useRef(options);
  latestOptionsRef.current = options;
  const createActionKeyRef = useRef<AgentActionKey | null>(null);
  const answerActionKeyRef = useRef<AgentActionKey | null>(null);
  const confirmActionKeyRef = useRef<AgentActionKey | null>(null);
  const lastSessionIdRef = useRef<string | null>(null);
  const textRef = useRef(text);
  textRef.current = text;
  const abortRef = useRef<AbortController | null>(null);
  const streamReceiptsRef = useRef<AgentCaptureReceipt[]>([]);

  const collectStreamReceipt = useCallback((event: AssistantStreamEvent) => {
    const receipt = captureReceiptFromStream(event);
    if (!receipt) return;
    if (streamReceiptsRef.current.some((item) => item.receipt_id === receipt.receipt_id)) {
      return;
    }
    streamReceiptsRef.current = [...streamReceiptsRef.current, receipt];
  }, []);

  const cancelSubmit = useCallback(() => {
    const inFlight = abortRef.current;
    if (!submittingRef.current && !inFlight) return;
    abortRef.current = null;
    streamReceiptsRef.current = [];
    inFlight?.abort();
    runGenerationRef.current += 1;
    submittingRef.current = false;
    setSubmitting(false);
    setRevisingAgentProposal(false);
    setError(retryableCaptureError("Proses dihentikan sebelum selesai. Coba kirim lagi."));
  }, []);

  const setText = useCallback((nextText: string) => {
    setTextState(nextText);
    setOutOfScope((prev) => (prev ? null : prev));
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const clearOutOfScope = useCallback(() => {
    setOutOfScope(null);
  }, []);

  const setAgentAnswer = useCallback((questionId: string, value: string) => {
    setAgentCapture((prev) =>
      prev
        ? {
            ...prev,
            answers: {
              ...prev.answers,
              [questionId]: value
            }
          }
        : prev
    );
  }, []);

  /**
   * A reset invalidates every in-flight request. Each async action captures the
   * run generation before awaiting and drops its response when the generation
   * moved on, so a late answer/confirm/revise cannot resurrect a cleared session.
   */
  const applyAgentSession = useCallback(async (
    session: AgentCaptureSessionResponse,
    runId: number
  ) => {
    if (runGenerationRef.current !== runId) return;
    lastSessionIdRef.current = session.session_id;
    const streamedReceipts = streamReceiptsRef.current;
    streamReceiptsRef.current = [];
    const settleFailure = (message: string) => {
      const normalized = retryableCaptureError(message);
      setAgentCapture(null);
      setError(normalized);
      latestOptionsRef.current.onSettled?.({ kind: "error", error: normalized });
    };
    const appendReceiptCards = (
      rawReceipts: AgentCaptureReceipt[],
      unified: AgentCaptureUnifiedState | undefined,
      fallbackTitle: string | undefined,
      appliedChanges?: AgentCaptureUnifiedState["applied_changes"]
    ) => {
      if (rawReceipts.length === 0) return;
      const models = rawReceipts.map((receipt) =>
        receiptFromCapture({
          receipt,
          appliedChanges: appliedChanges ?? unified?.applied_changes ?? [],
          proposals: unified?.proposals ?? [],
          ...(fallbackTitle ? { fallbackTitle } : {})
        })
      );
      const appliedModels = models.filter(isAppliedReceiptCard);
      if (appliedModels.length === 0) return;
      setReceipts((prev) => {
        const seen = new Set(prev.map((item) => item.receiptId));
        return [...prev, ...appliedModels.filter((item) => !seen.has(item.receiptId))];
      });
    };

    if (session.status === "completed") {
      if (!session.result) {
        settleFailure("AI selesai tanpa hasil yang bisa ditampilkan. Coba kirim lagi.");
        return;
      }
      const result = session.result;
      const unified = session.proposal?.unified;
      const rawReceipts = mergeCaptureReceipts({
        finalReceipts: result.receipts,
        streamedReceipts,
        aggregateReceipt: result.receipt
      });
      appendReceiptCards(rawReceipts, unified, result.text, result.applied_changes);
      setAgentCapture(null);
      await latestOptionsRef.current.onDraftCreated(result);
      if (runGenerationRef.current !== runId) return;
      latestOptionsRef.current.onSettled?.({ kind: "draft_created", response: result });
      return;
    }
    if (session.status === "cancelled") {
      settleFailure("Proses capture dibatalkan sebelum selesai. Coba kirim lagi.");
      return;
    }
    if (session.status === "failed") {
      settleFailure(session.error?.message ?? "AI gagal menyusun kegiatan. Coba kirim lagi.");
      return;
    }
    if (session.status === "waiting_for_user" || session.status === "waiting_for_confirmation") {
      if (!hasRenderableAgentAction(session)) {
        const fallback =
          session.status === "waiting_for_user"
            ? "AI meminta klarifikasi tetapi pertanyaan tidak terbaca. Coba kirim lagi."
            : "AI menyiapkan usulan tetapi detailnya tidak terbaca. Coba kirim lagi.";
        settleFailure(session.error?.message ?? fallback);
        return;
      }
      if (session.error) {
        setError(session.error.message ?? "AI belum selesai menyimpan kegiatan. Coba lagi.");
      }
      const unified = session.proposal?.unified;
      const pendingRawReceipts = mergeCaptureReceipts({
        finalReceipts: unified?.receipts,
        streamedReceipts,
        appliedProposalIds: unified?.applied_proposal_ids
      });
      appendReceiptCards(pendingRawReceipts, unified, unified?.text);
      setAgentCapture((prev) => ({ session, answers: prev?.answers ?? {} }));
      return;
    }
    settleFailure(
      session.error?.message ?? "AI berhenti tanpa tindakan lanjutan yang bisa diproses. Coba kirim lagi."
    );
  }, []);

  const submitAgentAnswers = useCallback(async (explicitAnswers?: Record<string, string>) => {
    const current = agentCapture;
    if (!current || submittingRef.current) return;
    const runId = runGenerationRef.current;
    const answersToSend = explicitAnswers ?? current.answers;
    const identity = `${current.session.session_id}:${JSON.stringify(
      Object.entries(answersToSend).sort(([left], [right]) => left.localeCompare(right))
    )}`;
    const action = nextAgentActionKey(answerActionKeyRef.current, identity);
    answerActionKeyRef.current = action;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    const abortController = new AbortController();
    abortRef.current = abortController;
    streamReceiptsRef.current = [];
    try {
      const session = await api.answerAgentCaptureSession(
        current.session.session_id,
        answersToSend,
        action.key,
        abortController.signal,
        collectStreamReceipt
      );
      if (runGenerationRef.current !== runId) return;
      if (answerActionKeyRef.current?.key === action.key) answerActionKeyRef.current = null;
      await applyAgentSession(session, runId);
    } catch (err) {
      if (runGenerationRef.current !== runId) return;
      if (err instanceof ApiError && !err.retryable && answerActionKeyRef.current?.key === action.key) {
        answerActionKeyRef.current = null;
      }
      const normalizedError = isAbortError(err, abortController.signal)
        ? retryableCaptureError("Koneksi AI terputus saat mengirim jawaban. Coba lagi.")
        : err instanceof ApiError
          ? err
          : "Gagal mengirim jawaban ke AI.";
      setError(normalizedError);
      latestOptionsRef.current.onSettled?.({ kind: "error", error: normalizedError });
    } finally {
      if (abortRef.current === abortController) abortRef.current = null;
      if (runGenerationRef.current === runId) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  }, [agentCapture, applyAgentSession, collectStreamReceipt]);

  const confirmAgentCapture = useCallback(
    async (approved: boolean) => {
      const current = agentCapture;
      if (!current || submittingRef.current) return;
      const runId = runGenerationRef.current;
      const action = nextAgentActionKey(
        confirmActionKeyRef.current,
        `${current.session.session_id}:${approved}`
      );
      confirmActionKeyRef.current = action;
      submittingRef.current = true;
      setSubmitting(true);
      setError(null);
      const abortController = new AbortController();
      abortRef.current = abortController;
      streamReceiptsRef.current = [];
      try {
        const session = await api.confirmAgentCaptureSession(
          current.session.session_id,
          approved,
          action.key,
          abortController.signal,
          collectStreamReceipt
        );
        if (runGenerationRef.current !== runId) return;
        if (confirmActionKeyRef.current?.key === action.key) confirmActionKeyRef.current = null;
        await applyAgentSession(session, runId);
      } catch (err) {
        if (runGenerationRef.current !== runId) return;
        if (err instanceof ApiError && !err.retryable && confirmActionKeyRef.current?.key === action.key) {
          confirmActionKeyRef.current = null;
        }
        const normalizedError = isAbortError(err, abortController.signal)
          ? retryableCaptureError("Koneksi AI terputus saat memproses persetujuan. Coba lagi.")
          : err instanceof ApiError
            ? err
            : "Gagal memproses persetujuan AI.";
        setError(normalizedError);
        latestOptionsRef.current.onSettled?.({ kind: "error", error: normalizedError });
      } finally {
        if (abortRef.current === abortController) abortRef.current = null;
        if (runGenerationRef.current === runId) {
          submittingRef.current = false;
          setSubmitting(false);
        }
      }
    },
    [agentCapture, applyAgentSession, collectStreamReceipt]
  );

  const reviseAgentProposal = useCallback(
    async (instruction: string) => {
      const current = agentCapture;
      if (!current || submittingRef.current || instruction.trim().length === 0) return;
      const runId = runGenerationRef.current;
      submittingRef.current = true;
      setSubmitting(true);
      setRevisingAgentProposal(true);
      setError(null);
      const abortController = new AbortController();
      abortRef.current = abortController;
      streamReceiptsRef.current = [];
      try {
        const session = await api.reviseAgentCapture(
          current.session.session_id,
          instruction.trim(),
          undefined,
          abortController.signal,
          collectStreamReceipt
        );
        if (runGenerationRef.current !== runId) return;
        await applyAgentSession(session, runId);
      } catch (err) {
        if (runGenerationRef.current !== runId) return;
        const normalizedError = isAbortError(err, abortController.signal)
          ? retryableCaptureError("Koneksi AI terputus saat mengubah usulan. Coba lagi.")
          : err instanceof ApiError
            ? err
            : "Gagal meminta AI mengubah usulan.";
        setError(normalizedError);
        latestOptionsRef.current.onSettled?.({ kind: "error", error: normalizedError });
      } finally {
        if (abortRef.current === abortController) abortRef.current = null;
        if (runGenerationRef.current === runId) {
          submittingRef.current = false;
          setSubmitting(false);
          setRevisingAgentProposal(false);
        }
      }
    },
    [agentCapture, applyAgentSession, collectStreamReceipt]
  );

  const escalateAgentCapture = useCallback(async (): Promise<string | null> => {
    const sessionId = agentCapture?.session.session_id ?? lastSessionIdRef.current;
    if (!sessionId) return null;
    try {
      const result = await api.escalateAgentCapture(sessionId);
      return result.assistant_session_id;
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal melanjutkan sesi ke Chat.");
      return null;
    }
  }, [agentCapture]);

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
        await api.undoAssistantProposal(receipt.proposalId);
        setReceipts((prev) => prev.filter((item) => item.receiptId !== receiptId));
        return true;
      } catch (err) {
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

  const reset = useCallback((resetOptions?: { keepText?: boolean }) => {
    abortRef.current?.abort();
    abortRef.current = null;
    streamReceiptsRef.current = [];
    runGenerationRef.current += 1;
    submittingRef.current = false;
    createActionKeyRef.current = null;
    answerActionKeyRef.current = null;
    confirmActionKeyRef.current = null;
    setSubmitting(false);
    setError(null);
    setOutOfScope(null);
    setAgentCapture(null);
    lastSessionIdRef.current = null;
    setReceipts([]);
    setReceiptError(null);
    setUndoingReceiptId(null);
    setRevisingAgentProposal(false);
    if (!resetOptions?.keepText) {
      setTextState("");
    }
  }, []);

  const recoverStaleState = useCallback(() => {
    const active = submittingRef.current || abortRef.current !== null;
    const hasValidPending =
      !active && agentCapture !== null && hasRenderableAgentAction(agentCapture.session);
    if (hasValidPending) return;
    if (!active && agentCapture === null && error === null) return;
    const inFlight = abortRef.current;
    abortRef.current = null;
    streamReceiptsRef.current = [];
    inFlight?.abort();
    runGenerationRef.current += 1;
    submittingRef.current = false;
    createActionKeyRef.current = null;
    answerActionKeyRef.current = null;
    confirmActionKeyRef.current = null;
    lastSessionIdRef.current = null;
    setSubmitting(false);
    setRevisingAgentProposal(false);
    setAgentCapture(null);
    setOutOfScope(null);
    setError(null);
  }, [agentCapture, error]);

  const submitCapture = useCallback(async () => {
    const trimmedText = textRef.current.trim();
    if (!trimmedText || submittingRef.current) return;

    const runId = ++runGenerationRef.current;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    setOutOfScope(null);
    const abortController = new AbortController();
    abortRef.current = abortController;
    streamReceiptsRef.current = [];

    try {
      const timezone = latestOptionsRef.current.timezone;
      const action = nextAgentActionKey(
        createActionKeyRef.current,
        JSON.stringify({ text: trimmedText, timezone })
      );
      createActionKeyRef.current = action;
      let agentSession: AgentCaptureSessionResponse;
      try {
        agentSession = await api.createAgentCaptureSession(
          { text: trimmedText, timezone },
          action.key,
          abortController.signal,
          collectStreamReceipt
        );
      } catch (agentError) {
        if (
          agentError instanceof ApiError &&
          !agentError.retryable &&
          createActionKeyRef.current?.key === action.key
        ) {
          createActionKeyRef.current = null;
        }
        throw agentError;
      }
      if (createActionKeyRef.current?.key === action.key) createActionKeyRef.current = null;
      if (runGenerationRef.current !== runId) return;
      lastSessionIdRef.current = agentSession.session_id;
      if ("disposition" in agentSession) {
        const response = agentSession as unknown as CaptureResponse;
        setAgentCapture(null);
        setOutOfScope({
          explanation:
            response.explanation ??
            "Permintaan ini berada di luar batas MalamIn sebagai perencana aktivitas.",
          nearestAction: response.nearest_action
        });
        latestOptionsRef.current.onSettled?.({ kind: "out_of_scope", response });
        return;
      }
      await applyAgentSession(agentSession, runId);
    } catch (err) {
      if (runGenerationRef.current !== runId) return;
      const normalizedError = isAbortError(err, abortController.signal)
        ? retryableCaptureError("Koneksi AI terputus sebelum selesai. Coba kirim lagi.")
        : err instanceof ApiError
          ? err
          : "Gagal memproses tangkapan kegiatan. Periksa koneksi server lokal lalu coba lagi.";
      setError(normalizedError);
      latestOptionsRef.current.onSettled?.({ kind: "error", error: normalizedError });
    } finally {
      if (abortRef.current === abortController) abortRef.current = null;
      if (runGenerationRef.current === runId) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  }, [applyAgentSession, collectStreamReceipt]);

  return {
    activity: null,
    text,
    setText,
    submitting,
    error,
    clearError,
    agentCapture,
    setAgentAnswer,
    submitAgentAnswers,
    confirmAgentCapture,
    revisingAgentProposal,
    reviseAgentProposal,
    escalateAgentCapture,
    receipts,
    undoingReceiptId,
    receiptError,
    undoReceipt,
    outOfScope,
    clearOutOfScope,
    submitCapture,
    cancelSubmit,
    recoverStaleState,
    reset
  };
}
