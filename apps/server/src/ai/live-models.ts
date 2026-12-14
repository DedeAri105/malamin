import { createHash } from "node:crypto";
import type { Credential, CredentialStore } from "@earendil-works/pi-ai";
import type { AiModelInfo } from "@malamin/core";
import {
  CREDENTIAL_BASE_URL_ENV_KEY,
  credentialFingerprint,
  getCredentialBaseUrl
} from "./credential-store";
import { redactString } from "./redaction";

export const LIVE_MODELS_TIMEOUT_MS = 8_000;
export const LIVE_MODELS_TTL_MS = 5 * 60_000;

export type LiveModelsResult = {
  provider: string;
  models: AiModelInfo[];
  source: "live" | "fallback";
  fetched_at: string | null;
  warning?: string;
};

type LiveModelsCacheEntry = {
  fingerprint: string;
  fetchedAtMs: number;
  fetched_at: string;
  models: AiModelInfo[];
};

const liveModelsCache = new Map<string, LiveModelsCacheEntry>();

/** Drops cached live model lists (one provider, or all when omitted). */
export function invalidateLiveModelsCache(providerId?: string): void {
  if (providerId === undefined) liveModelsCache.clear();
  else liveModelsCache.delete(providerId);
}

type CredentialStoreWithBaseUrl = CredentialStore & {
  readStoredBaseUrlSync?: (providerId: string) => string | undefined;
  readStoredBaseUrl?: (providerId: string) => Promise<string | undefined>;
};


function stringField(entry: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = entry[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
}

function numberField(entry: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = entry[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  }
  // Some providers nest the context length (OpenRouter `top_provider`).
  const nested: unknown = entry["top_provider"];
  if (typeof nested === "object" && nested !== null && !Array.isArray(nested) && "context_length" in nested) {
    const value: unknown = nested.context_length;
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  }
  const limits: unknown = entry["limits"];
  if (typeof limits === "object" && limits !== null && !Array.isArray(limits) && "max_context_length" in limits) {
    const value: unknown = limits.max_context_length;
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  }
  return undefined;
}

function booleanField(entry: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const value = entry[key];
    if (typeof value === "boolean") return value;
  }
  const capabilities: unknown = entry["capabilities"];
  if (typeof capabilities === "object" && capabilities !== null && !Array.isArray(capabilities) && "reasoning" in capabilities) {
    const value: unknown = capabilities.reasoning;
    if (typeof value === "boolean") return value;
  }
  return undefined;
}

/**
 * Model ids that cannot answer chat prompts (embeddings, rerankers, audio,
 * image generation, moderation, ...). Matched case-insensitively as
 * substrings of the live model id; chat models pass through. Applies only
 * to the live `/models` list — the static catalog fallback is untouched,
 * and custom model ids chosen via PUT /v1/ai/selection are unaffected.
 */
const NON_CHAT_MODEL_ID_PATTERNS = [
  "embedding",
  "embed",
  "rerank",
  "whisper",
  "tts",
  "transcribe",
  "moderation",
  "dall-e",
  "imagen",
  "flux",
  "stable-diffusion"
] as const;

function isNonChatModelId(id: string): boolean {
  const lowered = id.toLowerCase();
  return NON_CHAT_MODEL_ID_PATTERNS.some((pattern) => lowered.includes(pattern));
}

/**
 * Parses the many shapes of provider `/models` responses (`{data: [...]}`
 * OpenAI-style, `{models: [...]}` Google-style, or a bare array) into
 * `AiModelInfo` rows, merging `reasoning`/`contextWindow` from the static
 * catalog when the id matches.
 */
export function parseLiveModelList(
  providerId: string,
  body: unknown,
  staticById: ReadonlyMap<string, AiModelInfo>
): AiModelInfo[] {
  const bodyRecord =
    typeof body === "object" && body !== null && !Array.isArray(body) ? body : undefined;
  const entries: unknown[] = Array.isArray(body)
    ? body
    : bodyRecord !== undefined && "data" in bodyRecord && Array.isArray(bodyRecord.data)
      ? bodyRecord.data
      : bodyRecord !== undefined && "models" in bodyRecord && Array.isArray(bodyRecord.models)
        ? bodyRecord.models
        : [];

  const seen = new Set<string>();
  const models: AiModelInfo[] = [];
  for (const rawEntry of entries) {
    if (typeof rawEntry !== "object" || rawEntry === null || Array.isArray(rawEntry)) continue;
    const entry = rawEntry as Record<string, unknown>;
    const rawId = stringField(entry, "id", "name", "model", "modelId") ?? undefined;
    if (!rawId) continue;
    const id = providerId === "google" ? rawId.replace(/^models\//, "") : rawId;
    if (id.length === 0 || seen.has(id)) continue;
    if (isNonChatModelId(id)) continue;
    seen.add(id);

    const staticModel = staticById.get(id);
    const displayName =
      stringField(entry, "display_name", "displayName") ??
      (providerId !== "google" ? stringField(entry, "name") : undefined) ??
      staticModel?.name ??
      id;
    const parsedContext = numberField(
      entry,
      "context_length",
      "contextWindow",
      "context_window",
      "inputTokenLimit",
      "max_model_len",
      "max_context_length"
    );
    const parsedReasoning = booleanField(
      entry,
      "reasoning",
      "supports_reasoning",
      "reasoning_supported"
    );

    models.push({
      id,
      name: displayName,
      contextWindow: Math.max(
        0,
        Math.round(parsedContext ?? staticModel?.contextWindow ?? 0)
      ),
      reasoning: parsedReasoning ?? staticModel?.reasoning ?? false
    });
  }

  models.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return models;
}

/** Models endpoint for a custom OpenAI-compatible base URL. */
export function customModelsEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  return trimmed.endsWith("/models") ? trimmed : `${trimmed}/models`;
}

