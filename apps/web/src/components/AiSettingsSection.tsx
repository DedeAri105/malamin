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

const POPULAR_PROVIDER_ORDER = [
  "openai",
  "anthropic",
  "google",
  "openrouter",
  "opencode-go"
] as const;

const PROVIDER_LABELS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  openrouter: "OpenRouter",
  "opencode-go": "OpenCode Go",
  "github-copilot": "GitHub Copilot",
  groq: "Groq",
  mistral: "Mistral AI",
  xai: "xAI",
  deepseek: "DeepSeek",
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

function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function AiSettingsSection() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [providers, setProviders] = useState<string[]>([]);
  const [providerQuery, setProviderQuery] = useState("");
  const [configuredProviders, setConfiguredProviders] = useState<AiProviderCredentialStatus[]>([]);
  const [savedSelection, setSavedSelection] = useState<AiSelection | null>(null);

  const [selectedProvider, setSelectedProvider] = useState("");
  const [selectedModel, setSelectedModel] = useState("");
  const [models, setModels] = useState<AiModelInfo[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);

  // Write-only local state; never persisted to localStorage, URL, or parent state.
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [savingSelection, setSavingSelection] = useState(false);
  const [deleteTargetProvider, setDeleteTargetProvider] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState(false);
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionResult, setConnectionResult] = useState<AiConnectionTestResponse | null>(null);
  const [aiPolicy, setAiPolicy] = useState<AiPolicyState>(EMPTY_AI_POLICY);
  const [advancedOpen, setAdvancedOpen] = useState(true);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const modelsRequestIdRef = useRef(0);

  const loadModelsForProvider = useCallback(async (provider: string, preferredModel?: string) => {
    const requestId = ++modelsRequestIdRef.current;
    if (!provider) {
      setModels([]);
      setSelectedModel("");
      return;
    }
    setModelsLoading(true);
    try {
      const res = await api.listAiModels(provider);
      if (requestId !== modelsRequestIdRef.current) return;
      setModels(res.models);
      setSelectedModel((prev) => {
        if (preferredModel && res.models.some((m) => m.id === preferredModel)) {
          return preferredModel;
        }
        if (prev && res.models.some((m) => m.id === prev)) {
          return prev;
        }
        return res.models[0]?.id ?? "";
      });
    } catch (err) {
      if (requestId !== modelsRequestIdRef.current) return;
      setError(err instanceof ApiError ? err : "Gagal memuat daftar model AI.");
      setModels([]);
    } finally {
      if (requestId === modelsRequestIdRef.current) {
        setModelsLoading(false);
      }
    }
  }, []);

  const loadAiSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [providersRes, statusRes] = await Promise.all([
        api.listAiProviders(),
        api.getAiStatus()
      ]);
      const sortedProviders = sortProvidersPopularFirst(providersRes.providers);
      setProviders(sortedProviders);
      setConfiguredProviders(statusRes.providers);
      setSavedSelection(statusRes.selection);
      setAiPolicy(readAiStatusPolicy(statusRes));

      const initialProvider =
        statusRes.selection?.provider ??
        statusRes.providers[0]?.provider ??
        sortedProviders[0] ??
        "";
      setSelectedProvider(initialProvider);
      if (initialProvider) {
        await loadModelsForProvider(initialProvider, statusRes.selection?.model);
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

  const handleProviderChange = (nextProvider: string) => {
    setSelectedProvider(nextProvider);
    setApiKeyInput("");
    setConnectionResult(null);
    setSuccess(null);
    setError(null);
    void loadModelsForProvider(
      nextProvider,
      savedSelection?.provider === nextProvider ? savedSelection.model : undefined
    );
  };

  const handleSaveKey = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedProvider || savingKey) return;
    const trimmedKey = apiKeyInput.trim();
    if (!trimmedKey) {
      setError("Masukkan API key sebelum menyimpan.");
      return;
    }

    setSavingKey(true);
    setError(null);
    setSuccess(null);
    try {
      await api.saveAiCredential(selectedProvider, { api_key: trimmedKey });
      setApiKeyInput("");
      let autoSelectedModel: string | null = null;
      const canAutoSelectModel =
        Boolean(selectedModel) &&
        models.some((m) => m.id === selectedModel) &&
        (!savedSelection ||
          savedSelection.provider !== selectedProvider ||
          savedSelection.model !== selectedModel);
      if (canAutoSelectModel) {
        const saved = await api.saveAiSelection({
          provider: selectedProvider,
          model: selectedModel
        });
        autoSelectedModel = saved.model;
      }
      const statusRes = await api.getAiStatus();
      setConfiguredProviders(statusRes.providers);
      setSavedSelection(statusRes.selection);
      setAiPolicy(readAiStatusPolicy(statusRes));
      setConnectionResult(null);
      setSuccess(
        autoSelectedModel
          ? `Kunci API dan model aktif (${providerLabel(selectedProvider)} / ${autoSelectedModel}) disimpan aman di server lokal.`
          : `Kunci API untuk ${providerLabel(selectedProvider)} disimpan aman di server lokal.`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan kunci API.");
    } finally {
      setSavingKey(false);
    }
  };

  const handleSaveSelection = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedProvider || !selectedModel || savingSelection) return;

    setSavingSelection(true);
    setError(null);
    setSuccess(null);
    try {
      const saved = await api.saveAiSelection({
        provider: selectedProvider,
        model: selectedModel
      });
      setSavedSelection(saved);
      setConnectionResult(null);
      setSuccess(`Model aktif disetel ke ${providerLabel(saved.provider)} / ${saved.model}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan pilihan provider dan model.");
    } finally {
      setSavingSelection(false);
    }
  };

  const handleTestConnection = async () => {
    if (!selectedProvider || !selectedModel || testingConnection) return;
    setTestingConnection(true);
    setConnectionResult(null);
    setError(null);
    setSuccess(null);
    try {
      const result = await api.testAiConnection({
        provider: selectedProvider,
        model: selectedModel
      });
      setConnectionResult(result);
      if (result.status === "connected") {
        setSuccess(`Koneksi ${providerLabel(result.provider)} / ${result.model} berhasil diuji.`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menguji koneksi provider.");
    } finally {
      setTestingConnection(false);
    }
  };

  const handleSaveAiPolicy = async () => {
    if (!selectedProvider || !selectedModel || savingPolicy) return;
    const manual = aiPolicy.mode === "manual";
    const overrides = manual
      ? normalizeAiOverrides(aiPolicy.overrides, aiPolicy.reasoning || Boolean(selectedModelInfo?.reasoning))
      : undefined;
    setSavingPolicy(true);
    setError(null);
    setSuccess(null);
    try {
      await updateAiSelectionSettings({
        provider: selectedProvider,
        model: selectedModel,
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
      setApiKeyInput("");
      setConnectionResult(null);
      const statusRes = await api.getAiStatus();
      setConfiguredProviders(statusRes.providers);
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

  const isProviderConfigured = (provider: string) =>
    configuredProviders.some((item) => item.provider === provider && item.configured);

  const anyConfigured = configuredProviders.some((item) => item.configured);
  const selectedConfigured = isProviderConfigured(selectedProvider);
  const hasUnsavedModelSelection = Boolean(
    selectedConfigured &&
      selectedProvider &&
      selectedModel &&
      (!savedSelection ||
        savedSelection.provider !== selectedProvider ||
        savedSelection.model !== selectedModel)
  );
  const selectedModelInfo = models.find((model) => model.id === selectedModel);
  const reasoningModel = aiPolicy.reasoning || Boolean(selectedModelInfo?.reasoning);
  const contextWindowLabel = formatContextWindow(
    aiPolicy.contextWindow ?? selectedModelInfo?.contextWindow
  );
  const resolvedQuick = aiPolicy.resolvedDefaults?.quick;
  const resolvedChat = aiPolicy.resolvedDefaults?.chat;
  const filteredProviders = useMemo(() => {
    const query = providerQuery.trim().toLowerCase();
    if (!query) return providers;
    return providers.filter((provider) =>
      provider.toLowerCase().includes(query) || providerLabel(provider).toLowerCase().includes(query)
    );
  }, [providerQuery, providers]);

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
          </p>
        </div>
        <StatusPill
          tone={connectionResult?.status === "connected" ? "sage" : anyConfigured ? "warning" : "neutral"}
          icon={connectionResult?.status === "connected" ? <CheckCircleIcon size={12} /> : <ClockIcon size={12} />}
        >
          {connectionResult?.status === "connected"
            ? "Koneksi Terverifikasi"
            : anyConfigured
              ? "Terkonfigurasi · belum diuji"
              : "Belum ada API key"}
        </StatusPill>
      </div>

      {!loading && !anyConfigured && (
        <div className="rounded-xl bg-sand p-3.5 text-xs leading-5 text-ink">
          <p className="font-semibold">API key AI belum diatur</p>
          <p className="mt-0.5 text-muted">
            MalamIn membutuhkan API key AI (BYOK) untuk Quick Prompt dan Chat. Tambahkan
            kunci provider di bawah, lalu pilih model yang ingin dipakai.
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
                className={`${INPUT_CLASSES} pl-9`}
              />
            </div>
            <div className="max-h-72 space-y-1 overflow-y-auto pr-1" aria-label="Daftar provider AI">
              {filteredProviders.length === 0 ? (
                <p className="rounded-lg bg-sand px-3 py-2 text-xs text-muted">Provider tidak ditemukan.</p>
              ) : (
                filteredProviders.map((provider) => {
                  const configured = isProviderConfigured(provider);
                  const selected = selectedProvider === provider;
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
                      <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${configured ? "bg-sage" : "bg-border"}`} />
                      <span className="sr-only">{configured ? "Kunci tersimpan" : "Belum dikonfigurasi"}</span>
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
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone={selectedConfigured ? "warning" : "neutral"}>
                  {selectedConfigured ? "Kunci tersimpan · belum diuji" : "Belum dikonfigurasi"}
                </StatusPill>
                {selectedConfigured && (
                  <Button variant="danger-outline" size="sm" onClick={() => setDeleteTargetProvider(selectedProvider)}>
                    <TrashIcon size={13} />
                    Hapus Kunci
                  </Button>
                )}
              </div>
            </div>

            <form
              onSubmit={(event) => void handleSaveKey(event)}
              aria-label="Simpan kunci API provider"
              className="rounded-xl bg-sand p-4 space-y-3"
            >
              <div className="flex items-center gap-2">
                <ShieldIcon size={16} className="text-primary shrink-0" />
                <h4 className="text-sm font-semibold text-ink">Kunci API</h4>
              </div>
              <div>
                <label htmlFor="ai-api-key-input" className={LABEL_CLASSES}>
                  API Key (write-only, tidak ditampilkan ulang)
                </label>
                <input
                  id="ai-api-key-input"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKeyInput}
                  onChange={(event) => setApiKeyInput(event.target.value)}
                  disabled={!selectedProvider || savingKey}
                  placeholder={selectedConfigured ? "Masukkan kunci baru untuk mengganti..." : "Tempel API key provider..."}
                  className={INPUT_CLASSES}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-muted">Input dikosongkan otomatis setelah tersimpan.</span>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={!selectedProvider || !apiKeyInput.trim()}
                  loading={savingKey}
                >
                  Simpan Kunci
                </Button>
              </div>
            </form>

            {!selectedConfigured ? (
              <div className="rounded-xl border border-border bg-canvas p-4 text-xs leading-5 text-muted">
                Simpan kunci API di atas untuk memilih model dan menguji koneksi.
              </div>
            ) : (
              <>
                <form
                  onSubmit={(event) => void handleSaveSelection(event)}
                  aria-label="Pilih provider dan model AI"
                  className="rounded-xl bg-sand p-4 space-y-3"
                >
                  <h4 className="text-sm font-semibold text-ink">Pilihan Model</h4>
                  <div>
                    <label htmlFor="ai-model-select" className={LABEL_CLASSES}>Model</label>
                    <select
                      id="ai-model-select"
                      value={selectedModel}
                      onChange={(event) => {
                        setSelectedModel(event.target.value);
                        setConnectionResult(null);
                      }}
                      disabled={modelsLoading || savingSelection || models.length === 0}
                      className={INPUT_CLASSES}
                    >
                      {models.length === 0 ? (
                        <option value="">Tidak ada model</option>
                      ) : (
                        models.map((model) => (
                          <option key={model.id} value={model.id}>
                            {model.name} — {model.id}
                          </option>
                        ))
                      )}
                    </select>
                    {(reasoningModel || contextWindowLabel) && (
                      <div className="mt-2 flex flex-wrap gap-2" aria-label="Kemampuan model">
                        {reasoningModel && <StatusPill tone="primary">Reasoning</StatusPill>}
                        {contextWindowLabel && (
                          <StatusPill tone="neutral">Konteks {contextWindowLabel}</StatusPill>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-mono text-[11px] text-muted">
                        {savedSelection
                          ? `Aktif: ${providerLabel(savedSelection.provider)} / ${savedSelection.model}`
                          : "Aktif: belum dipilih"}
                      </p>
                      {hasUnsavedModelSelection && (
                        <StatusPill tone="warning">Pilihan model belum disimpan</StatusPill>
                      )}
                    </div>
                    <Button
                      type="submit"
                      variant="secondary"
                      size="sm"
                      disabled={!selectedProvider || !selectedModel || modelsLoading}
                      loading={savingSelection}
                    >
                      Simpan Pilihan Model
                    </Button>
                  </div>
                </form>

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
                              className={INPUT_CLASSES}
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
                              className={INPUT_CLASSES}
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
                              className={INPUT_CLASSES}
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
                      onClick={() => handleSaveAiPolicy()}
                      loading={savingPolicy}
                      disabled={!selectedModel || savingPolicy}
                    >
                      Simpan Parameter AI
                    </Button>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-canvas p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-ink">Uji Koneksi Provider</h4>
                      <p className="mt-0.5 text-xs text-muted">
                        Mengirim permintaan minimal ke model yang dipilih. Kunci dan output provider tidak ditampilkan.
                      </p>
                      {hasUnsavedModelSelection && (
                        <div className="mt-1.5">
                          <StatusPill tone="warning">Pilihan model belum disimpan</StatusPill>
                        </div>
                      )}
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleTestConnection()}
                      loading={testingConnection}
                      disabled={!selectedConfigured || !selectedModel || modelsLoading || testingConnection}
                    >
                      {testingConnection ? "Menguji..." : "Test Connection"}
                    </Button>
                  </div>

                  {connectionResult && (
                    <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-2 rounded-lg bg-surface px-3 py-2">
                      <StatusPill tone={CONNECTION_TONE[connectionResult.status]}>
                        {CONNECTION_LABEL[connectionResult.status]}
                      </StatusPill>
                      <span className="text-xs text-muted">{connectionResult.message}</span>
                      <span className="ml-auto font-mono text-[10px] text-muted">
                        {new Date(connectionResult.checked_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>
                  )}
                </div>
              </>
            )}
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
