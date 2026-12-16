import { useCallback, useEffect, useRef, useState } from "react";
import type { AiModelInfo, AiSelection } from "@malamin/core";
import { api, ApiError } from "../api/client";
import {
  listModelsCompat,
  providerLabel,
  putSelectionCompat,
  type ProviderCredentialStatusExt
} from "./AiSettingsSection";
import { RefreshIcon } from "./Icons";
import { INPUT_CLASSES, StatusPill } from "./ui";

export interface ModelSwitcherSelection {
  provider: string;
  model: string;
}

export type ModelSwitcherPlacement = "top" | "bottom" | "auto";

export interface ModelSwitcherProps {
  /** Called after a new selection is saved successfully. */
  onChanged?: (selection: ModelSwitcherSelection) => void;
  className?: string;
  /** Popover direction; "auto" flips upward when space below is insufficient. */
  placement?: ModelSwitcherPlacement;
}

type ThinkingLevel = "low" | "medium" | "high";
const EFFORT_LEVELS: ThinkingLevel[] = ["low", "medium", "high"];
const POPOVER_APPROX_HEIGHT = 360;

type SelectionExt = AiSelection & { reasoning?: boolean; overrides?: { thinking_level?: string } };

// Same single-highlight treatment as ModelSelect's search input: strip
// `focus:border-primary` so the global `:focus-visible` outline is the
// only focus highlight — no stacked second border under the outline.
const SEARCH_INPUT_CLASSES = INPUT_CLASSES.split(" ")
  .filter((cls) => cls !== "" && cls !== "focus:border-primary")
  .join(" ");

/**
 * Self-contained model chip + popover for Quick Prompt and Chat.
 * Fetches its own status (configured providers + active selection) and,
 * when opened, the live model list per configured provider (cached for
 * this mount). Picking a model saves via PUT /v1/ai/selection
 * (`putAiSelection` when the client provides it, else the existing
 * `saveAiSelection`), then fires `onChanged`.
 */
