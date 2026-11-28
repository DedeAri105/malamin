import { useCallback, useRef, useState } from "react";
import type {
  CaptureActivity,
  CaptureClarificationQuestion,
  CaptureProviderStatus,
  CaptureResponse
} from "@malamin/core";
import { api, ApiError, type AgentCaptureSessionResponse } from "../api/client";

export type { CaptureResponse } from "@malamin/core";

export interface ClarificationState {
  clarificationId: string;
  originalText: string;
  questions: CaptureClarificationQuestion[];
  providerStatus: CaptureProviderStatus;
  providerErrorCode: string | null;
  providerErrorMessage: string | null;
  assumptions: string[];
}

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
  submitting: boolean;
  activity: CaptureActivity | null;
  error: ApiError | string | null;
  clearError: () => void;
  clarification: ClarificationState | null;
  answers: Record<string, string>;
  setAnswer: (questionId: string, value: string) => void;
  agentCapture: AgentCaptureState | null;
  setAgentAnswer: (questionId: string, value: string) => void;
  submitAgentAnswers: () => Promise<void>;
  confirmAgentCapture: (approved: boolean) => Promise<void>;
  outOfScope: OutOfScopeState | null;
  clearOutOfScope: () => void;
  submitCapture: () => Promise<void>;
  reset: (options?: { keepText?: boolean }) => void;
}

type AgentActionKey = { identity: string; key: string };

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
 * clarification prompts, errors, and drafts survive navigation away from Hari Ini.
 */
