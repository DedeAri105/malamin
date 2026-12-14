import { useCallback, useEffect, useRef, useState } from "react";
import type { AiModelInfo, AiSelection } from "@malamin/core";
import { api, ApiError } from "../api/client";
import {
  listModelsCompat,
  providerLabel,
  putSelectionCompat,
  type ProviderCredentialStatusExt
} from "./AiSettingsSection";
import { INPUT_CLASSES, LABEL_CLASSES, StatusPill } from "./ui";

export interface ModelSwitcherSelection {
  provider: string;
  model: string;
}

export interface ModelSwitcherProps {
  /** Called after a new selection is saved successfully. */
  onChanged?: (selection: ModelSwitcherSelection) => void;
  className?: string;
}

type ThinkingLevel = "low" | "medium" | "high";
const EFFORT_LEVELS: ThinkingLevel[] = ["low", "medium", "high"];

type SelectionExt = AiSelection & { reasoning?: boolean; overrides?: { thinking_level?: string } };

/**
 * Self-contained model chip + popover for Quick Prompt and Chat.
 * Fetches its own status (configured providers + active selection) and,
 * when opened, the live model list per configured provider (cached for
 * this mount). Picking a model saves via PUT /v1/ai/selection
 * (`putAiSelection` when the client provides it, else the existing
 * `saveAiSelection`), then fires `onChanged`.
 */
