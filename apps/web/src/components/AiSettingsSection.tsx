import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type {
  AiConnectionTestResponse,
  AiModelInfo,
  AiParameterOverrides,
  AiProviderCredentialStatus,
  AiSelection
} from "@malamin/core";
import { api, ApiError, updateAiSelectionSettings } from "../api/client";
import { CheckCircleIcon, ClockIcon, SearchIcon, ShieldIcon, TrashIcon } from "./Icons";
import { ModelSelect } from "./ModelSelect";
import {
  Button,
  ConfirmDialog,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  LoadingSkeleton,
  StatusPill,
  SuccessBanner,
  type PillTone
} from "./ui";

// Same single-highlight treatment as ModelSelect's trigger: strip
// `focus:border-primary` from INPUT_CLASSES so the global `:focus-visible`
// outline (styles.css) is the only focus highlight on this section's
// fields — no stacked second border under the outline.
const FIELD_CLASSES = INPUT_CLASSES.split(" ")
  .filter((cls) => cls !== "" && cls !== "focus:border-primary")
  .join(" ");

/** Curated public providers in display order (OpenCode Go first, custom last). */
export const CURATED_PROVIDER_ORDER = [
  "opencode-go",
  "openai",
  "anthropic",
  "google",
  "openrouter",
  "groq",
  "deepseek",
  "mistral",
  "xai",
  "custom-openai"
] as const;

const POPULAR_PROVIDER_ORDER = CURATED_PROVIDER_ORDER;

const PROVIDER_LABELS: Record<string, string> = {
  "opencode-go": "OpenCode Go",
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  openrouter: "OpenRouter",
  groq: "Groq",
  deepseek: "DeepSeek",
  mistral: "Mistral AI",
  xai: "xAI",
  "custom-openai": "Lokal / Custom OpenAI-Compatible",
  "github-copilot": "GitHub Copilot",
  cerebras: "Cerebras"
};

export interface ResolvedAiParameters {
  maxTokens: number;
  temperature?: number;
  thinkingLevel: "off" | "low" | "medium" | "high";
  contextProfile: "compact" | "standard";
}

export interface AiPolicyState {
  mode: "auto" | "manual";
  overrides: AiParameterOverrides;
  resolvedDefaults: Partial<Record<"quick" | "chat", ResolvedAiParameters>> | null;
  reasoning: boolean;
  contextWindow?: number;
}

type AiSelectionExtras = AiSelection & { reasoning?: boolean; contextWindow?: number };

interface AiStatusExtras {
  mode?: "auto" | "manual";
  overrides?: AiParameterOverrides;
  selection?: AiSelectionExtras | null;
  resolved_defaults?: Partial<Record<"quick" | "chat", ResolvedAiParameters>>;
}

const EMPTY_AI_POLICY: AiPolicyState = {
  mode: "auto",
  overrides: {},
  resolvedDefaults: null,
  reasoning: false
};

/** Reads the policy fields the AI status endpoint adds on top of the contract schema. */
export function readAiStatusPolicy(status: unknown): AiPolicyState {
  const value = (status ?? {}) as AiStatusExtras;
  const selection = value.selection ?? null;
  return {
    mode: value.mode ?? selection?.mode ?? "auto",
    overrides: value.overrides ?? selection?.overrides ?? {},
    resolvedDefaults: value.resolved_defaults ?? null,
    reasoning: Boolean(selection?.reasoning),
    contextWindow: selection?.contextWindow
  };
}

export function formatContextWindow(tokens?: number): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M token`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K token`;
  return `${tokens} token`;
}

export function normalizeAiOverrides(
  overrides: AiParameterOverrides,
  reasoning: boolean
): AiParameterOverrides {
  const next: AiParameterOverrides = {};
  if (
    !reasoning &&
    typeof overrides.temperature === "number" &&
    Number.isFinite(overrides.temperature)
  ) {
    next.temperature = overrides.temperature;
  }
  if (
    typeof overrides.max_output_tokens === "number" &&
    Number.isFinite(overrides.max_output_tokens)
  ) {
    next.max_output_tokens = Math.round(overrides.max_output_tokens);
  }
  if (overrides.thinking_level) next.thinking_level = overrides.thinking_level;
  return next;
}

export function describeResolvedParameters(params: ResolvedAiParameters): string {
  const parts = [`thinking ${params.thinkingLevel}`, `maks ${params.maxTokens} token`];
  if (params.temperature !== undefined) parts.push(`suhu ${params.temperature}`);
  parts.push(params.contextProfile === "compact" ? "konteks ringkas" : "konteks standar");
  return parts.join(" · ");
}

export function sortProvidersPopularFirst(list: readonly string[]): string[] {
  const rank = new Map<string, number>(
    POPULAR_PROVIDER_ORDER.map((id, index) => [id, index])
  );
  return [...list].sort((a, b) => {
    const rankA = rank.get(a);
    const rankB = rank.get(b);
    if (rankA !== undefined && rankB !== undefined) return rankA - rankB;
    if (rankA !== undefined) return -1;
    if (rankB !== undefined) return 1;
    return a.localeCompare(b);
  });
}

/**
 * Keeps only curated providers the server offers; falls back to the raw
 * server list when it contains none of them (defensive, never expected).
 */
