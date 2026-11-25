import type {
  AreaType,
  Energy,
  ErrorCode,
  ErrorEnvelope,
  Priority,
  TaskDraftStatus,
  TaskStatus
} from "@malamin/core";
import { errorEnvelopeSchema } from "@malamin/core";
import type { components } from "./generated/schema";

type ApiSchemas = components["schemas"];
type Account = ApiSchemas["Account"];
type Area = ApiSchemas["Area"];
type Availability = ApiSchemas["Availability"];
type Bootstrap = ApiSchemas["Bootstrap"];
type Commitment = ApiSchemas["Commitment"];
type SessionResponse = ApiSchemas["SessionResponse"];
type Task = ApiSchemas["Task"];
type TaskDraft = ApiSchemas["TaskDraft"];
type TimeResolution = ApiSchemas["TimeResolution"];

export const API_BASE_PATH = "/v1";

export interface CursorPage<T> {
  items: T[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface RegisterPayload {
  display_name: string;
  timezone: string;
  pin: string;
}

export interface LoginPayload {
  display_name: string;
  pin: string;
}

export interface CreateAreaPayload {
  type: AreaType;
  display_name: string;
  planning_defaults?: {
    default_session_minutes: number;
    break_minutes: number;
  };
}

export interface UpdateAreaPayload {
  type?: AreaType;
  display_name?: string;
  planning_defaults?: {
    default_session_minutes: number;
    break_minutes: number;
  };
}

export interface CreateTaskDraftPayload {
  title: string;
  area_id?: string | null;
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
  area_id?: string | null;
  deadline?: string | null;
  estimate_minutes?: number | null;
  progress?: number;
  priority?: Priority;
  energy_requirement?: Energy;
  commitment_id?: string | null;
  notes?: string;
  status?: TaskDraftStatus;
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

export interface TimeResolutionPayload {
  expression?: string;
  start_at?: string;
  end_at?: string;
  now?: string;
  timezone: string;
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

// In-memory only session token & ETag cache. Never persisted to localStorage/sessionStorage.
let memoryToken: string | null = null;
const etagCache = new Map<string, string>();
let sessionExpiredListener: ((error: ApiError) => void) | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
  if (!token) {
    etagCache.clear();
  }
}

export function hasAuthToken(): boolean {
  return memoryToken !== null && memoryToken.length > 0;
}

export function clearAuthToken(): void {
  memoryToken = null;
  etagCache.clear();
}

export function onSessionExpired(listener: ((error: ApiError) => void) | null): void {
  sessionExpiredListener = listener;
}

function formatIfMatch(resourceKey: string | undefined, version: number): string {
  if (resourceKey) {
    const cached = etagCache.get(resourceKey);
    if (cached) return cached;
  }
  return `"${version}"`;
}

function rememberEtag(resourceKey: string | undefined, response: Response): void {
  if (!resourceKey) return;
  const etag = response.headers.get("etag");
  if (etag) {
    etagCache.set(resourceKey, etag);
  }
}

interface RequestOptions {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
  body?: unknown;
  idempotencyKey?: string;
  ifMatch?: string;
  ifNoneMatch?: string;
  resourceKey?: string;
  cacheResponseEtag?: boolean;
  authenticated?: boolean;
  signal?: AbortSignal;
}

async function request<T>(options: RequestOptions): Promise<T> {
  const {
    method,
    path,
    body,
    idempotencyKey,
    ifMatch,
    ifNoneMatch,
    resourceKey,
    cacheResponseEtag = true,
    authenticated = true,
    signal
  } = options;

  const requestId = generateId("req");
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Request-Id": requestId
  };

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (authenticated && memoryToken) {
    headers["Authorization"] = `Bearer ${memoryToken}`;
  }

  if (method === "POST" || method === "PATCH" || method === "PUT") {
    headers["Idempotency-Key"] = idempotencyKey ?? generateId("idem");
  }

  if (ifMatch) {
    headers["If-Match"] = ifMatch;
  }

  if (ifNoneMatch) {
    headers["If-None-Match"] = ifNoneMatch;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_PATH}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal
    });
  } catch (err) {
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
      const result = errorEnvelopeSchema.safeParse(json);
      if (result.success) {
        parsedEnvelope = result.data;
      }
    } catch {
      // Fall through to synthesized structured error below.
    }

    const fallbackCode: ErrorCode =
      response.status === 401
        ? "SESSION_EXPIRED"
        : response.status === 404
          ? "NOT_FOUND"
          : response.status === 412
            ? "SYNC_CONFLICT"
            : response.status === 422
              ? "VALIDATION_FAILED"
              : response.status === 429
                ? "RATE_LIMITED"
                : "INTERNAL_ERROR";

    const apiError = new ApiError({
      status: response.status,
      code: parsedEnvelope?.code ?? fallbackCode,
      message:
        parsedEnvelope?.message ??
        `Permintaan gagal dengan status ${response.status}. Periksa input atau muat ulang halaman.`,
      retryable: parsedEnvelope?.retryable ?? response.status >= 500,
      details: parsedEnvelope?.details ?? {},
      requestId: parsedEnvelope?.requestId ?? responseRequestId
    });

    if (response.status === 412 && resourceKey) {
      etagCache.delete(resourceKey);
    }

    if (
      authenticated &&
      response.status === 401 &&
      (apiError.code === "SESSION_EXPIRED" || apiError.code === "AUTH_REQUIRED")
    ) {
      clearAuthToken();
      sessionExpiredListener?.(apiError);
    }

    throw apiError;
  }

  if (cacheResponseEtag) {
    rememberEtag(resourceKey, response);
  } else if (resourceKey) {
    etagCache.delete(resourceKey);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text) {
    return undefined as T;
  }

  return JSON.parse(text) as T;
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

