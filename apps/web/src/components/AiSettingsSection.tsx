import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type {
  AiModelInfo,
  AiProviderCredentialStatus,
  AiSelection
} from "@malamin/core";
import { api, ApiError } from "../api/client";
import { CheckCircleIcon, ClockIcon, ShieldIcon, TrashIcon } from "./Icons";
import {
  Button,
  ConfirmDialog,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  LoadingSkeleton,
  StatusPill,
  SuccessBanner
} from "./ui";

export function AiSettingsSection() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [providers, setProviders] = useState<string[]>([]);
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
      setProviders(providersRes.providers);
      setConfiguredProviders(statusRes.providers);
      setSavedSelection(statusRes.selection);

      const initialProvider =
        statusRes.selection?.provider ??
        statusRes.providers[0]?.provider ??
        providersRes.providers[0] ??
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
      // Ensure write-only input is cleared on unmount.
      setApiKeyInput("");
    };
  }, [loadAiSettings]);

  const handleProviderChange = (nextProvider: string) => {
    setSelectedProvider(nextProvider);
    setApiKeyInput("");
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
      const statusRes = await api.getAiStatus();
      setConfiguredProviders(statusRes.providers);
      setSavedSelection(statusRes.selection);
      setSuccess(`Kunci API untuk ${selectedProvider} disimpan aman di server lokal.`);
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
      setSuccess(`Model aktif disetel ke ${saved.provider} / ${saved.model}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan pilihan provider dan model.");
    } finally {
      setSavingSelection(false);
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
      const statusRes = await api.getAiStatus();
      setConfiguredProviders(statusRes.providers);
      setSavedSelection(statusRes.selection);
      setSuccess(`Kunci API untuk ${deleteTargetProvider} dihapus dari server lokal.`);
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

  return (
    <section
      aria-label="Pengaturan AI dan BYOK"
      className="rounded-xl border border-border bg-surface p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-ink">AI &amp; Kunci BYOK (Opsional)</h2>
          <p className="mt-0.5 text-xs leading-5 text-muted">
            Kunci API disimpan terenkripsi di server lokal dan tidak pernah dikirim ulang ke
            browser.
          </p>
        </div>
        <StatusPill
          tone={anyConfigured ? "sage" : "neutral"}
          icon={anyConfigured ? <CheckCircleIcon size={12} /> : <ClockIcon size={12} />}
        >
          {anyConfigured ? "BYOK Terkonfigurasi" : "Mode Deterministik Lokal"}
        </StatusPill>
      </div>

      {!loading && !anyConfigured && (
        <div className="rounded-xl bg-sand p-3.5 text-xs leading-5 text-ink">
          <p className="font-semibold">Mode deterministik lokal aktif</p>
          <p className="mt-0.5 text-muted">
            Belum ada kunci provider AI yang dikonfigurasi. Tangkap kegiatan di Hari Ini tetap
            berjalan penuh menggunakan parser bawaan tanpa memerlukan API key.
          </p>
        </div>
      )}

      <ErrorBanner
        error={error}
        onRetry={() => void loadAiSettings()}
        onDismiss={() => setError(null)}
      />
      <SuccessBanner message={success} onDismiss={() => setSuccess(null)} />

      {loading ? (
        <LoadingSkeleton rows={3} embedded />
      ) : (
        <div className="space-y-5">
          {/* Provider status list */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-ink">Status Provider</h3>
            <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {providers.map((provider) => {
                const configured = isProviderConfigured(provider);
                const isSelected = selectedProvider === provider;
                return (
                  <li
                    key={provider}
                    className={`rounded-xl border p-3 space-y-2 ${
                      isSelected ? "border-primary bg-primary-soft/30" : "border-border bg-canvas"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleProviderChange(provider)}
                        className="text-left text-sm font-semibold text-ink hover:text-primary cursor-pointer"
                      >
                        {provider}
                      </button>
                      <StatusPill tone={configured ? "sage" : "neutral"}>
                        {configured ? "Terkonfigurasi" : "Belum Terkonfigurasi"}
                      </StatusPill>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleProviderChange(provider)}
                        className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                      >
                        {isSelected ? "Sedang dipilih" : "Pilih provider"}
                      </button>
                      {configured && (
                        <Button
                          variant="danger-outline"
                          size="sm"
                          onClick={() => setDeleteTargetProvider(provider)}
                        >
                          <TrashIcon size={13} />
                          <span>Hapus Kunci</span>
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Write-only API key form */}
            <form
              onSubmit={(e) => void handleSaveKey(e)}
              aria-label="Simpan kunci API provider"
              className="rounded-xl bg-sand p-4 space-y-3"
            >
              <div className="flex items-center gap-2">
                <ShieldIcon size={16} className="text-primary shrink-0" />
                <h3 className="text-sm font-semibold text-ink">
                  Kunci API ({selectedProvider || "Pilih provider"})
                </h3>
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
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  disabled={!selectedProvider || savingKey}
                  placeholder={
                    selectedProvider && isProviderConfigured(selectedProvider)
                      ? "Masukkan kunci baru untuk mengganti..."
                      : "Tempel API key provider..."
                  }
                  className={INPUT_CLASSES}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-muted">
                  Input dikosongkan otomatis setelah tersimpan.
                </span>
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

            {/* Provider & model selection form */}
            <form
              onSubmit={(e) => void handleSaveSelection(e)}
              aria-label="Pilih provider dan model AI"
              className="rounded-xl bg-sand p-4 space-y-3"
            >
              <h3 className="text-sm font-semibold text-ink">Pilihan Provider &amp; Model</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="ai-provider-select" className={LABEL_CLASSES}>
                    Provider
                  </label>
                  <select
                    id="ai-provider-select"
                    value={selectedProvider}
                    onChange={(e) => handleProviderChange(e.target.value)}
                    disabled={savingSelection}
                    className={INPUT_CLASSES}
                  >
                    {providers.map((provider) => (
                      <option key={provider} value={provider}>
                        {provider}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="ai-model-select" className={LABEL_CLASSES}>
                    Model
                  </label>
                  <select
                    id="ai-model-select"
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    disabled={modelsLoading || savingSelection || models.length === 0}
                    className={INPUT_CLASSES}
                  >
                    {models.length === 0 ? (
                      <option value="">Tidak ada model</option>
                    ) : (
                      models.map((model) => (
                        <option key={model.id} value={model.id}>
                          {model.name} ({model.id})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-mono text-[11px] text-muted">
                  {savedSelection
                    ? `Aktif: ${savedSelection.provider} / ${savedSelection.model}`
                    : "Aktif: belum dipilih"}
                </p>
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
          </div>
        </div>
      )}

      <ConfirmDialog
        open={deleteTargetProvider !== null}
        title="Hapus kunci API ini?"
        description={
          deleteTargetProvider
            ? `Kunci API untuk provider "${deleteTargetProvider}" akan dihapus dari penyimpanan aman server lokal.`
            : ""
        }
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