export function ModelSwitcher({ onChanged, className = "" }: ModelSwitcherProps) {
  const [selection, setSelection] = useState<SelectionExt | null>(null);
  const [configuredProviders, setConfiguredProviders] = useState<string[]>([]);
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, AiModelInfo[]>>({});
  const [modelsLoading, setModelsLoading] = useState(false);
  const [customModelId, setCustomModelId] = useState("");
  const [pending, setPending] = useState<ModelSwitcherSelection & { reasoning: boolean } | null>(null);
  const [effort, setEffort] = useState<ThinkingLevel>("medium");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await api.getAiStatus();
      const configured = (res.providers as ProviderCredentialStatusExt[])
        .filter((item) => item.configured)
        .map((item) => item.provider);
      setConfiguredProviders(configured);
      setSelection(res.selection ? (res.selection as SelectionExt) : null);
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof ApiError ? err.message : "Status AI tidak dapat dimuat.");
      setConfiguredProviders([]);
      setSelection(null);
    } finally {
      setStatusLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const loadModelsForOpen = useCallback(async () => {
    if (configuredProviders.length === 0) return;
    setModelsLoading(true);
    setError(null);
    try {
      const entries = await Promise.all(
        configuredProviders.map(async (provider) => {
          if (modelsByProvider[provider]) return [provider, modelsByProvider[provider]] as const;
          const res = await listModelsCompat(provider);
          return [provider, res.models] as const;
        })
      );
      setModelsByProvider((prev) => {
        const next = { ...prev };
        for (const [provider, list] of entries) next[provider] = list;
        return next;
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat daftar model AI.");
    } finally {
      setModelsLoading(false);
    }
  }, [configuredProviders, modelsByProvider]);

  // Initialise effort from the saved selection when the popover opens.
  useEffect(() => {
    if (!open) return;
    const saved = (selection?.overrides?.thinking_level ?? "") as string;
    if (saved === "low" || saved === "medium" || saved === "high") setEffort(saved);
    void loadModelsForOpen();
    // loadModelsForOpen is keyed on the configured list present at open time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const activeModelInfo = selection
    ? modelsByProvider[selection.provider]?.find((model) => model.id === selection.model)
    : undefined;
  const activeReasoning = Boolean(selection?.reasoning || activeModelInfo?.reasoning);
  const pendingReasoning = Boolean(pending?.reasoning);
  const effortTarget: ModelSwitcherSelection | null =
    pending ?? (selection ? { provider: selection.provider, model: selection.model } : null);
  const showEffort = Boolean(effortTarget && (pendingReasoning || activeReasoning));

  const saveSelection = async (
    next: ModelSwitcherSelection,
    withEffort: boolean,
    effortOverride?: ThinkingLevel
  ) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        provider: next.provider,
        model: next.model
      };
      if (withEffort) {
        payload.mode = "manual";
        payload.overrides = { thinking_level: effortOverride ?? effort };
      }
      const saved = await putSelectionCompat(payload);
      setSelection(saved as SelectionExt);
      setPending(null);
      setCustomModelId("");
      setOpen(false);
      onChanged?.({ provider: saved.provider, model: saved.model });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal menyimpan pilihan model.");
    } finally {
      setSaving(false);
    }
  };

  const handlePickModel = (provider: string, model: AiModelInfo) => {
    if (model.reasoning && !(selection?.provider === provider && selection.model === model.id)) {
      // Reasoning models first get a quick effort choice.
      setPending({ provider, model: model.id, reasoning: true });
      return;
    }
    void saveSelection({ provider, model: model.id }, false);
  };

  const handlePickCustom = () => {
    const target = pending ?? effortTarget;
    const provider = target?.provider ?? configuredProviders[0];
    const modelId = customModelId.trim();
    if (!provider || !modelId || saving) return;
    void saveSelection({ provider, model: modelId }, false);
  };

  const chipLabel = selection
    ? `${providerLabel(selection.provider)} · ${selection.model}`
    : statusLoaded && configuredProviders.length === 0
      ? "AI · Belum dipilih"
      : "AI · Model";

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          selection
            ? `Model AI aktif: ${selection.provider} ${selection.model}. Ganti model`
            : "Pilih model AI"
        }
        onClick={() => {
          setOpen((prev) => !prev);
          setPending(null);
          setError(null);
        }}
        className="inline-flex min-h-8 max-w-full items-center gap-1.5 truncate rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold text-ink hover:bg-sand cursor-pointer"
      >
        <span className="truncate">{chipLabel}</span>
        {activeReasoning && <StatusPill tone="primary">Reasoning</StatusPill>}
        <span aria-hidden="true">▾</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Pilih model AI"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setOpen(false);
            }
          }}
          className="absolute right-0 z-30 mt-2 w-80 max-w-[90vw] space-y-3 rounded-xl border border-border bg-surface p-4 shadow-xl"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink">Model AI</h3>
            <button
              type="button"
              aria-label="Tutup pilihan model"
              onClick={() => setOpen(false)}
              className="rounded-lg border border-border px-2 py-0.5 text-xs text-muted hover:text-ink cursor-pointer"
            >
              ×
            </button>
          </div>

          {statusError && (
            <div className="space-y-2">
              <p role="alert" className="text-xs leading-5 text-danger">
                {statusError}
              </p>
              <button
                type="button"
                onClick={() => void loadStatus()}
                className="text-xs font-semibold text-primary hover:underline cursor-pointer"
              >
                Coba lagi
              </button>
            </div>
          )}

          {!statusError && configuredProviders.length === 0 && (
            <p className="text-xs leading-5 text-muted">
              Belum ada provider terkonfigurasi. Atur API key di Pengaturan → AI &amp; BYOK
              terlebih dahulu.
            </p>
          )}

          {configuredProviders.length > 0 && (
            <>
              {modelsLoading && <p className="text-xs text-muted">Memuat daftar model…</p>}
              <div className="max-h-64 space-y-3 overflow-y-auto pr-1">
                {configuredProviders.map((provider) => {
                  const providerModels = modelsByProvider[provider] ?? [];
                  return (
                    <div key={provider} className="space-y-1.5">
                      <p className="text-xs font-semibold text-ink">
                        {providerLabel(provider)}{" "}
                        <span className="font-mono text-[10px] text-muted">{provider}</span>
                      </p>
                      {providerModels.length === 0 && !modelsLoading && (
                        <p className="text-[11px] leading-4 text-muted">
                          Model belum terambil untuk provider ini — pakai Model ID Kustom di bawah.
                        </p>
                      )}
                      <div className="space-y-1">
                        {providerModels.map((model) => {
                          const isActive =
                            selection?.provider === provider && selection.model === model.id;
                          const isPending =
                            pending?.provider === provider && pending.model === model.id;
                          return (
                            <button
                              key={model.id}
                              type="button"
                              aria-pressed={isActive || isPending}
                              disabled={saving}
                              onClick={() => handlePickModel(provider, model)}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs cursor-pointer disabled:opacity-60 ${
                                isActive || isPending
                                  ? "border-primary bg-primary-soft/40 text-ink"
                                  : "border-border bg-canvas text-ink hover:bg-sand"
                              }`}
                            >
                              <span className="min-w-0">
                                <span className="block truncate font-semibold">{model.name}</span>
                                <span className="block truncate font-mono text-[10px] text-muted">
                                  {model.id}
                                </span>
                              </span>
                              {model.reasoning && (
                                <StatusPill tone="primary">Reasoning</StatusPill>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {showEffort && effortTarget && (
                <div className="space-y-2 rounded-lg bg-sand p-3">
                  <p className={LABEL_CLASSES}>Tingkat berpikir (effort)</p>
                  <div role="group" aria-label="Tingkat berpikir" className="flex gap-1.5">
                    {EFFORT_LEVELS.map((level) => (
                      <button
                        key={level}
                        type="button"
                        aria-pressed={effort === level}
                        disabled={saving}
                        onClick={() => {
                          setEffort(level);
                          if (!pending) {
                            void saveSelection(effortTarget, true, level);
                          }
                        }}
                        className={`min-h-8 rounded-md px-3 py-1 text-xs font-semibold capitalize cursor-pointer disabled:opacity-60 ${
                          effort === level
                            ? "border border-border bg-surface text-primary"
                            : "border border-transparent text-muted hover:text-ink"
                        }`}
                      >
                        {level}
                      </button>
                    ))}
                  </div>
                  {pending && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void saveSelection(pending, true)}
                      className="w-full rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer"
                    >
                      {saving ? "Menyimpan…" : "Gunakan Model Ini"}
                    </button>
                  )}
                </div>
              )}

              <div className="space-y-1.5 border-t border-border pt-3">
                <label htmlFor="model-switcher-custom" className={LABEL_CLASSES}>
                  Model ID Kustom
                  {effortTarget ? ` (${providerLabel(effortTarget.provider)})` : ""}
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="model-switcher-custom"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={customModelId}
                    onChange={(event) => setCustomModelId(event.target.value)}
                    disabled={saving}
                    placeholder="model-id-kustom"
                    className={`${INPUT_CLASSES} min-w-0 flex-1`}
                  />
                  <button
                    type="button"
                    disabled={!customModelId.trim() || saving}
                    onClick={handlePickCustom}
                    className="shrink-0 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer"
                  >
                    Gunakan
                  </button>
                </div>
              </div>
            </>
          )}

          {error && !statusError && (
            <p role="alert" className="text-xs leading-5 text-danger">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
