import type {
  AiConnectionTestRequest,
  AiConnectionTestResponse,
  AiModelsResponse,
  AiProviderCredentialStatus,
  AiProvidersResponse,
  AiSelection,
  AiStatusResponse,
  ApplyPlanRequest,
  ApplyPlanResponse,
  ApproveAssistantProposalRequest,
  ApproveAssistantProposalResponse,
  AskUserQuestion,
  AssistantSessionDetail,
  AssistantSessionExport,
  AssistantSessionListResponse,
  AssistantSessionSummary,
  AssistantStreamEvent,
  AuthStatusResponse,
  CalendarResponse,
  CalendarView,
  CaptureResponse,
  CaptureActivity,
  CreateAssistantSessionRequest,
  DeleteAiCredentialResponse,
  Energy,
  ErrorCode,
  ErrorEnvelope,
  FinishFocusSessionRequest,
  FinishFocusSessionResponse,
  FocusSession,
  PlanDecisionRequest,
  PlanDecisionResponse,
  PlanDistributionMode,
  PlanDraft,
  PlanDraftInputStep,
  PlannerPolicy,
  PlanningWindow,
  PlanRevision,
  PreparationProposal,
  PreparationStepSource,
  Priority,
  PutAiCredentialRequest,
  RejectAssistantProposalResponse,
  ReviseAssistantProposalRequest,
  ReviseAssistantProposalResponse,
  SendAssistantMessageRequest,
  SendAssistantMessageResponse,
  SessionOverride,
  StartFocusSessionRequest,
  TagSummary,
  TagsListResponse,
  TaskDraftStatus,
  TaskStatus,
  TodayResponse,
  UndoAssistantProposalResponse
} from "@malamin/core";
import type { components } from "./generated/schema";
import { friendlyErrorMessage } from "../utils/errors";

function parseErrorEnvelope(value: unknown): ErrorEnvelope | null {
  if (!value || typeof value !== "object") return null;
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.code !== "string" ||
    typeof obj.message !== "string" ||
    typeof obj.retryable !== "boolean" ||
    typeof obj.requestId !== "string"
  ) {
    return null;
  }
  const details =
    obj.details && typeof obj.details === "object" && !Array.isArray(obj.details)
      ? (obj.details as Record<string, unknown>)
      : {};
  return {
    code: obj.code as ErrorCode,
    message: obj.message,
    retryable: obj.retryable,
    details,
    requestId: obj.requestId
  };
}

type ApiSchemas = components["schemas"];
type Account = ApiSchemas["Account"];
type Availability = ApiSchemas["Availability"];
type Bootstrap = ApiSchemas["Bootstrap"];
type Commitment = ApiSchemas["Commitment"];
type SessionResponse = ApiSchemas["SessionResponse"];
type Task = ApiSchemas["Task"];
type TaskDraft = ApiSchemas["TaskDraft"];

export type { TagSummary, TagsListResponse };

export const API_BASE_PATH = "/v1";

export interface CursorPage<T> {
  items: T[];
  next_cursor: string | null;
  has_more: boolean;
}

/**
 * The unified harness ignores `execution_mode`; the web never sends it. The
 * core request type still marks it required (zod default), so widen it here
 * until the shared contract drops the legacy field.
 */
export type SendAssistantMessagePayload = Omit<
  SendAssistantMessageRequest,
  "execution_mode"
> & {
  execution_mode?: "smart_auto" | "confirm_all";
};

export interface RegisterPayload {
  display_name: string;
  timezone: string;
  pin: string;
}

export interface LoginPayload {
  display_name: string;
  pin: string;
}

export interface PutAiCredentialInput {
  api_key?: string;
  base_url?: string;
}

export type AiModelsResult = AiModelsResponse & {
  source?: "live" | "fallback";
  fetched_at?: string;
  warning?: string;
};

export type AiConnectionTestResult = AiConnectionTestResponse & {
  category?: "auth" | "model" | "network" | "rate_limit" | "app_error";
  latency_ms?: number;
  verified?: boolean;
};

export type AiCredentialStatusResult = AiProviderCredentialStatus & {
  verification_status?: "untested" | "verified" | "failed";
  verified_at?: string | null;
  last_error_category?: string | null;
  last_latency_ms?: number | null;
};

export interface CreateTaskDraftPayload {
  title: string;
  tags?: string[];
  deadline?: string | null;
  estimate_minutes?: number | null;
  progress?: number;
  priority?: Priority;
  energy_requirement?: Energy;
  commitment_id?: string | null;
  notes?: string;
  source?: "manual" | "capture" | "import";
}

export interface UpdateTaskDraftPayload {
  title?: string;
  tags?: string[];
  deadline?: string | null;
  estimate_minutes?: number | null;
  progress?: number;
  priority?: Priority;
  energy_requirement?: Energy;
  commitment_id?: string | null;
  notes?: string;
  status?: TaskDraftStatus;
}

export interface UpdateTaskPayload {
  title?: string;
  tags?: string[];
  deadline?: string | null;
  estimate_minutes?: number | null;
  priority?: Priority;
  notes?: string;
}

export interface SaveAvailabilityPayload {
  timezone: string;
  sleep_start: string;
  sleep_end: string;
  quiet_hours_start: string;
  quiet_hours_end: string;
  weekly_windows: Array<{
    day: number;
    start: string;
    end: string;
  }>;
}

export interface CreateCommitmentPayload {
  title: string;
  start_at: string;
  end_at: string;
  source?: "manual" | "calendar" | "import";
}

export interface UpdateCommitmentPayload {
  title?: string;
  start_at?: string;
  end_at?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly details: Record<string, unknown>;
  readonly requestId: string;

  constructor(params: {
    status: number;
    code: ErrorCode;
    message: string;
    retryable: boolean;
    details?: Record<string, unknown>;
    requestId: string;
  }) {
    super(params.message);
    this.name = "ApiError";
    this.status = params.status;
    this.code = params.code;
    this.retryable = params.retryable;
    this.details = params.details ?? {};
    this.requestId = params.requestId;
  }
}