export const api = {
  // Auth & Session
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
    try {
      await request<void>({
        method: "DELETE",
        path: "/auth/sessions/current"
      });
    } finally {
      clearAuthToken();
    }
  },

  // Bootstrap & Onboarding
  async getBootstrap(signal?: AbortSignal): Promise<Bootstrap> {
    return request<Bootstrap>({
      method: "GET",
      path: "/bootstrap",
      signal
    });
  },

  async completeOnboarding(accountVersion: number, idempotencyKey?: string): Promise<Account> {
    const res = await request<Account | { account: Account }>({
      method: "POST",
      path: "/onboarding/complete",
      body: {},
      ifMatch: formatIfMatch("account", accountVersion),
      resourceKey: "account",
      idempotencyKey
    });
    return "account" in res ? res.account : res;
  },

  async restartOnboarding(accountVersion: number, idempotencyKey?: string): Promise<Account> {
    const res = await request<Account | { account: Account }>({
      method: "POST",
      path: "/onboarding/restart",
      body: {},
      ifMatch: formatIfMatch("account", accountVersion),
      resourceKey: "account",
      idempotencyKey
    });
    return "account" in res ? res.account : res;
  },

  // Areas
  async listAreas(params?: {
    status?: "active" | "archived";
    limit?: number;
    cursor?: string;
  }): Promise<CursorPage<Area>> {
    const data = await request<CursorPage<Area> | Area[]>({
      method: "GET",
      path: `/areas${buildQuery({
        status: params?.status,
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    });
    return normalizeCursorPage(data);
  },

  async createArea(payload: CreateAreaPayload, idempotencyKey?: string): Promise<Area> {
    return request<Area>({
      method: "POST",
      path: "/areas",
      body: payload,
      idempotencyKey
    });
  },

  async updateArea(id: string, version: number, payload: UpdateAreaPayload): Promise<Area> {
    return request<Area>({
      method: "PATCH",
      path: `/areas/${encodeURIComponent(id)}`,
      body: payload,
      ifMatch: formatIfMatch(`area:${id}`, version),
      resourceKey: `area:${id}`
    });
  },

  async archiveArea(id: string, version: number, idempotencyKey?: string): Promise<Area> {
    return request<Area>({
      method: "POST",
      path: `/areas/${encodeURIComponent(id)}/archive`,
      body: {},
      ifMatch: formatIfMatch(`area:${id}`, version),
      resourceKey: `area:${id}`,
      idempotencyKey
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
      path: `/task-drafts/${encodeURIComponent(id)}`,
      resourceKey: `draft:${id}`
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
      ifMatch: formatIfMatch(`draft:${id}`, version),
      resourceKey: `draft:${id}`
    });
  },

  async stageTaskDraft(id: string, version: number, idempotencyKey?: string): Promise<Task> {
    const res = await request<Task | { task: Task }>({
      method: "POST",
      path: `/task-drafts/${encodeURIComponent(id)}/stage`,
      body: {},
      ifMatch: formatIfMatch(`draft:${id}`, version),
      resourceKey: `draft:${id}`,
      cacheResponseEtag: false,
      idempotencyKey
    });
    return "task" in res ? res.task : res;
  },

  async listTasks(params?: {
    area_id?: string;
    status?: TaskStatus;
    limit?: number;
    cursor?: string;
  }): Promise<CursorPage<Task>> {
    const data = await request<CursorPage<Task> | Task[]>({
      method: "GET",
      path: `/tasks${buildQuery({
        area_id: params?.area_id,
        status: params?.status,
        limit: params?.limit,
        cursor: params?.cursor
      })}`
    });
    return normalizeCursorPage(data);
  },

  async getTask(id: string): Promise<Task> {
    return request<Task>({
      method: "GET",
      path: `/tasks/${encodeURIComponent(id)}`,
      resourceKey: `task:${id}`
    });
  },

  // Availability
  async getAvailability(): Promise<Availability | null> {
    try {
      const res = await request<Availability | null>({
        method: "GET",
        path: "/availability",
        resourceKey: "availability"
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
      ifMatch:
        currentVersion !== undefined ? formatIfMatch("availability", currentVersion) : undefined,
      ifNoneMatch: currentVersion === undefined ? "*" : undefined,
      resourceKey: "availability"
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
      ifMatch: formatIfMatch(`commitment:${id}`, version),
      resourceKey: `commitment:${id}`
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
      ifMatch: formatIfMatch(`commitment:${id}`, version),
      resourceKey: `commitment:${id}`,
      idempotencyKey
    });
  },

  // Time Resolution
  async resolveTime(
    payload: TimeResolutionPayload,
    idempotencyKey?: string
  ): Promise<TimeResolution> {
    return request<TimeResolution>({
      method: "POST",
      path: "/time-resolutions",
      body: payload,
      idempotencyKey
    });
  }
};