/**
 * Resolves the official `/models` endpoint for a curated provider. The
 * opencode-go endpoint derives from the caller-supplied template base URL
 * (its OpenAI-compatible inference base, from the pi-ai catalog data);
 * `custom-openai` derives from the stored `base_url`.
 */
export function resolveLiveModelsEndpoint(
  providerId: string,
  options: { baseUrl?: string; templateBaseUrl?: string } = {}
): string | undefined {
  switch (providerId) {
    case "openai":
      return "https://api.openai.com/v1/models";
    case "anthropic":
      return "https://api.anthropic.com/v1/models";
    case "google":
      return "https://generativelanguage.googleapis.com/v1beta/models";
    case "openrouter":
      return "https://openrouter.ai/api/v1/models";
    case "groq":
      return "https://api.groq.com/openai/v1/models";
    case "deepseek":
      return "https://api.deepseek.com/v1/models";
    case "mistral":
      return "https://api.mistral.ai/v1/models";
    case "xai":
      return "https://api.x.ai/v1/models";
    case "opencode-go": {
      const template = options.templateBaseUrl?.trim();
      if (template) return customModelsEndpoint(template);
      return "https://opencode.ai/inference/go/openai/v1/models";
    }
    case "custom-openai": {
      const baseUrl = options.baseUrl?.trim();
      return baseUrl ? customModelsEndpoint(baseUrl) : undefined;
    }
    default:
      return undefined;
  }
}

function buildLiveFetchRequest(
  providerId: string,
  endpoint: string,
  apiKey: string | undefined
): { url: string; headers: Record<string, string> } {
  const headers: Record<string, string> = { accept: "application/json" };
  let url = endpoint;
  if (apiKey) {
    if (providerId === "anthropic") {
      headers["x-api-key"] = apiKey;
      headers["anthropic-version"] = "2023-06-01";
    } else if (providerId === "google") {
      // Header form is preferred; the `key=` query form is sent too because
      // some Google endpoints/proxies only read that one. Never logged.
      headers["x-goog-api-key"] = apiKey;
      url = `${endpoint}?key=${encodeURIComponent(apiKey)}`;
    } else {
      headers["authorization"] = `Bearer ${apiKey}`;
    }
  }
  return { url, headers };
}

// Extra hygiene on top of `redactString`: drop any `key=...` query value so
// a Google URL can never leak through an error message.
function redactLiveError(message: string, apiKey: string | undefined): string {
  const withSecrets = redactString(message, apiKey ? [apiKey] : []);
  return withSecrets.replace(/([?&]key=)[^&\s"']+/gi, "$1[REDACTED]");
}

async function fetchLiveModels(
  providerId: string,
  endpoint: string,
  apiKey: string | undefined,
  fetchFn: typeof fetch,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<unknown> {
  const { url, headers } = buildLiveFetchRequest(providerId, endpoint, apiKey);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onExternalAbort, { once: true });
  }
  try {
    const response = await fetchFn(url, {
      method: "GET",
      headers,
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`Live model list gagal (${response.status})`);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Live model list gagal")) {
      throw error;
    }
    const detail =
      error instanceof Error ? error.message : "jaringan tidak terjangkau";
    throw new Error(
      redactLiveError(`Live model list gagal: ${detail}`, apiKey).slice(0, 200)
    );
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onExternalAbort);
  }
}

function fallbackResult(
  providerId: string,
  fallbackModels: readonly AiModelInfo[],
  warning?: string
): LiveModelsResult {
  return {
    provider: providerId,
    models: fallbackModels.map((model) => ({ ...model })),
    source: "fallback",
    fetched_at: null,
    ...(warning ? { warning: warning.slice(0, 300) } : {})
  };
}