export function ModelSwitcher({
  onChanged,
  className = "",
  placement = "auto"
}: ModelSwitcherProps) {
  const [selection, setSelection] = useState<SelectionExt | null>(null);
  const [configuredProviders, setConfiguredProviders] = useState<string[]>([]);
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, AiModelInfo[]>>({});
  const [modelsLoading, setModelsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [pending, setPending] = useState<ModelSwitcherSelection & { reasoning: boolean } | null>(null);
  const [effort, setEffort] = useState<ThinkingLevel>("medium");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolvedPlacement, setResolvedPlacement] = useState<"top" | "bottom">(
    placement === "top" ? "top" : "bottom"
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const resolvePlacement = useCallback((): "top" | "bottom" => {
    if (placement === "top") return "top";
    if (placement === "bottom") return "bottom";
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0 || typeof window === "undefined") return "bottom";
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    return spaceBelow < POPOVER_APPROX_HEIGHT && spaceAbove > spaceBelow ? "top" : "bottom";
  }, [placement]);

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
    setResolvedPlacement(resolvePlacement());
    if (typeof window === "undefined") return;
    const onResize = () => setResolvedPlacement(resolvePlacement());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open, resolvePlacement]);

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

  const loadModelsForOpen = useCallback(
    async (options?: { force?: boolean }) => {
      const force = options?.force ?? false;
      if (configuredProviders.length === 0) return;
      setModelsLoading(true);
      setError(null);
      let failed = false;
      try {
        const entries = await Promise.all(
          configuredProviders.map(async (provider) => {
            if (!force && modelsByProvider[provider])
              return [provider, modelsByProvider[provider]] as const;
            try {
              const res = await listModelsCompat(provider, force);
              return [provider, res.models] as const;
            } catch {
              failed = true;
              return [provider, [] as AiModelInfo[]] as const;
            }
          })
        );
        setModelsByProvider((prev) => {
          const next = { ...prev };
          for (const [provider, list] of entries) next[provider] = list;
          return next;
        });
        if (failed) setError("Gagal memuat daftar model AI. Coba muat ulang.");
      } finally {
        setModelsLoading(false);
      }
    },
    [configuredProviders, modelsByProvider]
  );

  // Initialise effort from the saved selection when the popover opens.
  useEffect(() => {
    if (!open) return;
    setSearchQuery("");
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

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const matchesSearch = (model: AiModelInfo) =>
    `${model.id} ${model.name ?? ""}`.toLowerCase().includes(normalizedQuery);
  const filteredModelsCount = normalizedQuery
    ? configuredProviders.reduce(
        (total, provider) =>
          total + (modelsByProvider[provider] ?? []).filter(matchesSearch).length,
        0
      )
    : 0;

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

  const chipLabel = selection
    ? `${providerLabel(selection.provider)} · ${selection.model}`
    : statusLoaded && configuredProviders.length === 0
      ? "AI · Belum dipilih"
      : "AI · Model";

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          selection
            ? `Model AI aktif: ${selection.provider} ${selection.model}. Ganti model`
            : "Pilih model AI"
        }
        onClick={() => {
          const nextOpen = !open;
          if (nextOpen) setResolvedPlacement(resolvePlacement());
          setOpen(nextOpen);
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
          data-placement={resolvedPlacement}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setOpen(false);
            }
          }}
          className={`absolute left-0 z-50 w-72 max-w-[calc(100vw-2rem)] space-y-2.5 rounded-xl border border-border bg-surface p-3 shadow-xl sm:w-80 ${
            resolvedPlacement === "top" ? "bottom-full mb-2" : "top-full mt-2"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink">Model AI</h3>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Muat ulang daftar model"
                title="Muat ulang daftar model"
                disabled={modelsLoading || saving}
                onClick={() => void loadModelsForOpen({ force: true })}
                className="cursor-pointer rounded-lg border border-border p-1.5 text-muted hover:text-ink disabled:opacity-60"
              >
                <RefreshIcon size={14} />
              </button>
              <button
                type="button"
                aria-label="Tutup pilihan model"
                onClick={() => setOpen(false)}
                className="cursor-pointer rounded-lg border border-border px-2 py-1 text-xs text-muted hover:text-ink"
              >
                ×
              </button>
            </div>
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
              <input
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Cari model..."
                aria-label="Cari model"
                className={`${SEARCH_INPUT_CLASSES} min-w-0`}
              />
              {modelsLoading && <p className="text-xs text-muted">Memuat daftar model…</p>}
              <div className="thin-scroll max-h-56 space-y-3 overflow-y-auto overscroll-contain pr-1">
                {configuredProviders.map((provider) => {
                  const providerAll = modelsByProvider[provider] ?? [];
                  const providerModels = normalizedQuery
                    ? providerAll.filter(matchesSearch)
                    : providerAll;
                  if (normalizedQuery && providerModels.length === 0) return null;
                  return (
                    <div key={provider} className="space-y-1">
                      <p className="px-1 text-[11px] font-semibold text-muted">
                        {providerLabel(provider)}
                      </p>
                      {providerAll.length === 0 && !modelsLoading && !normalizedQuery && (
                        <p className="px-1 text-[11px] leading-4 text-muted">
                          Model belum tersedia — periksa API key di Pengaturan → AI &amp; BYOK.
                        </p>
                      )}
                      <div className="flex flex-col gap-0.5">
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
                              className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs disabled:opacity-60 ${
                                isActive
                                  ? "bg-primary font-semibold text-surface"
                                  : isPending
                                    ? "bg-primary-soft/60 font-semibold text-ink"
                                    : "text-ink hover:bg-sand"
                              }`}
                            >
                              <span className="min-w-0 flex-1 truncate">
                                <span className="font-semibold">{model.name}</span>
                                {model.name !== model.id && (
                                  <span
                                    className={`ml-1.5 font-mono text-[10px] ${
                                      isActive ? "text-surface/70" : "text-muted"
                                    }`}
                                  >
                                    {model.id}
                                  </span>
                                )}
                              </span>
                              {model.reasoning && (
                                <span
                                  className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                    isActive
                                      ? "bg-surface/20 text-surface"
                                      : "bg-primary-soft text-primary"
                                  }`}
                                >
                                  Reasoning
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                {normalizedQuery && !modelsLoading && filteredModelsCount === 0 && (
                  <p className="px-1 py-2 text-xs text-muted">Tidak ada model yang cocok</p>
                )}
              </div>

              {showEffort && effortTarget && (
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-muted">Effort</span>
                    <div
                      role="group"
                      aria-label="Tingkat berpikir"
                      className="inline-flex rounded-full border border-border bg-canvas p-0.5"
                    >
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
                          className={`min-h-7 cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize disabled:opacity-60 ${
                            effort === level
                              ? "bg-primary text-surface"
                              : "text-muted hover:text-ink"
                          }`}
                        >
                          {level === "medium" ? "Med" : level}
                        </button>
                      ))}
                    </div>
                  </div>
                  {pending && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void saveSelection(pending, true)}
                      className="mt-2 w-full cursor-pointer rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
                    >
                      {saving ? "Menyimpan…" : "Gunakan Model Ini"}
                    </button>
                  )}
                </div>
              )}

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