export function useCaptureController(options: UseCaptureControllerOptions): CaptureController {
  const [text, setTextState] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [activity, setActivity] = useState<CaptureActivity | null>(null);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [clarification, setClarification] = useState<ClarificationState | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [outOfScope, setOutOfScope] = useState<OutOfScopeState | null>(null);
  const [agentCapture, setAgentCapture] = useState<AgentCaptureState | null>(null);

  const submittingRef = useRef(false);
  const runGenerationRef = useRef(0);
  const latestOptionsRef = useRef(options);
  latestOptionsRef.current = options;
  const createActionKeyRef = useRef<AgentActionKey | null>(null);
  const answerActionKeyRef = useRef<AgentActionKey | null>(null);
  const confirmActionKeyRef = useRef<AgentActionKey | null>(null);

  const stateRef = useRef({ text, clarification, answers });
  stateRef.current = { text, clarification, answers };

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

  const setAnswer = useCallback((questionId: string, value: string) => {
    setAnswers((prev) => ({
      ...prev,
      [questionId]: value
    }));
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

  const applyAgentSession = useCallback(async (session: AgentCaptureSessionResponse) => {
    if (session.status === "completed" && session.result) {
      setTextState("");
      setAgentCapture(null);
      setClarification(null);
      setAnswers({});
      await latestOptionsRef.current.onDraftCreated(session.result);
      latestOptionsRef.current.onSettled?.({ kind: "draft_created", response: session.result });
      return;
    }
    if (session.status === "cancelled") {
      setAgentCapture(null);
      return;
    }
    if (session.status === "failed") {
      setAgentCapture(null);
      setError(session.error?.message ?? "AI gagal menyusun kegiatan.");
      return;
    }
    if (session.error) {
      setError(session.error.message ?? "AI belum selesai menyimpan kegiatan. Coba lagi.");
    }
    setAgentCapture((prev) => ({ session, answers: prev?.answers ?? {} }));
  }, []);

  const submitAgentAnswers = useCallback(async () => {
    const current = agentCapture;
    if (!current || submittingRef.current) return;
    const identity = `${current.session.session_id}:${JSON.stringify(
      Object.entries(current.answers).sort(([left], [right]) => left.localeCompare(right))
    )}`;
    const action = nextAgentActionKey(answerActionKeyRef.current, identity);
    answerActionKeyRef.current = action;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const session = await api.answerAgentCaptureSession(
        current.session.session_id,
        current.answers,
        action.key
      );
      if (answerActionKeyRef.current?.key === action.key) answerActionKeyRef.current = null;
      await applyAgentSession(session);
    } catch (err) {
      if (err instanceof ApiError && !err.retryable && answerActionKeyRef.current?.key === action.key) {
        answerActionKeyRef.current = null;
      }
      setError(err instanceof ApiError ? err : "Gagal mengirim jawaban ke AI.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [agentCapture, applyAgentSession]);

  const confirmAgentCapture = useCallback(
    async (approved: boolean) => {
      const current = agentCapture;
      if (!current || submittingRef.current) return;
      const action = nextAgentActionKey(
        confirmActionKeyRef.current,
        `${current.session.session_id}:${approved}`
      );
      confirmActionKeyRef.current = action;
      submittingRef.current = true;
      setSubmitting(true);
      setError(null);
      try {
        const session = await api.confirmAgentCaptureSession(
          current.session.session_id,
          approved,
          action.key
        );
        if (confirmActionKeyRef.current?.key === action.key) confirmActionKeyRef.current = null;
        await applyAgentSession(session);
      } catch (err) {
        if (err instanceof ApiError && !err.retryable && confirmActionKeyRef.current?.key === action.key) {
          confirmActionKeyRef.current = null;
        }
        setError(err instanceof ApiError ? err : "Gagal memproses persetujuan AI.");
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [agentCapture, applyAgentSession]
  );

  const reset = useCallback((resetOptions?: { keepText?: boolean }) => {
    runGenerationRef.current += 1;
    submittingRef.current = false;
    createActionKeyRef.current = null;
    answerActionKeyRef.current = null;
    confirmActionKeyRef.current = null;
    setSubmitting(false);
    setActivity(null);
    setClarification(null);
    setAnswers({});
    setError(null);
    setOutOfScope(null);
    setAgentCapture(null);
    if (!resetOptions?.keepText) {
      setTextState("");
    }
  }, []);

  const submitCapture = useCallback(async () => {
    const {
      text: currentText,
      clarification: currentClarification,
      answers: currentAnswers
    } = stateRef.current;
    const trimmedText = currentText.trim();
    if ((!currentClarification && !trimmedText) || submittingRef.current) return;

    const runId = ++runGenerationRef.current;
    submittingRef.current = true;
    setSubmitting(true);
    setActivity(null);
    setError(null);
    setOutOfScope(null);

    try {
      const activeAnswers: Record<string, string> = {};
      if (currentClarification) {
        for (const q of currentClarification.questions) {
          const val = (currentAnswers[q.id] ?? "").trim();
          if (val.length > 0) {
            activeAnswers[q.id] = val;
          }
        }
      }

      if (!currentClarification) {
        const timezone = latestOptionsRef.current.timezone;
        const action = nextAgentActionKey(
          createActionKeyRef.current,
          JSON.stringify({ text: trimmedText, timezone })
        );
        createActionKeyRef.current = action;
        try {
          const agentSession = await api.createAgentCaptureSession(
            { text: trimmedText, timezone },
            action.key
          );
          if (createActionKeyRef.current?.key === action.key) createActionKeyRef.current = null;
          if (runGenerationRef.current !== runId) return;
          if ("disposition" in agentSession) {
            const response = agentSession as unknown as CaptureResponse;
            setAgentCapture(null);
            setClarification(null);
            setAnswers({});
            setOutOfScope({
              explanation:
                response.explanation ??
                "Permintaan ini berada di luar batas MalamIn sebagai perencana aktivitas.",
              nearestAction: response.nearest_action
            });
            latestOptionsRef.current.onSettled?.({ kind: "out_of_scope", response });
            return;
          }
          if (agentSession.status === "completed" && agentSession.result) {
            setTextState("");
            setAgentCapture(null);
            setClarification(null);
            setAnswers({});
            setOutOfScope(null);
            void latestOptionsRef.current.onDraftCreated(agentSession.result);
            latestOptionsRef.current.onSettled?.({
              kind: "draft_created",
              response: agentSession.result
            });
            return;
          }
          setAgentCapture({ session: agentSession, answers: {} });
          return;
        } catch (agentError) {
          if (
            agentError instanceof ApiError &&
            !agentError.retryable &&
            createActionKeyRef.current?.key === action.key
          ) {
            createActionKeyRef.current = null;
          }
          if (
            !(agentError instanceof ApiError) ||
            agentError.code !== "PROVIDER_NOT_CONFIGURED"
          ) {
            throw agentError;
          }
          // Explicit local mode: no provider configured, use the local parser.
        }
      }

      const response = await api.createCapture(
        {
          text: currentClarification ? currentClarification.originalText : trimmedText,
          timezone: latestOptionsRef.current.timezone,
          source: "web",
          ...(currentClarification
            ? {
                clarification_id: currentClarification.clarificationId,
                answers: activeAnswers
              }
            : {})
        },
        undefined,
        (nextActivity) => {
          if (runGenerationRef.current === runId) {
            setActivity(nextActivity);
          }
        }
      );

      if (runGenerationRef.current !== runId) return;

      if (response.disposition === "draft_created" && response.draft) {
        setTextState("");
        setClarification(null);
        setAnswers({});
        setOutOfScope(null);
        void latestOptionsRef.current.onDraftCreated(response);
        latestOptionsRef.current.onSettled?.({ kind: "draft_created", response });
        return;
      }

      if (response.disposition === "needs_clarification" && response.clarification_id) {
        const limitedQuestions = response.questions.slice(0, 3);
        setClarification({
          clarificationId: response.clarification_id,
          originalText: currentClarification ? currentClarification.originalText : trimmedText,
          questions: limitedQuestions,
          providerStatus: response.provider_status,
          providerErrorCode: response.provider_error?.code ?? null,
          providerErrorMessage: response.provider_error?.message ?? null,
          assumptions: response.assumptions
        });
        setAnswers((prev) => {
          const next: Record<string, string> = {};
          for (const q of limitedQuestions) {
            next[q.id] = prev[q.id] ?? "";
          }
          return next;
        });
        latestOptionsRef.current.onSettled?.({ kind: "needs_clarification", response });
        return;
      }

      if (response.disposition === "out_of_scope") {
        setClarification(null);
        setAnswers({});
        setOutOfScope({
          explanation:
            response.explanation ??
            "Permintaan ini berada di luar batas MalamIn sebagai perencana aktivitas.",
          nearestAction: response.nearest_action
        });
        latestOptionsRef.current.onSettled?.({ kind: "out_of_scope", response });
      }
    } catch (err) {
      if (runGenerationRef.current !== runId) return;
      const normalizedError =
        err instanceof ApiError
          ? err
          : "Gagal memproses tangkapan kegiatan. Periksa koneksi server lokal lalu coba lagi.";
      setError(normalizedError);
      latestOptionsRef.current.onSettled?.({ kind: "error", error: normalizedError });
    } finally {
      if (runGenerationRef.current === runId) {
        submittingRef.current = false;
        setSubmitting(false);
        setActivity(null);
      }
    }
  }, []);

  return {
    text,
    setText,
    submitting,
    activity,
    error,
    clearError,
    clarification,
    answers,
    setAnswer,
    agentCapture,
    setAgentAnswer,
    submitAgentAnswers,
    confirmAgentCapture,
    outOfScope,
    clearOutOfScope,
    submitCapture,
    reset
  };
}