export type GetLiveModelsDeps = {
  providerId: string;
  credentials: CredentialStore;
  /** Static catalog rows used for metadata merging and as fallback. */
  fallbackModels: readonly AiModelInfo[];
  /** Stored `base_url` for custom-openai (resolved by the caller). */
  customBaseUrl?: string;
  /** Template static-model base URL (opencode-go endpoint derivation). */
  templateBaseUrl?: string;
  refresh?: boolean;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  now?: () => number;
};

/**
 * Returns the provider's model list: live from the provider endpoint when a
 * credential is stored (cached 5 minutes per provider + credential
 * fingerprint; `refresh` bypasses the cache), otherwise the static catalog
 * fallback with a warning. Never throws for provider/network failures.
 */
export async function getLiveModels(deps: GetLiveModelsDeps): Promise<LiveModelsResult> {
  const { providerId } = deps;
  const fallbackModels = deps.fallbackModels;
  const fetchFn = deps.fetchFn ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? LIVE_MODELS_TIMEOUT_MS;
  const now = deps.now ?? Date.now;

  let credential: Credential | undefined;
  try {
    credential = await deps.credentials.read(providerId);
  } catch {
    credential = undefined;
  }

  const apiKey =
    credential?.type === "api_key" &&
    typeof credential.key === "string" &&
    credential.key.trim().length > 0
      ? credential.key
      : undefined;

  let customBaseUrl = deps.customBaseUrl;
  if (providerId === "custom-openai" && customBaseUrl === undefined) {
    customBaseUrl = getCredentialBaseUrl(credential);
    if (customBaseUrl === undefined) {
      const store = deps.credentials as CredentialStoreWithBaseUrl;
      try {
        customBaseUrl =
          store.readStoredBaseUrlSync?.(providerId) ??
          (store.readStoredBaseUrl ? await store.readStoredBaseUrl(providerId) : undefined);
      } catch {
        customBaseUrl = undefined;
      }
    }
    if (customBaseUrl === undefined && credential?.type === "api_key") {
      customBaseUrl = credential.env?.[CREDENTIAL_BASE_URL_ENV_KEY];
    }
  }

  const fingerprint =
    credentialFingerprint(credential) ??
    createHash("sha256")
      .update(`${providerId}\0${apiKey ?? ""}\0${customBaseUrl ?? ""}`, "utf8")
      .digest("hex");

  if (!deps.refresh) {
    const cached = liveModelsCache.get(providerId);
    if (
      cached &&
      cached.fingerprint === fingerprint &&
      now() - cached.fetchedAtMs < LIVE_MODELS_TTL_MS
    ) {
      return {
        provider: providerId,
        models: cached.models.map((model) => ({ ...model })),
        source: "live",
        fetched_at: cached.fetched_at
      };
    }
  }

  if (providerId === "custom-openai") {
    if (!customBaseUrl) {
      return fallbackResult(
        providerId,
        [],
        "Base URL belum disimpan. Simpan base_url Lokal/Custom untuk mengambil daftar model."
      );
    }
  } else if (!apiKey) {
    // No stored key: never fetch unauthenticated; serve the static catalog.
    const hasLiveEndpoint =
      resolveLiveModelsEndpoint(providerId, { templateBaseUrl: deps.templateBaseUrl }) !==
      undefined;
    if (hasLiveEndpoint) {
      return fallbackResult(
        providerId,
        fallbackModels,
        "Kunci provider belum disimpan; menampilkan katalog statis."
      );
    }
    return fallbackResult(providerId, fallbackModels);
  }

  const endpoint = resolveLiveModelsEndpoint(providerId, {
    baseUrl: customBaseUrl,
    templateBaseUrl: deps.templateBaseUrl
  });
  if (!endpoint) {
    return fallbackResult(providerId, fallbackModels);
  }

  try {
    const body = await fetchLiveModels(
      providerId,
      endpoint,
      apiKey,
      fetchFn,
      timeoutMs,
      deps.signal
    );
    const staticById = new Map(fallbackModels.map((model) => [model.id, model]));
    const models = parseLiveModelList(providerId, body, staticById);
    if (models.length === 0) {
      return fallbackResult(
        providerId,
        fallbackModels,
        "Provider tidak mengembalikan daftar model; menampilkan katalog statis."
      );
    }
    const fetchedAtMs = now();
    const fetched_at = new Date(fetchedAtMs).toISOString();
    liveModelsCache.set(providerId, {
      fingerprint,
      fetchedAtMs,
      fetched_at,
      models: models.map((model) => ({ ...model }))
    });
    return { provider: providerId, models, source: "live", fetched_at };
  } catch (error) {
    const detail =
      error instanceof Error
        ? redactLiveError(error.message, apiKey)
        : "gagal mengambil daftar model";
    return fallbackResult(
      providerId,
      fallbackModels,
      `Daftar model live tidak tersedia (${detail}); menampilkan katalog statis.`
    );
  }
}