export function curatedProviders(list: readonly string[]): string[] {
  const curated = new Set<string>(CURATED_PROVIDER_ORDER);
  const filtered = list.filter((provider) => curated.has(provider));
  return sortProvidersPopularFirst(filtered.length > 0 ? filtered : [...list]);
}

export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/* ------------------------------------------------------------------ */
/* Verification-aware provider status (3 honest levels)                */
/* ------------------------------------------------------------------ */

export type ProviderCredentialStatusExt = AiProviderCredentialStatus & {
  verification_status?: "untested" | "verified" | "failed" | string;
  verified_at?: string | null;
  last_error_category?: string | null;
  last_latency_ms?: number | null;
  base_url?: string | null;
};

export type ConnectionResultExt = AiConnectionTestResponse & {
  category?: string;
  latency_ms?: number;
  verified?: boolean;
};

export interface ModelsResponseExt {
  provider: string;
  models: AiModelInfo[];
  source?: "live" | "fallback" | string;
  fetched_at?: string;
  warning?: string;
}

function formatTimestamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);
}

/** Three-level honest badge: unconfigured / saved(untested|failed) / verified. */
export function describeProviderVerification(
  status: ProviderCredentialStatusExt | null | undefined
): { label: string; tone: PillTone; detail: string | null } {
  if (!status?.configured) {
    return { label: "Belum dikonfigurasi", tone: "neutral", detail: null };
  }
  const latency =
    typeof status.last_latency_ms === "number" ? `${status.last_latency_ms} ms` : null;
  if (status.verification_status === "verified") {
    const verifiedAt = formatTimestamp(status.verified_at);
    const detail = [verifiedAt ? `Terverifikasi ${verifiedAt}` : null, latency]
      .filter(Boolean)
      .join(" · ");
    return { label: "Terhubung & Terverifikasi", tone: "sage", detail: detail || null };
  }
  if (status.verification_status === "failed") {
    const category = status.last_error_category
      ? CONNECTION_CATEGORY_LABEL[status.last_error_category] ?? status.last_error_category
      : null;
    const detail = [category, latency].filter(Boolean).join(" · ");
    return { label: "Tersimpan · Gagal", tone: "danger", detail: detail || null };
  }
  return { label: "Tersimpan · Belum teruji", tone: "warning", detail: latency };
}

export const CONNECTION_CATEGORY_LABEL: Record<string, string> = {
  auth: "Kunci API ditolak — periksa kembali API key provider ini.",
  model: "Model tidak valid atau tidak tersedia untuk kunci ini — segarkan daftar model atau periksa Model ID Kustom.",
  network: "Provider tidak terjangkau — periksa jaringan, Base URL, atau server lokal MalamIn.",
  rate_limit: "Kuota provider tercapai / rate limit — tunggu sebentar atau periksa kuota di dashboard provider.",
  app_error: "Provider mengalami kesalahan — coba lagi beberapa saat lagi."
};

export function categoryForConnectionResult(result: ConnectionResultExt): string | null {
  if (result.verified || result.status === "connected") return null;
  if (result.category) return result.category;
  switch (result.status) {
    case "auth":
      return "auth";
    case "rate_limited":
      return "rate_limit";
    case "model_access_disabled":
    case "model_unavailable":
      return "model";
    case "timeout":
      return "network";
    default:
      return "app_error";
  }
}

/* ------------------------------------------------------------------ */
/* Client adapters: prefer the Gelombang-2 names, fall back to the    */
/* existing client methods so either side of the rename works.        */
/* ------------------------------------------------------------------ */

type AnyFn = ((...args: Array<unknown>) => unknown) & { length: number };

function clientFn(...names: string[]): { fn: AnyFn; name: string } | null {
  const record = api as unknown as Record<string, unknown>;
  for (const name of names) {
    const value = record[name];
    if (typeof value === "function") return { fn: value as AnyFn, name };
  }
  return null;
}

export async function putCredentialCompat(
  provider: string,
  payload: { api_key?: string; base_url?: string }
): Promise<unknown> {
  const found = clientFn("putAiCredential", "saveAiCredential");
  if (!found) throw new Error("Metode simpan kredensial AI tidak tersedia.");
  return found.fn.call(api, provider, payload);
}

export async function putSelectionCompat(
  payload: Record<string, unknown>
): Promise<AiSelection> {
  const found = clientFn("putAiSelection", "saveAiSelection", "updateAiSelectionSettings");
  if (!found) throw new Error("Metode simpan pilihan model AI tidak tersedia.");
  // A (provider, model, …) shaped client gets positional args; the payload
  // shaped clients (existing and spec) get the single object argument.
  if (found.name === "putAiSelection" && found.fn.length >= 2) {
    return (await found.fn.call(api, payload.provider, payload.model, payload)) as AiSelection;
  }
  return (await found.fn.call(api, payload)) as AiSelection;
}

export async function testConnectionCompat(payload: {
  provider: string;
  model: string;
}): Promise<ConnectionResultExt> {
  const found = clientFn("testConnection", "testAiConnection");
  if (!found) throw new Error("Metode uji koneksi AI tidak tersedia.");
  return (await found.fn.call(api, payload)) as ConnectionResultExt;
}