function generateId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// In-memory only session token. Never persisted to localStorage/sessionStorage.
let memoryToken: string | null = null;
let sessionExpiredListener: ((error: ApiError) => void) | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function hasAuthToken(): boolean {
  return memoryToken !== null && memoryToken.length > 0;
}

export function clearAuthToken(): void {
  memoryToken = null;
}

export function onSessionExpired(listener: ((error: ApiError) => void) | null): void {
  sessionExpiredListener = listener;
}

function formatIfMatch(version: number): string {
  return `"${version}"`;
}

interface RequestOptions {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** Silent probe (e.g. restoring a session on boot): never surface a session-expired event. */
  silentAuth?: boolean;
  path: string;
  body?: unknown;
  idempotencyKey?: string;
  ifMatch?: string;
  ifNoneMatch?: string;
  authenticated?: boolean;
  signal?: AbortSignal;
  stream?: boolean;
  onActivity?: (activity: CaptureActivity) => void;
  onStream?: (event: AssistantStreamEvent) => void;
}

type PendingMutation = {
  key: string;
  pending: number;
  settled: boolean;
  cancelExpiry: (() => void) | null;
};
type AskUserStreamEvent = Extract<AssistantStreamEvent, { event: "ask_user" }>;
type ProposalPreviewStreamEvent = Extract<AssistantStreamEvent, { event: "proposal_preview" }>;
type ReceiptStreamEvent = Extract<AssistantStreamEvent, { event: "receipt" }>;

// A retryable failure keeps its idempotency key only long enough for an immediate retry.
const RETRY_KEY_TTL_MS = 5 * 60_000;

function unrefTimer(timer: unknown): void {
  if (typeof timer !== "object" || timer === null || !("unref" in timer)) return;
  const unref = timer.unref;
  if (typeof unref === "function") unref.call(timer);
}

const pendingMutations = new Map<string, PendingMutation>();