/** `listAiModels(provider, refresh?)` — second arg is a boolean refresh flag. */
export async function listModelsCompat(
  provider: string,
  refresh = false
): Promise<ModelsResponseExt> {
  const fn = api.listAiModels as unknown as (
    provider: string,
    refresh?: boolean
  ) => Promise<ModelsResponseExt>;
  return fn.call(api, provider, refresh || undefined);
}

const CONNECTION_TONE: Record<AiConnectionTestResponse["status"], PillTone> = {
  connected: "sage",
  rate_limited: "warning",
  auth: "danger",
  model_access_disabled: "danger",
  model_unavailable: "warning",
  timeout: "warning",
  provider_error: "danger"
};

const CONNECTION_LABEL: Record<AiConnectionTestResponse["status"], string> = {
  connected: "Koneksi berhasil",
  rate_limited: "Kuota dibatasi",
  auth: "Kredensial ditolak",
  model_access_disabled: "Akses model dimatikan",
  model_unavailable: "Model tidak tersedia",
  timeout: "Waktu habis",
  provider_error: "Provider gagal"
};

export function AiSettingsSection() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [providers, setProviders] = useState<string[]>([]);
  const [providerQuery, setProviderQuery] = useState("");
  const [configuredProviders, setConfiguredProviders] = useState<ProviderCredentialStatusExt[]>([]);
  const [savedSelection, setSavedSelection] = useState<AiSelection | null>(null);

  const [selectedProvider, setSelectedProvider] = useState("");
  const [selectedModel, setSelectedModel] = useState("");
  const [customModelId, setCustomModelId] = useState("");
  const [models, setModels] = useState<AiModelInfo[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsMeta, setModelsMeta] = useState<{
    source?: string;
    fetchedAt?: string;
    warning?: string;
  }>({});

  // Write-only local state; never persisted to localStorage, URL, or parent state.
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [baseUrlInput, setBaseUrlInput] = useState("");
  const [saveAndTestLoading, setSaveAndTestLoading] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [keySavedProviders, setKeySavedProviders] = useState<string[]>([]);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [deleteTargetProvider, setDeleteTargetProvider] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState(false);
  const [connectionResult, setConnectionResult] = useState<ConnectionResultExt | null>(null);
  const [aiPolicy, setAiPolicy] = useState<AiPolicyState>(EMPTY_AI_POLICY);
  const [advancedOpen, setAdvancedOpen] = useState(true);
  const modelsRequestIdRef = useRef(0);

  const loadModelsForProvider = useCallback(
    async (provider: string, preferredModel?: string, refresh = false) => {
      const requestId = ++modelsRequestIdRef.current;
      if (!provider) {
        setModels([]);
        setModelsMeta({});
        setSelectedModel("");
        return;
      }
      setModelsLoading(true);
      try {
        const res = await listModelsCompat(provider, refresh);
        if (requestId !== modelsRequestIdRef.current) return;
        setModels(res.models);
        setModelsMeta({ source: res.source, fetchedAt: res.fetched_at, warning: res.warning });
        setSelectedModel((prev) => {
          if (preferredModel && res.models.some((m) => m.id === preferredModel)) {
            return preferredModel;
          }
          if (prev && res.models.some((m) => m.id === prev)) {
            return prev;
          }
          return "";
        });
      } catch (err) {
        if (requestId !== modelsRequestIdRef.current) return;
        setError(err instanceof ApiError ? err : "Gagal memuat daftar model AI.");
        setModels([]);
        setModelsMeta({});
      } finally {
        if (requestId === modelsRequestIdRef.current) {
          setModelsLoading(false);
        }
      }
    },
    []
  );

  const loadAiSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [providersRes, statusRes] = await Promise.all([
        api.listAiProviders(),
        api.getAiStatus()
      ]);
      const sortedProviders = curatedProviders(providersRes.providers);
      const configured = statusRes.providers as ProviderCredentialStatusExt[];
      setProviders(sortedProviders);
      setConfiguredProviders(configured);
      setSavedSelection(statusRes.selection);
      setAiPolicy(readAiStatusPolicy(statusRes));

      const initialProvider =
        (statusRes.selection?.provider &&
          sortedProviders.includes(statusRes.selection.provider) &&
          statusRes.selection.provider) ||
        configured.find((item) => item.configured)?.provider ||
        sortedProviders[0] ||
        "";
      setSelectedProvider(initialProvider);
      const initialStatus = configured.find((item) => item.provider === initialProvider);
      setBaseUrlInput(initialStatus?.base_url ?? "");
      if (initialProvider) {
        const preferredInitialModel =
          statusRes.selection && statusRes.selection.provider === initialProvider
            ? statusRes.selection.model
            : undefined;
        await loadModelsForProvider(initialProvider, preferredInitialModel);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal memuat pengaturan AI/BYOK.");
    } finally {
      setLoading(false);
    }
  }, [loadModelsForProvider]);

  useEffect(() => {
    void loadAiSettings();
    return () => {
      setApiKeyInput("");
    };
  }, [loadAiSettings]);

  const statusForProvider = (provider: string) =>
    configuredProviders.find((item) => item.provider === provider) ?? null;

  const handleProviderChange = (nextProvider: string) => {
    setSelectedProvider(nextProvider);
    setApiKeyInput("");
    setBaseUrlInput(statusForProvider(nextProvider)?.base_url ?? "");
    setCustomModelId("");
    setSelectedModel("");
    setConnectionResult(null);
    setSuccess(null);
    setError(null);
    void loadModelsForProvider(
      nextProvider,
      savedSelection?.provider === nextProvider ? savedSelection.model : undefined
    );
  };

  const isCustomProvider = selectedProvider === "custom-openai";
  const selectedStatus = statusForProvider(selectedProvider);
  const selectedConfigured =
    Boolean(selectedStatus?.configured) || keySavedProviders.includes(selectedProvider);
  const selectedBadge = describeProviderVerification(selectedStatus);
  const effectiveModel = customModelId.trim() || selectedModel;
  const selectedModelInfo = models.find((model) => model.id === effectiveModel);
  const modelOptions = models.map((model) => ({
    id: model.id,
    label: model.name ? `${model.name} — ${model.id}` : model.id,
    reasoning: model.reasoning,
    contextWindow: model.contextWindow
  }));
  const reasoningModel = aiPolicy.reasoning || Boolean(selectedModelInfo?.reasoning);
  const contextWindowLabel = formatContextWindow(
    aiPolicy.contextWindow ?? selectedModelInfo?.contextWindow
  );
  const resolvedQuick = aiPolicy.resolvedDefaults?.quick;
  const resolvedChat = aiPolicy.resolvedDefaults?.chat;
  const hasUnsavedModelSelection = Boolean(
    selectedProvider &&
      effectiveModel &&
      (!savedSelection ||
        savedSelection.provider !== selectedProvider ||
        savedSelection.model !== effectiveModel)
  );
  const canSaveAndTest = Boolean(
    selectedProvider && selectedConfigured && effectiveModel && !saveAndTestLoading
  );

  /** Records a credential saved this session so Tahap 3 can enable
      even before the next status refetch reflects it. */
  const markKeySaved = (provider: string, result?: unknown, baseUrl?: string) => {
    setKeySavedProviders((prev) => (prev.includes(provider) ? prev : [...prev, provider]));
    if (result === undefined && baseUrl === undefined) return;
    const ext = (result ?? {}) as Partial<ProviderCredentialStatusExt>;
    setConfiguredProviders((prev) => {
      const existing = prev.find((item) => item.provider === provider);
      const entry = {
        ...(existing ?? {}),
        ...ext,
        provider,
        type: existing?.type ?? ext.type ?? "api_key",
        configured: ext.configured ?? true,
        verification_status:
          ext.verification_status ?? existing?.verification_status ?? "untested",
        base_url: ext.base_url ?? baseUrl ?? existing?.base_url ?? null
      } as ProviderCredentialStatusExt;
      return existing
        ? prev.map((item) => (item.provider === provider ? entry : item))
        : [...prev, entry];
    });
  };

  const handleSaveKeyAndLoadModels = async () => {
    if (!selectedProvider || savingKey || saveAndTestLoading) return;
    const trimmedKey = apiKeyInput.trim();
    const trimmedBaseUrl = baseUrlInput.trim();
    if (isCustomProvider && !trimmedBaseUrl && !selectedStatus?.base_url) {
      setError(
        "Isi Base URL untuk provider Lokal / Custom OpenAI-Compatible. API Key boleh kosong bila provider lokalmu tidak membutuhkannya."
      );
      return;
    }
    if (!isCustomProvider && !trimmedKey && !selectedConfigured) {
      setError("Masukkan API key sebelum menyimpan.");
      return;
    }
    const credentialPayload: { api_key?: string; base_url?: string } = {};
    if (trimmedKey) credentialPayload.api_key = trimmedKey;
    if (isCustomProvider && trimmedBaseUrl) credentialPayload.base_url = trimmedBaseUrl;
    const providerAtStart = selectedProvider;
    const preferredModel = effectiveModel || undefined;
    setSavingKey(true);
    setError(null);
    setSuccess(null);
    setConnectionResult(null);
    try {
      let result: unknown = undefined;
      if (Object.keys(credentialPayload).length > 0 || !selectedConfigured) {
        result = await putCredentialCompat(providerAtStart, credentialPayload);
      }
      markKeySaved(
        providerAtStart,
        result,
        isCustomProvider && trimmedBaseUrl ? trimmedBaseUrl : undefined
      );
      setApiKeyInput("");
      await loadModelsForProvider(providerAtStart, preferredModel, true);
      setSuccess(
        `Kunci ${providerLabel(providerAtStart)} tersimpan — daftar model dimuat ulang. Pilih model pada Tahap 2, lalu klik Simpan & Uji Koneksi.`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan kunci atau memuat daftar model.");
    } finally {
      setSavingKey(false);
    }
  };

  const handleSaveSelectionAndTest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedProvider || saveAndTestLoading) return;
    if (!selectedConfigured) {
      setError("Simpan kunci provider terlebih dahulu pada Tahap 1 (Simpan Kunci & Muat Model).");
      return;
    }
    if (!effectiveModel) {
      setError("Pilih model atau isi Model ID Kustom terlebih dahulu.");
      return;
    }

    const manual = aiPolicy.mode === "manual";
    const overrides = manual
      ? normalizeAiOverrides(aiPolicy.overrides, reasoningModel)
      : undefined;
    setSaveAndTestLoading(true);
    setError(null);
    setSuccess(null);
    setConnectionResult(null);
    try {
      await putSelectionCompat({
        provider: selectedProvider,
        model: effectiveModel,
        mode: aiPolicy.mode,
        ...(overrides ? { overrides } : {})
      });

      const result = await testConnectionCompat({
        provider: selectedProvider,
        model: effectiveModel
      });
      setConnectionResult(result);

      const statusRes = await api.getAiStatus();
      setConfiguredProviders(statusRes.providers as ProviderCredentialStatusExt[]);
      setSavedSelection(statusRes.selection);
      setAiPolicy(readAiStatusPolicy(statusRes));

      const category = categoryForConnectionResult(result);
      if (!category) {
        const latency =
          typeof result.latency_ms === "number" ? ` (${result.latency_ms} ms)` : "";
        setSuccess(
          `Terhubung & Terverifikasi — ${providerLabel(selectedProvider)} / ${effectiveModel} berhasil diuji${latency}.`
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan atau menguji koneksi provider.");
    } finally {
      setSaveAndTestLoading(false);
    }
  };

  const handleSaveAiPolicy = async () => {
    if (!selectedProvider || !effectiveModel || savingPolicy) return;
    const manual = aiPolicy.mode === "manual";
    const overrides = manual
      ? normalizeAiOverrides(aiPolicy.overrides, reasoningModel)
      : undefined;
    setSavingPolicy(true);
    setError(null);
    setSuccess(null);
    try {
      await updateAiSelectionSettings({
        provider: selectedProvider,
        model: effectiveModel,
        mode: aiPolicy.mode,
        ...(overrides ? { overrides } : {})
      });
      setAiPolicy((prev) => ({ ...prev, overrides: overrides ?? {} }));
      setSuccess(
        manual
          ? "Mode manual aktif: override parameter AI disimpan."
          : "Mode auto aktif: parameter mengikuti default aman dari kapabilitas model."
      );
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan parameter AI.");
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleConfirmDeleteKey = async () => {
    if (!deleteTargetProvider || deletingKey) return;
    setDeletingKey(true);
    setError(null);
    setSuccess(null);
    try {
      await api.deleteAiCredential(deleteTargetProvider);
      setDeleteTargetProvider(null);
      setKeySavedProviders((prev) => prev.filter((p) => p !== deleteTargetProvider));
      setApiKeyInput("");
      setConnectionResult(null);
      const statusRes = await api.getAiStatus();
      setConfiguredProviders(statusRes.providers as ProviderCredentialStatusExt[]);
      setAiPolicy(readAiStatusPolicy(statusRes));
      setSavedSelection(statusRes.selection);
      setSuccess(`Kunci API untuk ${providerLabel(deleteTargetProvider)} dihapus dari server lokal.`);
    } catch (err) {
      setDeleteTargetProvider(null);
      setError(err instanceof ApiError ? err : "Gagal menghapus kunci API.");
    } finally {
      setDeletingKey(false);
    }
  };

  const anyConfigured = configuredProviders.some((item) => item.configured);
  const filteredProviders = useMemo(() => {
    const query = providerQuery.trim().toLowerCase();
    if (!query) return providers;
    return providers.filter((provider) =>
      provider.toLowerCase().includes(query) || providerLabel(provider).toLowerCase().includes(query)
    );
  }, [providerQuery, providers]);

  const resultCategory = connectionResult ? categoryForConnectionResult(connectionResult) : null;
  const resultCategoryText = resultCategory
    ? CONNECTION_CATEGORY_LABEL[resultCategory] ?? resultCategory
    : null;

  return (
    <section
      aria-label="Pengaturan AI dan BYOK"
      className="rounded-xl border border-border bg-surface p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-ink">AI &amp; Kunci BYOK (Opsional)</h2>
          <p className="mt-0.5 text-xs leading-5 text-muted">
            Kunci API disimpan terenkripsi di server lokal dan tidak pernah dikirim ulang ke browser.
            Tiga tahap: simpan kunci &amp; muat model, pilih model, lalu simpan &amp; uji koneksi.
          </p>
        </div>
        <StatusPill
          tone={selectedBadge.tone}
          icon={
            selectedBadge.label === "Terhubung & Terverifikasi" ? (
              <CheckCircleIcon size={12} />
            ) : (
              <ClockIcon size={12} />
            )
          }
        >
          {selectedBadge.label}
        </StatusPill>
      </div>

      {!loading && !anyConfigured && (
        <div className="rounded-xl bg-sand p-3.5 text-xs leading-5 text-ink">
          <p className="font-semibold">API key AI belum diatur</p>
          <p className="mt-0.5 text-muted">
            MalamIn membutuhkan API key AI (BYOK) untuk Quick Prompt dan Chat. Pilih provider di
            bawah, isi kredensial (untuk provider lokal, API Key boleh kosong), klik
            “Simpan Kunci &amp; Muat Model”, pilih model, lalu “Simpan &amp; Uji Koneksi”.
          </p>
        </div>
      )}

      <ErrorBanner error={error} onRetry={() => void loadAiSettings()} onDismiss={() => setError(null)} />
      <SuccessBanner message={success} onDismiss={() => setSuccess(null)} />

      {loading ? (
        <LoadingSkeleton rows={3} embedded />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <div className="space-y-2">
            <label htmlFor="ai-provider-search" className={LABEL_CLASSES}>
              Cari provider
            </label>
            <div className="relative">
              <SearchIcon size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                id="ai-provider-search"
                type="search"
                value={providerQuery}
                onChange={(event) => setProviderQuery(event.target.value)}
                placeholder="Nama provider..."
                className={`${FIELD_CLASSES} pl-9`}
              />
            </div>
            <div className="max-h-72 space-y-1 overflow-y-auto pr-1" aria-label="Daftar provider AI">
              {filteredProviders.length === 0 ? (
                <p className="rounded-lg bg-sand px-3 py-2 text-xs text-muted">Provider tidak ditemukan.</p>
              ) : (
                filteredProviders.map((provider) => {
                  const status = statusForProvider(provider);
                  const badge = describeProviderVerification(status);
                  const selected = selectedProvider === provider;
                  const dotClass =
                    badge.label === "Terhubung & Terverifikasi"
                      ? "bg-sage"
                      : badge.label === "Tersimpan · Gagal"
                        ? "bg-danger"
                        : status?.configured
                          ? "bg-warning"
                          : "bg-border";
                  return (
                    <button
                      key={provider}
                      type="button"
                      onClick={() => handleProviderChange(provider)}
                      aria-pressed={selected}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left cursor-pointer ${
                        selected
                          ? "border-primary bg-primary-soft/40"
                          : "border-transparent bg-canvas hover:border-border"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-ink">{providerLabel(provider)}</span>
                        <span className="block truncate font-mono text-[10px] text-muted">{provider}</span>
                      </span>
                      <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                      <span className="sr-only">{badge.label}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-ink">{providerLabel(selectedProvider)}</h3>
                <p className="font-mono text-[11px] text-muted">{selectedProvider}</p>
                {selectedBadge.detail && (
                  <p className="mt-0.5 text-[11px] text-muted">{selectedBadge.detail}</p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone={selectedBadge.tone}>{selectedBadge.label}</StatusPill>
                {selectedConfigured && (
                  <Button variant="danger-outline" size="sm" onClick={() => setDeleteTargetProvider(selectedProvider)}>
                    <TrashIcon size={13} />
                    Hapus Kunci
                  </Button>
                )}
              </div>
            </div>

            <form
              onSubmit={(event) => void handleSaveSelectionAndTest(event)}
              aria-label="Pengaturan kredensial, model, dan koneksi AI"
              className="rounded-xl bg-sand p-4 space-y-4"
            >
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <ShieldIcon size={16} className="text-primary shrink-0" />
                  <h4 className="text-sm font-semibold text-ink">1. Simpan Kunci &amp; Muat Model</h4>
                </div>

                {isCustomProvider && (
                  <div>
                    <label htmlFor="ai-base-url-input" className={LABEL_CLASSES}>
                      Base URL (wajib untuk provider lokal)
                    </label>
                    <input
                      id="ai-base-url-input"
                      type="url"
                      autoComplete="off"
                      spellCheck={false}
                      value={baseUrlInput}
                      onChange={(event) => setBaseUrlInput(event.target.value)}
                      disabled={!selectedProvider || savingKey || saveAndTestLoading}
                      placeholder="http://localhost:11434/v1"
                      className={FIELD_CLASSES}
                    />
                    <p className="mt-1 text-[11px] leading-4 text-muted">
                      Endpoint OpenAI-compatible milikmu (mis. Ollama, LM Studio, atau server lokal lain).
                    </p>
                  </div>
                )}

                <div>
                  <label htmlFor="ai-api-key-input" className={LABEL_CLASSES}>
                    {isCustomProvider
                      ? "API Key (opsional — boleh kosong bila provider lokal tidak butuh kunci)"
                      : "API Key (write-only, tidak ditampilkan ulang)"}
                  </label>
                  <input
                    id="ai-api-key-input"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={apiKeyInput}
                    onChange={(event) => setApiKeyInput(event.target.value)}
                    disabled={!selectedProvider || savingKey || saveAndTestLoading}
                    placeholder={
                      isCustomProvider
                        ? "Kosongkan bila tidak perlu kunci…"
                        : selectedConfigured
                          ? "Masukkan kunci baru untuk mengganti..."
                          : "Tempel API key provider..."
                    }
                    className={FIELD_CLASSES}
                  />
                </div>

                <div>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => void handleSaveKeyAndLoadModels()}
                    disabled={!selectedProvider || savingKey || saveAndTestLoading}
                    loading={savingKey}
                  >
                    Simpan Kunci &amp; Muat Model
                  </Button>
                </div>
                <span className="block text-[11px] text-muted">
                  Input kunci dikosongkan otomatis setelah Tahap 1 tersimpan.
                </span>
              </div>

              <div className="space-y-3 border-t border-border pt-3">
                <h4 className="text-sm font-semibold text-ink">2. Pilih Model</h4>

                <div>
                  <label htmlFor="ai-model-select" className={LABEL_CLASSES}>Model</label>
                  <ModelSelect
                    id="ai-model-select"
                    ariaLabel="Model"
                    value={selectedModel}
                    options={modelOptions}
                    onChange={(modelId) => {
                      setSelectedModel(modelId);
                      setCustomModelId("");
                      setConnectionResult(null);
                    }}
                    loading={modelsLoading}
                    disabled={!selectedProvider || modelsLoading || saveAndTestLoading}
                    placeholder="Pilih model..."
                    emptyMessage="Tidak ada model — muat ulang daftar atau isi Model ID Kustom"
                  />
                  {modelsMeta.warning && (
                    <p className="mt-1 text-[11px] leading-4 text-muted">{modelsMeta.warning}</p>
                  )}
                  {modelsMeta.source && !modelsMeta.warning && (
                    <p className="mt-1 font-mono text-[10px] leading-4 text-muted">
                      Sumber daftar: {modelsMeta.source}
                      {modelsMeta.fetchedAt ? ` · ${modelsMeta.fetchedAt}` : ""}
                    </p>
                  )}
                  {(reasoningModel || contextWindowLabel) && (
                    <div className="mt-2 flex flex-wrap gap-2" aria-label="Kemampuan model">
                      {reasoningModel && <StatusPill tone="primary">Reasoning</StatusPill>}
                      {contextWindowLabel && (
                        <StatusPill tone="neutral">Konteks {contextWindowLabel}</StatusPill>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="ai-custom-model-input" className={LABEL_CLASSES}>
                    Model ID Kustom
                  </label>
                  <input
                    id="ai-custom-model-input"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={customModelId}
                    onChange={(event) => {
                      setCustomModelId(event.target.value);
                      setConnectionResult(null);
                    }}
                    disabled={!selectedProvider || savingKey || saveAndTestLoading}
                    placeholder="mis. llama3.1:8b atau model-id dari provider lokalmu"
                    className={FIELD_CLASSES}
                  />
                  <p className="mt-1 text-[11px] leading-4 text-muted">
                    Isi bila model yang kamu mau tidak ada di daftar. Bila diisi, ID ini yang dipakai.
                  </p>
                </div>

                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void loadModelsForProvider(selectedProvider, effectiveModel || undefined, true)
                    }
                    disabled={!selectedProvider || modelsLoading}
                    loading={modelsLoading}
                  >
                    Muat ulang model
                  </Button>
                </div>
              </div>

              <div className="space-y-3 border-t border-border pt-3">
                <h4 className="text-sm font-semibold text-ink">3. Simpan &amp; Uji Koneksi</h4>
                <p className="font-mono text-[11px] text-muted">
                  {savedSelection
                    ? `Aktif: ${providerLabel(savedSelection.provider)} / ${savedSelection.model}`
                    : "Aktif: belum dipilih"}
                  {hasUnsavedModelSelection && " · pilihan model belum disimpan"}
                </p>
                {hasUnsavedModelSelection && (
                  <StatusPill tone="warning">Pilihan model belum disimpan</StatusPill>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-muted">
                    {selectedConfigured
                      ? "Model terpilih disimpan, lalu koneksi diuji ke provider."
                      : "Selesaikan Tahap 1 untuk mengaktifkan tombol ini."}
                  </span>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={!canSaveAndTest}
                    loading={saveAndTestLoading}
                  >
                    Simpan &amp; Uji Koneksi
                  </Button>
                </div>
              </div>
            </form>

            {connectionResult && (
              <div
                role="status"
                aria-live="polite"
                className="space-y-1.5 rounded-xl border border-border bg-canvas p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill tone={CONNECTION_TONE[connectionResult.status]}>
                    {CONNECTION_LABEL[connectionResult.status]}
                  </StatusPill>
                  {typeof connectionResult.latency_ms === "number" && (
                    <span className="font-mono text-[11px] text-muted">
                      {connectionResult.latency_ms} ms
                    </span>
                  )}
                  <span className="ml-auto font-mono text-[10px] text-muted">
                    {new Date(connectionResult.checked_at).toLocaleTimeString("id-ID", {
                      hour: "2-digit",
                      minute: "2-digit"
                    })}
                  </span>
                </div>
                {resultCategoryText && (
                  <p className="text-xs leading-5 text-ink">{resultCategoryText}</p>
                )}
                <p className="text-xs leading-5 text-muted">{connectionResult.message}</p>
              </div>
            )}

            <div
              aria-label="Parameter model AI"
              className="rounded-xl border border-border bg-canvas p-4 space-y-3"
            >
              <div>
                <h4 className="text-sm font-semibold text-ink">Mode Parameter AI</h4>
                <p className="mt-0.5 text-xs leading-5 text-muted">
                  Auto memakai default aman dari kapabilitas model. Manual membuka override
                  temperature, batas output, dan tingkat berpikir.
                </p>
              </div>

              <div
                role="group"
                aria-label="Mode parameter AI"
                className="inline-flex rounded-lg border border-border bg-sand p-1"
              >
                <button
                  type="button"
                  aria-pressed={aiPolicy.mode === "auto"}
                  onClick={() => setAiPolicy((prev) => ({ ...prev, mode: "auto" }))}
                  className={`min-h-8 rounded-md px-3 py-1 text-xs font-semibold cursor-pointer ${
                    aiPolicy.mode === "auto"
                      ? "border border-border bg-surface text-primary"
                      : "border border-transparent text-muted hover:text-ink"
                  }`}
                >
                  Auto (Recommended)
                </button>
                <button
                  type="button"
                  aria-pressed={aiPolicy.mode === "manual"}
                  onClick={() => setAiPolicy((prev) => ({ ...prev, mode: "manual" }))}
                  className={`min-h-8 rounded-md px-3 py-1 text-xs font-semibold cursor-pointer ${
                    aiPolicy.mode === "manual"
                      ? "border border-border bg-surface text-primary"
                      : "border border-transparent text-muted hover:text-ink"
                  }`}
                >
                  Manual (Advanced)
                </button>
              </div>

              {aiPolicy.mode === "auto" ? (
                <div aria-label="Ringkasan default otomatis" className="rounded-lg bg-sand p-3">
                  {resolvedQuick || resolvedChat ? (
                    <dl className="grid gap-2 text-xs sm:grid-cols-2">
                      <div>
                        <dt className="font-semibold text-ink">Quick</dt>
                        <dd className="mt-0.5 font-mono text-[11px] text-muted">
                          {resolvedQuick
                            ? describeResolvedParameters(resolvedQuick)
                            : "Belum tersedia"}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-ink">Chat</dt>
                        <dd className="mt-0.5 font-mono text-[11px] text-muted">
                          {resolvedChat
                            ? describeResolvedParameters(resolvedChat)
                            : "Belum tersedia"}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="text-xs text-muted">
                      Ringkasan default belum tersedia dari server.
                    </p>
                  )}
                  <p className="mt-2 text-[11px] text-muted">
                    Mode auto mengabaikan override manual.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <button
                    type="button"
                    aria-expanded={advancedOpen}
                    onClick={() => setAdvancedOpen((open) => !open)}
                    className="flex w-full items-center justify-between rounded-lg bg-sand px-3 py-2 text-left text-xs font-semibold text-ink cursor-pointer"
                  >
                    Advanced Overrides
                    <span aria-hidden="true" className="font-mono text-muted">
                      {advancedOpen ? "−" : "+"}
                    </span>
                  </button>

                  {advancedOpen && (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label htmlFor="ai-override-temperature" className={LABEL_CLASSES}>
                          Temperature
                        </label>
                        <input
                          id="ai-override-temperature"
                          type="number"
                          min={0}
                          max={2}
                          step={0.1}
                          disabled={reasoningModel}
                          value={aiPolicy.overrides.temperature ?? ""}
                          onChange={(event) =>
                            setAiPolicy((prev) => ({
                              ...prev,
                              overrides: {
                                ...prev.overrides,
                                temperature:
                                  event.target.value === ""
                                    ? undefined
                                    : Number(event.target.value)
                              }
                            }))
                          }
                          className={FIELD_CLASSES}
                        />
                        {reasoningModel && (
                          <p className="mt-1 text-[11px] leading-4 text-muted">
                            Model reasoning tidak memakai temperature; nilai ini dinonaktifkan.
                          </p>
                        )}
                      </div>
                      <div>
                        <label htmlFor="ai-override-max-tokens" className={LABEL_CLASSES}>
                          Max output tokens
                        </label>
                        <input
                          id="ai-override-max-tokens"
                          type="number"
                          min={256}
                          max={16384}
                          step={256}
                          value={aiPolicy.overrides.max_output_tokens ?? ""}
                          onChange={(event) =>
                            setAiPolicy((prev) => ({
                              ...prev,
                              overrides: {
                                ...prev.overrides,
                                max_output_tokens:
                                  event.target.value === ""
                                    ? undefined
                                    : Number(event.target.value)
                              }
                            }))
                          }
                          className={FIELD_CLASSES}
                        />
                      </div>
                      <div>
                        <label htmlFor="ai-override-thinking" className={LABEL_CLASSES}>
                          Thinking level
                        </label>
                        <select
                          id="ai-override-thinking"
                          value={aiPolicy.overrides.thinking_level ?? ""}
                          onChange={(event) =>
                            setAiPolicy((prev) => ({
                              ...prev,
                              overrides: {
                                ...prev.overrides,
                                thinking_level:
                                  event.target.value === ""
                                    ? undefined
                                    : (event.target
                                        .value as AiParameterOverrides["thinking_level"])
                              }
                            }))
                          }
                          className={FIELD_CLASSES}
                        >
                          <option value="">Ikuti default</option>
                          <option value="off">Off</option>
                          <option value="low">Low</option>
                          <option value="medium">Medium</option>
                          <option value="high">High</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleSaveAiPolicy()}
                  loading={savingPolicy}
                  disabled={!effectiveModel || savingPolicy}
                >
                  Simpan Parameter AI
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={deleteTargetProvider !== null}
        title="Hapus kunci API ini?"
        description={deleteTargetProvider ? `Kunci API untuk provider "${providerLabel(deleteTargetProvider)}" akan dihapus dari penyimpanan aman server lokal.` : ""}
        impactNote="Tangkap kegiatan di Hari Ini tetap bekerja menggunakan parser deterministik lokal."
        confirmLabel="Ya, Hapus Kunci"
        destructive
        loading={deletingKey}
        onConfirm={() => void handleConfirmDeleteKey()}
        onCancel={() => setDeleteTargetProvider(null)}
      />
    </section>
  );
}