async function consumeSse<T>(
  response: Response,
  onActivity: ((activity: CaptureActivity) => void) | undefined,
  onStream: ((event: AssistantStreamEvent) => void) | undefined,
  requestId: string
): Promise<T> {
  if (!response.body) {
    throw new ApiError({
      status: 0,
      code: "INTERNAL_ERROR",
      message: "Server menghentikan aliran proses. Coba kirim ulang.",
      retryable: true,
      details: {},
      requestId
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const handleEvent = (frame: string): { done: true; value: T } | { done: false } => {
    const lines = frame.split(/\r?\n/);
    const eventLine = lines.find((line) => line.startsWith("event:"));
    const dataLine = lines.find((line) => line.startsWith("data:"));
    const eventName = eventLine?.slice(6).trim();
    const rawData = dataLine?.slice(5).trim() ?? "";
    if (!rawData) return { done: false };

    const data: unknown = JSON.parse(rawData);
    if (eventName === "activity") {
      onActivity?.(data as CaptureActivity);
      return { done: false };
    }
    if (eventName === "thinking") {
      const payload = data as { delta?: string };
      if (typeof payload.delta === "string") {
        onStream?.({ event: "thinking", data: { delta: payload.delta } });
      }
      return { done: false };
    }
    if (eventName === "text") {
      const payload = data as { delta?: string; reset?: boolean };
      if (typeof payload.delta === "string" || payload.reset) {
        onStream?.({
          event: "text",
          data: {
            delta: typeof payload.delta === "string" ? payload.delta : "",
            ...(payload.reset !== undefined ? { reset: payload.reset } : {})
          }
        });
      }
      return { done: false };
    }
    if (eventName === "step") {
      const payload = data as {
        tool?: string;
        label?: string;
        status?: "start" | "end";
      };
      if (
        typeof payload.tool === "string" &&
        typeof payload.label === "string" &&
        (payload.status === "start" || payload.status === "end")
      ) {
        onStream?.({
          event: "step",
          data: {
            tool: payload.tool,
            label: payload.label,
            status: payload.status
          }
        });
      }
      return { done: false };
    }
    if (eventName === "ask_user") {
      const payload = data as {
        session_id?: unknown;
        tool_call_id?: unknown;
        questions?: unknown;
      };
      if (
        typeof payload.session_id === "string" &&
        typeof payload.tool_call_id === "string" &&
        Array.isArray(payload.questions)
      ) {
        onStream?.({
          event: "ask_user",
          data: payload as AskUserStreamEvent["data"]
        });
      }
      return { done: false };
    }
    if (eventName === "proposal_preview") {
      const payload = data as { session_id?: unknown; proposal?: unknown };
      if (
        typeof payload.session_id === "string" &&
        payload.proposal !== null &&
        typeof payload.proposal === "object"
      ) {
        onStream?.({
          event: "proposal_preview",
          data: payload as ProposalPreviewStreamEvent["data"]
        });
      }
      return { done: false };
    }
    if (eventName === "receipt") {
      const payload = data as {
        session_id?: unknown;
        receipt_id?: unknown;
      };
      if (
        typeof payload.session_id === "string" &&
        typeof payload.receipt_id === "string"
      ) {
        onStream?.({
          event: "receipt",
          data: payload as ReceiptStreamEvent["data"]
        });
      }
      return { done: false };
    }
    // `final` is the source of truth: replayed ask_user/proposal_preview/receipt
    // frames before it never end the stream, and the final payload wins.
    if (eventName === "final") {
      return { done: true, value: data as T };
    }
    if (eventName === "error") {
      const payload = data as {
        code?: ErrorCode;
        message?: string;
        retryable?: boolean;
        requestId?: string;
      };
      throw new ApiError({
        status: 0,
        code: payload.code ?? "INTERNAL_ERROR",
        message: friendlyErrorMessage(payload.code ?? "INTERNAL_ERROR", payload.message),
        retryable: payload.retryable ?? true,
        details: {},
        requestId: payload.requestId ?? requestId
      });
    }
    return { done: false };
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      if (done) buffer += decoder.decode();

      let boundary = /\r?\n\r?\n/.exec(buffer);
      while (boundary) {
        const frame = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const result = handleEvent(frame);
        if (result.done) return result.value;
        boundary = /\r?\n\r?\n/.exec(buffer);
      }

      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }

  throw new ApiError({
    status: 0,
    code: "INTERNAL_ERROR",
    message: "Aliran proses berakhir sebelum hasil dikirim. Coba kirim ulang.",
    retryable: true,
    details: {},
    requestId
  });
}

async function request<T>(options: RequestOptions): Promise<T> {
  const {
    method,
    path,
    body,
    idempotencyKey,
    ifMatch,
    ifNoneMatch,
    authenticated = true,
    silentAuth = false,
    signal,
    stream = false,
    onActivity,
    onStream
  } = options;

  const requestId = generateId("req");
  const headers: Record<string, string> = {
    Accept: stream ? "text/event-stream" : "application/json",
    "X-Request-Id": requestId
  };

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (authenticated && memoryToken) {
    headers["Authorization"] = `Bearer ${memoryToken}`;
  }

  const isMutation = method === "POST" || method === "PATCH" || method === "PUT" || method === "DELETE";
  const actionKey = isMutation ? `${method}\u0000${path}\u0000${JSON.stringify(body) ?? ""}` : null;
  let pendingAction: PendingMutation | null = null;
  let keepPendingKey = true;

  if (isMutation || idempotencyKey !== undefined) {
    if (idempotencyKey !== undefined) {
      headers["Idempotency-Key"] = idempotencyKey;
    } else {
      pendingAction = pendingMutations.get(actionKey!) ?? {
        key: generateId("idem"),
        pending: 0,
        settled: false,
        cancelExpiry: null
      };
      pendingAction.cancelExpiry?.();
      pendingAction.cancelExpiry = null;
      pendingAction.pending += 1;
      pendingMutations.set(actionKey!, pendingAction);
      headers["Idempotency-Key"] = pendingAction.key;
    }
  }

  if (ifMatch) {
    headers["If-Match"] = ifMatch;
  }

  if (ifNoneMatch) {
    headers["If-None-Match"] = ifNoneMatch;
  }

  try {
    let response: Response;
    try {
      response = await fetch(`${API_BASE_PATH}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal
      });
    } catch (err) {
      // An aborted request is a deliberate cancel, not a connection failure:
      // surface the original AbortError so callers can clean up silently.
      if (
        signal?.aborted ||
        (typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")
      ) {
        keepPendingKey = false;
        throw err;
      }
      keepPendingKey = !signal?.aborted;
      throw new ApiError({
        status: 0,
        code: "INTERNAL_ERROR",
        message:
          "Tidak dapat terhubung ke server lokal MalamIn. Pastikan server berjalan lalu coba lagi.",
        retryable: true,
        details: err instanceof Error ? { reason: err.name } : {},
        requestId
      });
    }

    const responseRequestId = response.headers.get("x-request-id") ?? requestId;

    if (!response.ok) {
      let parsedEnvelope: ErrorEnvelope | null = null;
      try {
        const json: unknown = await response.json();
        parsedEnvelope = parseErrorEnvelope(json);
      } catch {
        // Fall through to synthesized structured error below.
      }

      const fallbackCode: ErrorCode =
        response.status === 401
          ? "SESSION_EXPIRED"
          : response.status === 404
            ? "NOT_FOUND"
            : response.status === 412
              ? "PROVIDER_NOT_CONFIGURED"
              : response.status === 422
                ? "VALIDATION_FAILED"
                : response.status === 429
                  ? "RATE_LIMITED"
                  : "INTERNAL_ERROR";

      const apiError = new ApiError({
        status: response.status,
        code: parsedEnvelope?.code ?? fallbackCode,
        message: friendlyErrorMessage(
          parsedEnvelope?.code ?? fallbackCode,
          parsedEnvelope?.message
        ),
        retryable: parsedEnvelope?.retryable ?? response.status >= 500,
        details: parsedEnvelope?.details ?? {},
        requestId: parsedEnvelope?.requestId ?? responseRequestId
      });
      keepPendingKey = apiError.retryable && !signal?.aborted;

      if (
        authenticated &&
        !silentAuth &&
        response.status === 401 &&
        (apiError.code === "SESSION_EXPIRED" || apiError.code === "AUTH_REQUIRED")
      ) {
        clearAuthToken();
        sessionExpiredListener?.(apiError);
      }

      throw apiError;
    }

    if (stream) {
      try {
        const result = await consumeSse<T>(response, onActivity, onStream, responseRequestId);
        keepPendingKey = false;
        return result;
      } catch (err) {
        if (err instanceof ApiError) keepPendingKey = err.retryable && !signal?.aborted;
        throw err;
      }
    }

    if (response.status === 204) {
      keepPendingKey = false;
      return undefined as T;
    }

    const text = await response.text();
    if (!text) {
      keepPendingKey = false;
      return undefined as T;
    }

    const parsed = JSON.parse(text) as T;
    keepPendingKey = false;
    return parsed;
  } finally {
    if (signal?.aborted) keepPendingKey = false;
    if (pendingAction) {
      pendingAction.pending -= 1;
      if (!keepPendingKey) pendingAction.settled = true;
      if (pendingAction.pending === 0) {
        pendingAction.cancelExpiry?.();
        pendingAction.cancelExpiry = null;
        if (keepPendingKey && !pendingAction.settled) {
          const keyToExpire = actionKey!;
          const timer = setTimeout(() => {
            const current = pendingMutations.get(keyToExpire);
            if (current === pendingAction && current.pending === 0) {
              pendingMutations.delete(keyToExpire);
            }
          }, RETRY_KEY_TTL_MS);
          unrefTimer(timer);
          pendingAction.cancelExpiry = () => clearTimeout(timer);
        } else {
          pendingMutations.delete(actionKey!);
        }
      }
    }
  }
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      sp.set(key, String(value));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

function normalizeCursorPage<T>(data: CursorPage<T> | T[]): CursorPage<T> {
  if (Array.isArray(data)) {
    return { items: data, next_cursor: null, has_more: false };
  }
  return {
    items: Array.isArray(data.items) ? data.items : [],
    next_cursor: data.next_cursor ?? null,
    has_more: Boolean(data.has_more)
  };
}

export interface AgentCaptureQuestion {
  id: string;
  code: string;
  question: string;
  field: string;
  options?: string[];
}

export interface AgentCaptureUnifiedProposal {
  id: string;
  kind: "event" | "strategy_plan" | "schedule_change";
  action_type: string;
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  diff: Array<{ field: string; label: string; before: string | null; after: string | null }>;
  proposal_hash: string;
  created_at: string;
}

export interface AgentCaptureAppliedChange {
  receipt_id: string;
  event_id: string;
  action: "added" | "updated" | "removed" | "archived";
  before: {
    title: string;
    start_at: string;
    end_at: string;
    kind?: string;
  } | null;
  after: {
    title: string;
    start_at: string;
    end_at: string;
    kind?: string;
  } | null;
}

export interface AgentCaptureReceipt {
  receipt_id: string;
  status?: "applied" | "rejected" | "failed" | "pending";
  summary?: string;
  undoable?: boolean;
  proposal_id?: string | null;
  applied_proposal_ids?: string[];
  created_at?: string;
}

export interface AgentCaptureUnifiedState {
  unified: true;
  assistant_session_id: string;
  assistant_message_id: string;
  proposal_ids: string[];
  applied_proposal_ids: string[];
  proposals: AgentCaptureUnifiedProposal[];
  receipts: AgentCaptureReceipt[];
  applied_changes: AgentCaptureAppliedChange[];
  text: string;
}

export interface AgentCaptureProposalView {
  title: string;
  tags: string[];
  deadline: string | null;
  start_at: string | null;
  end_at: string | null;
  estimate_minutes: number | null;
  priority: string;
  notes: string;
  assumptions: string[];
  steps: Array<{
    title: string;
    description: string | null;
    estimated_minutes: number;
    order: number;
  }>;
  /** Present for unified-harness sessions; carries payloads the legacy view omits. */
  unified?: AgentCaptureUnifiedState;
}

export type AgentCaptureResult = CaptureResponse & {
  text?: string;
  receipts?: AgentCaptureReceipt[];
  applied_changes?: AgentCaptureAppliedChange[];
  receipt?: AgentCaptureReceipt;
};

export interface AgentCaptureSessionResponse {
  session_id: string;
  status: "waiting_for_user" | "waiting_for_confirmation" | "completed" | "failed" | "cancelled";
  questions: AgentCaptureQuestion[];
  proposal: AgentCaptureProposalView | null;
  result: AgentCaptureResult | null;
  error: { code?: string; message?: string } | null;
}

export interface PairingTokenResult {
  token: string;
  expires_at: string;
  pairing_url_hint?: string;
}

export interface AiSelectionSettingsInput {
  provider: string;
  model: string;
  mode: "auto" | "manual";
  overrides?: {
    temperature?: number;
    max_output_tokens?: number;
    thinking_level?: "off" | "low" | "medium" | "high";
  };
}

export interface AvailabilityProfileInput {
  timezone?: string;
  sleep_start?: string;
  sleep_end?: string;
  focus_start?: string | null;
  focus_end?: string | null;
  preferred_session_minutes?: number | null;
  preferred_break_minutes?: number | null;
}

export interface AgentCaptureEscalation {
  assistant_session_id: string;
  title?: string;
  proposal_ids?: string[];
  pending_tool_call_id?: string | null;
}

export const api = {
  // Auth & Session
  async getAuthStatus(signal?: AbortSignal): Promise<AuthStatusResponse> {
    return request<AuthStatusResponse>({
      method: "GET",
      path: "/auth/status",
      authenticated: false,
      silentAuth: true,
      signal
    });
  },

  async register(payload: RegisterPayload, idempotencyKey?: string): Promise<SessionResponse> {
    const res = await request<SessionResponse>({
      method: "POST",
      path: "/auth/register",
      body: payload,
      idempotencyKey,
      authenticated: false
    });
    setAuthToken(res.token);
    return res;
  },

  async login(payload: LoginPayload, idempotencyKey?: string): Promise<SessionResponse> {
    const res = await request<SessionResponse>({
      method: "POST",
      path: "/auth/sessions",
      body: payload,
      idempotencyKey,
      authenticated: false
    });
    setAuthToken(res.token);
    return res;
  },

  async logout(): Promise<void> {
    await request<void>({
      method: "DELETE",
      path: "/auth/sessions/current"
    });
  },

  async changePin(currentPin: string, newPin: string, idempotencyKey?: string): Promise<void> {
    await request<void>({
      method: "POST",
      path: "/auth/change-pin",
      body: { current_pin: currentPin, new_pin: newPin },
      idempotencyKey
    });
  },

  async resetAccount(
    pin: string,
    confirmationText: string,
    idempotencyKey?: string
  ): Promise<{ reset: true }> {
    const res = await request<{ reset: true }>({
      method: "POST",
      path: "/auth/reset-account",
      body: { pin, confirmation_text: confirmationText },
      idempotencyKey
    });
    clearAuthToken();
    return res;
  },

  async createPairingToken(): Promise<PairingTokenResult> {
    return request<PairingTokenResult>({
      method: "POST",
      path: "/auth/pairing-tokens"
    });
  },

  // Bootstrap & Onboarding
  async getBootstrap(signal?: AbortSignal, options?: { silentAuth?: boolean }): Promise<Bootstrap> {
    return request<Bootstrap>({
      method: "GET",
      path: "/bootstrap",
      silentAuth: options?.silentAuth ?? false,
      signal
    });
  },

  async completeOnboarding(accountVersion: number, idempotencyKey?: string): Promise<Account> {
    const res = await request<Account | { account: Account }>({
      method: "POST",
      path: "/onboarding/complete",
      body: {},
      ifMatch: formatIfMatch(accountVersion),
      idempotencyKey
    });
    return "account" in res ? res.account : res;
  },

  async restartOnboarding(accountVersion: number, idempotencyKey?: string): Promise<Account> {
    const res = await request<Account | { account: Account }>({
      method: "POST",
      path: "/onboarding/restart",
      body: {},
      ifMatch: formatIfMatch(accountVersion),
      idempotencyKey
    });
    return "account" in res ? res.account : res;
  },

  // Tags
  async listTags(signal?: AbortSignal): Promise<TagsListResponse> {
    return request<TagsListResponse>({
      method: "GET",
      path: "/tags",
      signal
    });
  },

  // Task Drafts & Tasks
  async listTaskDrafts(params?: {
    status?: TaskDraftStatus;
    limit?: number;
    cursor?: string;
  }): Promise<CursorPage<TaskDraft>> {
    const data = await request<CursorPage<TaskDraft> | TaskDraft[]>({
      method: "GET",
      path: `/task-drafts${buildQuery({
        status: params?.status,
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    });
    return normalizeCursorPage(data);
  },

  async createTaskDraft(
    payload: CreateTaskDraftPayload,
    idempotencyKey?: string
  ): Promise<TaskDraft> {
    const draft = await request<TaskDraft>({
      method: "POST",
      path: "/task-drafts",
      body: payload,
      idempotencyKey
    });
    return draft;
  },

  async getTaskDraft(id: string): Promise<TaskDraft> {
    return request<TaskDraft>({
      method: "GET",
      path: `/task-drafts/${encodeURIComponent(id)}`
    });
  },

  async updateTaskDraft(
    id: string,
    version: number,
    payload: UpdateTaskDraftPayload
  ): Promise<TaskDraft> {
    return request<TaskDraft>({
      method: "PATCH",
      path: `/task-drafts/${encodeURIComponent(id)}`,
      body: payload,
      ifMatch: formatIfMatch(version)
    });
  },

  async stageTaskDraft(id: string, version: number, idempotencyKey?: string): Promise<Task> {
    const res = await request<Task | { task: Task }>({
      method: "POST",
      path: `/task-drafts/${encodeURIComponent(id)}/stage`,
      body: {},
      ifMatch: formatIfMatch(version),
      idempotencyKey
    });
    return "task" in res ? res.task : res;
  },

  async listTasks(params?: {
    tag?: string;
    status?: TaskStatus;
    deadline_from?: string;
    deadline_to?: string;
    sort?: "created" | "schedule";
    limit?: number;
    cursor?: string;
  }): Promise<CursorPage<Task>> {
    const data = await request<CursorPage<Task> | Task[]>({
      method: "GET",
      path: `/tasks${buildQuery({
        tag: params?.tag,
        status: params?.status,
        deadline_from: params?.deadline_from,
        deadline_to: params?.deadline_to,
        sort: params?.sort,
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    });
    return normalizeCursorPage(data);
  },

  async updateTask(id: string, version: number, payload: UpdateTaskPayload): Promise<Task> {
    return request<Task>({
      method: "PATCH",
      path: `/tasks/${encodeURIComponent(id)}`,
      body: payload,
      ifMatch: formatIfMatch(version)
    });
  },

  async archiveTask(id: string, version: number): Promise<Task> {
    return request<Task>({
      method: "POST",
      path: `/tasks/${encodeURIComponent(id)}/archive`,
      body: {},
      ifMatch: formatIfMatch(version)
    });
  },

  async completeTask(id: string, version: number): Promise<Task> {
    return request<Task>({
      method: "POST",
      path: `/tasks/${encodeURIComponent(id)}/complete`,
      body: {},
      ifMatch: formatIfMatch(version)
    });
  },

  async getAvailability(): Promise<Availability | null> {
    try {
      const res = await request<Availability | null>({
        method: "GET",
        path: "/availability"
      });
      return res ?? null;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return null;
      }
      throw err;
    }
  },

  async saveAvailability(
    payload: SaveAvailabilityPayload,
    currentVersion?: number
  ): Promise<Availability> {
    return request<Availability>({
      method: "PUT",
      path: "/availability",
      body: payload,
      ifMatch: currentVersion !== undefined ? formatIfMatch(currentVersion) : undefined,
      ifNoneMatch: currentVersion === undefined ? "*" : undefined
    });
  },

  /**
   * Merges a partial profile update over the stored availability and saves it
   * with optimistic concurrency, so callers never need to know the version.
   */
  async updateAvailabilityProfile(input: AvailabilityProfileInput): Promise<Availability> {
    const current = await api.getAvailability();
    const body = {
      timezone: input.timezone ?? current?.timezone ?? "Asia/Jakarta",
      sleep_start: input.sleep_start ?? current?.sleep_start ?? "22:00",
      sleep_end: input.sleep_end ?? current?.sleep_end ?? "06:00",
      quiet_hours_start: current?.quiet_hours_start ?? "21:00",
      quiet_hours_end: current?.quiet_hours_end ?? "07:00",
      weekly_windows: current?.weekly_windows ?? [],
      focus_start: input.focus_start !== undefined ? input.focus_start : current?.focus_start,
      focus_end: input.focus_end !== undefined ? input.focus_end : current?.focus_end,
      preferred_session_minutes:
        input.preferred_session_minutes !== undefined
          ? input.preferred_session_minutes
          : current?.preferred_session_minutes,
      preferred_break_minutes:
        input.preferred_break_minutes !== undefined
          ? input.preferred_break_minutes
          : current?.preferred_break_minutes
    };
    return request<Availability>({
      method: "PUT",
      path: "/availability",
      body,
      ifMatch: current ? formatIfMatch(current.version) : undefined,
      ifNoneMatch: current ? undefined : "*"
    });
  },

  // Commitments
  async listCommitments(params?: {
    status?: "active" | "cancelled";
    limit?: number;
    cursor?: string;
  }): Promise<CursorPage<Commitment>> {
    const data = await request<CursorPage<Commitment> | Commitment[]>({
      method: "GET",
      path: `/commitments${buildQuery({
        status: params?.status,
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    });
    return normalizeCursorPage(data);
  },

  async createCommitment(
    payload: CreateCommitmentPayload,
    idempotencyKey?: string
  ): Promise<Commitment> {
    return request<Commitment>({
      method: "POST",
      path: "/commitments",
      body: payload,
      idempotencyKey
    });
  },

  async updateCommitment(
    id: string,
    version: number,
    payload: UpdateCommitmentPayload
  ): Promise<Commitment> {
    return request<Commitment>({
      method: "PATCH",
      path: `/commitments/${encodeURIComponent(id)}`,
      body: payload,
      ifMatch: formatIfMatch(version)
    });
  },

  async cancelCommitment(
    id: string,
    version: number,
    idempotencyKey?: string
  ): Promise<Commitment> {
    return request<Commitment>({
      method: "POST",
      path: `/commitments/${encodeURIComponent(id)}/cancel`,
      body: {},
      ifMatch: formatIfMatch(version),
      idempotencyKey
    });
  },

  async getToday(timezone?: string, signal?: AbortSignal): Promise<TodayResponse> {
    return request<TodayResponse>({
      method: "GET",
      path: `/today${buildQuery({ timezone })}`,
      signal
    });
  },

  async getCalendar(
    params: {
      start_at: string;
      end_at: string;
      timezone: string;
      view: CalendarView;
    },
    signal?: AbortSignal
  ): Promise<CalendarResponse> {
    return request<CalendarResponse>({
      method: "GET",
      path: `/calendar${buildQuery({
        start_at: params.start_at,
        end_at: params.end_at,
        timezone: params.timezone,
        view: params.view
      })}`,
      signal
    });
  },

  async createPreparationProposal(
    payload: {
      task_id: string;
      source?: PreparationStepSource;
      steps?: Array<{
        title: string;
        description?: string;
        estimated_minutes: number;
        order?: number;
        energy_requirement?: Energy;
      }>;
    },
    idempotencyKey?: string
  ): Promise<PreparationProposal> {
    return request<PreparationProposal>({
      method: "POST",
      path: "/preparation-proposals",
      body: payload,
      idempotencyKey
    });
  },

  async createPlanDraft(
    payload: {
      task_ids: string[];
      preparation_steps?: PlanDraftInputStep[];
      window: PlanningWindow;
      current_energy?: Energy;
      distribution?: PlanDistributionMode;
      session_overrides?: SessionOverride[];
      expected_context_version?: number;
      policy?: Partial<PlannerPolicy>;
      planning_mode?: "auto" | "ai" | "deterministic";
      planning_note?: string;
    },
    idempotencyKey?: string
  ): Promise<PlanDraft> {
    return request<PlanDraft>({
      method: "POST",
      path: "/plans/drafts",
      body: payload,
      idempotencyKey
    });
  },

  async decidePlanDraft(
    draftId: string,
    payload: PlanDecisionRequest,
    idempotencyKey?: string
  ): Promise<PlanDecisionResponse> {
    return request<PlanDecisionResponse>({
      method: "POST",
      path: `/plans/drafts/${encodeURIComponent(draftId)}/decision`,
      body: payload,
      idempotencyKey
    });
  },

  async applyPlanDraft(
    draftId: string,
    payload: ApplyPlanRequest,
    idempotencyKey?: string
  ): Promise<ApplyPlanResponse> {
    return request<ApplyPlanResponse>({
      method: "POST",
      path: `/plans/drafts/${encodeURIComponent(draftId)}/apply`,
      body: payload,
      idempotencyKey
    });
  },

  async listPlanRevisions(params?: {
    status?: "active" | "superseded";
    limit?: number;
    cursor?: string;
  }): Promise<CursorPage<PlanRevision>> {
    const data = await request<CursorPage<PlanRevision> | PlanRevision[]>({
      method: "GET",
      path: `/plan-revisions${buildQuery({
        status: params?.status,
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    });
    return normalizeCursorPage(data);
  },

  async createReplan(
    payload: {
      reason: string;
      task_ids?: string[];
      window: PlanningWindow;
      distribution?: PlanDistributionMode;
      session_overrides?: SessionOverride[];
      expected_context_version?: number;
    },
    idempotencyKey?: string
  ): Promise<PlanDraft> {
    return request<PlanDraft>({
      method: "POST",
      path: "/replans",
      body: payload,
      idempotencyKey
    });
  },

  async startFocusSession(
    payload: StartFocusSessionRequest,
    idempotencyKey?: string
  ): Promise<FocusSession> {
    return request<FocusSession>({
      method: "POST",
      path: "/focus-sessions",
      body: payload,
      idempotencyKey
    });
  },

  async finishFocusSession(
    focusSessionId: string,
    version: number,
    payload: FinishFocusSessionRequest,
    idempotencyKey?: string
  ): Promise<FinishFocusSessionResponse> {
    return request<FinishFocusSessionResponse>({
      method: "POST",
      path: `/focus-sessions/${encodeURIComponent(focusSessionId)}/finish`,
      body: payload,
      ifMatch: formatIfMatch(version),
      idempotencyKey
    });
  },

  async cancelFocusSession(
    focusSessionId: string,
    version: number,
    idempotencyKey?: string
  ): Promise<FocusSession> {
    return request<FocusSession>({
      method: "POST",
      path: `/focus-sessions/${encodeURIComponent(focusSessionId)}/cancel`,
      body: {},
      ifMatch: formatIfMatch(version),
      idempotencyKey
    });
  },

  async snoozeReminder(
    reminderId: string,
    minutes: number,
    version: number
  ): Promise<void> {
    await request({
      method: "POST",
      path: `/reminders/${encodeURIComponent(reminderId)}/snooze`,
      body: { minutes },
      ifMatch: formatIfMatch(version)
    });
  },

  async dismissReminder(reminderId: string, version: number): Promise<void> {
    await request({
      method: "POST",
      path: `/reminders/${encodeURIComponent(reminderId)}/dismiss`,
      body: {},
      ifMatch: formatIfMatch(version)
    });
  },

  // AI-first capture session: questions and confirmations are popups; writes happen through the agent.
  async createAgentCaptureSession(
    payload: { text: string; timezone: string },
    idempotencyKey?: string,
    signal?: AbortSignal,
    onStream?: (event: AssistantStreamEvent) => void
  ): Promise<AgentCaptureSessionResponse> {
    const wantsStream = Boolean(onStream);
    return request<AgentCaptureSessionResponse>({
      method: "POST",
      path: `/agent/capture-sessions${wantsStream ? "?stream=true" : ""}`,
      body: payload,
      idempotencyKey,
      signal,
      stream: wantsStream,
      onStream
    });
  },

  async answerAgentCaptureSession(
    sessionId: string,
    answers: Record<string, string>,
    idempotencyKey?: string,
    signal?: AbortSignal,
    onStream?: (event: AssistantStreamEvent) => void
  ): Promise<AgentCaptureSessionResponse> {
    const wantsStream = Boolean(onStream);
    return request<AgentCaptureSessionResponse>({
      method: "POST",
      path: `/agent/capture-sessions/${encodeURIComponent(sessionId)}/answers${wantsStream ? "?stream=true" : ""}`,
      body: { answers },
      idempotencyKey,
      signal,
      stream: wantsStream,
      onStream
    });
  },

  async confirmAgentCaptureSession(
    sessionId: string,
    approved: boolean,
    idempotencyKey?: string,
    signal?: AbortSignal,
    onStream?: (event: AssistantStreamEvent) => void
  ): Promise<AgentCaptureSessionResponse> {
    const wantsStream = Boolean(onStream);
    return request<AgentCaptureSessionResponse>({
      method: "POST",
      path: `/agent/capture-sessions/${encodeURIComponent(sessionId)}/confirm${wantsStream ? "?stream=true" : ""}`,
      body: { approved },
      idempotencyKey,
      signal,
      stream: wantsStream,
      onStream
    });
  },

  async reviseAgentCapture(
    sessionId: string,
    instruction: string,
    idempotencyKey?: string,
    signal?: AbortSignal,
    onStream?: (event: AssistantStreamEvent) => void
  ): Promise<AgentCaptureSessionResponse> {
    const wantsStream = Boolean(onStream);
    return request<AgentCaptureSessionResponse>({
      method: "POST",
      path: `/agent/capture-sessions/${encodeURIComponent(sessionId)}/revise${wantsStream ? "?stream=true" : ""}`,
      body: { instruction },
      idempotencyKey,
      signal,
      stream: wantsStream,
      onStream
    });
  },

  async escalateAgentCapture(
    sessionId: string,
    signal?: AbortSignal
  ): Promise<AgentCaptureEscalation> {
    return request<AgentCaptureEscalation>({
      method: "POST",
      path: `/agent/capture-sessions/${encodeURIComponent(sessionId)}/escalate`,
      body: {},
      signal
    });
  },


  async getAiStatus(signal?: AbortSignal): Promise<AiStatusResponse> {
    return request<AiStatusResponse>({
      method: "GET",
      path: "/ai/status",
      signal
    });
  },

  async listAiProviders(signal?: AbortSignal): Promise<AiProvidersResponse> {
    return request<AiProvidersResponse>({
      method: "GET",
      path: "/ai/providers",
      signal
    });
  },

  async listAiModels(
    provider: string,
    refresh?: boolean | AbortSignal,
    signal?: AbortSignal
  ): Promise<AiModelsResult> {
    const refreshFlag = refresh === true;
    const effectiveSignal = signal ?? (refresh && typeof refresh === "object" ? refresh : undefined);
    return request<AiModelsResult>({
      method: "GET",
      path: `/ai/models${buildQuery({ provider, refresh: refreshFlag ? "true" : undefined })}`,
      signal: effectiveSignal
    });
  },

  async testAiConnection(
    payload: AiConnectionTestRequest,
    idempotencyKey?: string
  ): Promise<AiConnectionTestResult> {
    return request<AiConnectionTestResult>({
      method: "POST",
      path: "/ai/test-connection",
      body: payload,
      idempotencyKey
    });
  },

  async testConnection(
    payload: AiConnectionTestRequest,
    idempotencyKey?: string
  ): Promise<AiConnectionTestResult> {
    return api.testAiConnection(payload, idempotencyKey);
  },

  async saveAiSelection(payload: AiSelection, idempotencyKey?: string): Promise<AiSelection> {
    return request<AiSelection>({
      method: "PUT",
      path: "/ai/selection",
      body: payload,
      idempotencyKey
    });
  },

  async updateAiSelectionSettings(input: AiSelectionSettingsInput): Promise<AiSelection> {
    return request<AiSelection>({
      method: "PUT",
      path: "/ai/selection",
      body: input
    });
  },

  async putAiCredential(
    provider: string,
    input: PutAiCredentialInput,
    idempotencyKey?: string
  ): Promise<AiCredentialStatusResult> {
    return request<AiCredentialStatusResult>({
      method: "PUT",
      path: `/ai/credentials/${encodeURIComponent(provider)}`,
      body: input,
      idempotencyKey
    });
  },

  async saveAiCredential(
    provider: string,
    payload: PutAiCredentialRequest,
    idempotencyKey?: string
  ): Promise<AiCredentialStatusResult> {
    return request<AiCredentialStatusResult>({
      method: "PUT",
      path: `/ai/credentials/${encodeURIComponent(provider)}`,
      body: payload,
      idempotencyKey
    });
  },

  async deleteAiCredential(
    provider: string,
    idempotencyKey?: string
  ): Promise<DeleteAiCredentialResponse> {
    return request<DeleteAiCredentialResponse>({
      method: "DELETE",
      path: `/ai/credentials/${encodeURIComponent(provider)}`,
      idempotencyKey: idempotencyKey ?? generateId("idem")
    });
  },

  async listAssistantSessions(signal?: AbortSignal): Promise<AssistantSessionListResponse> {
    return request<AssistantSessionListResponse>({
      method: "GET",
      path: "/assistant/sessions",
      signal
    });
  },

  async createAssistantSession(
    payload: CreateAssistantSessionRequest = {},
    idempotencyKey?: string
  ): Promise<AssistantSessionSummary> {
    return request<AssistantSessionSummary>({
      method: "POST",
      path: "/assistant/sessions",
      body: payload,
      idempotencyKey
    });
  },

  async getAssistantSession(
    sessionId: string,
    signal?: AbortSignal
  ): Promise<AssistantSessionDetail> {
    return request<AssistantSessionDetail>({
      method: "GET",
      path: `/assistant/sessions/${encodeURIComponent(sessionId)}`,
      signal
    });
  },

  async deleteAssistantSession(
    sessionId: string,
    idempotencyKey?: string
  ): Promise<void> {
    await request<void>({
      method: "DELETE",
      path: `/assistant/sessions/${encodeURIComponent(sessionId)}`,
      idempotencyKey
    });
  },

  async exportAssistantSession(
    sessionId: string,
    signal?: AbortSignal
  ): Promise<AssistantSessionExport> {
    return request<AssistantSessionExport>({
      method: "GET",
      path: `/assistant/sessions/${encodeURIComponent(sessionId)}/export`,
      signal
    });
  },

  async sendAssistantMessage(
    sessionId: string,
    payload: SendAssistantMessagePayload,
    signal?: AbortSignal,
    onActivity?: (activity: CaptureActivity) => void,
    onStream?: (event: AssistantStreamEvent) => void
  ): Promise<SendAssistantMessageResponse> {
    const wantsStream = Boolean(onActivity || onStream);
    return request<SendAssistantMessageResponse>({
      method: "POST",
      path: `/assistant/sessions/${encodeURIComponent(sessionId)}/messages${wantsStream ? "?stream=true" : ""}`,
      body: payload,
      signal,
      stream: wantsStream,
      onActivity,
      onStream
    });
  },

  /**
   * Answers a Chat `ask_user` turn. The harness resumes from the next user
   * message, so answers are joined into one message in question order.
   */
  async resumeAssistantAskUser(
    sessionId: string,
    answers: Record<string, string>,
    options: {
      timezone?: string;
      questions?: AskUserQuestion[];
      signal?: AbortSignal;
      onActivity?: (activity: CaptureActivity) => void;
      onStream?: (event: AssistantStreamEvent) => void;
    } = {}
  ): Promise<SendAssistantMessageResponse> {
    const content =
      Object.entries(answers)
        .map(([questionId, value]) => {
          const answer = value.trim();
          if (answer.length === 0) return null;
          const question = options.questions?.find((item) => item.id === questionId);
          return question ? `${question.prompt} ${answer}` : answer;
        })
        .filter((line): line is string => line !== null)
        .join("\n") || "Lanjutkan.";
    const timezone =
      options.timezone ??
      (typeof Intl !== "undefined"
        ? Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Jakarta"
        : "Asia/Jakarta");
    const wantsStream = Boolean(options.onActivity || options.onStream);
    return request<SendAssistantMessageResponse>({
      method: "POST",
      path: `/assistant/sessions/${encodeURIComponent(sessionId)}/messages${wantsStream ? "?stream=true" : ""}`,
      body: { content, timezone },
      signal: options.signal,
      stream: wantsStream,
      onActivity: options.onActivity,
      onStream: options.onStream
    });
  },

  async approveAssistantProposal(
    proposalId: string,
    payload: ApproveAssistantProposalRequest,
    idempotencyKey?: string
  ): Promise<ApproveAssistantProposalResponse> {
    return request<ApproveAssistantProposalResponse>({
      method: "POST",
      path: `/assistant/proposals/${encodeURIComponent(proposalId)}/approve`,
      body: payload,
      idempotencyKey
    });
  },

  async undoAssistantProposal(
    proposalId: string,
    idempotencyKey?: string
  ): Promise<UndoAssistantProposalResponse> {
    return request<UndoAssistantProposalResponse>({
      method: "POST",
      path: `/assistant/proposals/${encodeURIComponent(proposalId)}/undo`,
      body: {},
      idempotencyKey
    });
  },

  async reviseAssistantProposal(
    proposalId: string,
    payload: ReviseAssistantProposalRequest,
    idempotencyKey?: string
  ): Promise<ReviseAssistantProposalResponse> {
    return request<ReviseAssistantProposalResponse>({
      method: "POST",
      path: `/assistant/proposals/${encodeURIComponent(proposalId)}/revise`,
      body: payload,
      idempotencyKey
    });
  },

  async rejectAssistantProposal(
    proposalId: string,
    idempotencyKey?: string
  ): Promise<RejectAssistantProposalResponse> {
    return request<RejectAssistantProposalResponse>({
      method: "POST",
      path: `/assistant/proposals/${encodeURIComponent(proposalId)}/reject`,
      body: {},
      idempotencyKey
    });
  }
};

// Standalone contract exports: feature screens import these directly so the
// six-entry surface stays stable while the `api` object keeps its methods.
export function createPairingToken(): Promise<PairingTokenResult> {
  return api.createPairingToken();
}

export function updateAiSelectionSettings(
  input: AiSelectionSettingsInput
): Promise<AiSelection> {
  return api.updateAiSelectionSettings(input);
}

export function updateAvailabilityProfile(
  input: AvailabilityProfileInput
): Promise<Availability> {
  return api.updateAvailabilityProfile(input);
}

export function reviseAgentCapture(
  sessionId: string,
  instruction: string,
  signal?: AbortSignal
): Promise<AgentCaptureSessionResponse> {
  return api.reviseAgentCapture(sessionId, instruction, undefined, signal);
}

export function escalateAgentCapture(
  sessionId: string,
  signal?: AbortSignal
): Promise<AgentCaptureEscalation> {
  return api.escalateAgentCapture(sessionId, signal);
}

export function resumeAssistantAskUser(
  sessionId: string,
  answers: Record<string, string>,
  options?: Parameters<typeof api.resumeAssistantAskUser>[2]
): Promise<SendAssistantMessageResponse> {
  return api.resumeAssistantAskUser(sessionId, answers, options);
}

export function putAiCredential(
  provider: string,
  input: PutAiCredentialInput,
  idempotencyKey?: string
): Promise<AiCredentialStatusResult> {
  return api.putAiCredential(provider, input, idempotencyKey);
}
