import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { harness } = vi.hoisted(() => ({
  harness: {
    active: false,
    hookIndex: 0,
    states: [] as unknown[],
    refs: [] as Array<{ current: unknown }>,
    memos: [] as Array<{ deps: unknown[] | undefined; value: unknown }>,
    callbacks: [] as Array<{ deps: unknown[] | undefined; fn: unknown }>
  }
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      if (!harness.active) return actual.useState(initial);
      const idx = harness.hookIndex++;
      if (!(idx in harness.states)) {
        harness.states[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const current = harness.states[idx] as T;
        harness.states[idx] =
          typeof next === "function" ? (next as (prev: T) => T)(current) : next;
      };
      return [harness.states[idx] as T, setState] as const;
    },
    useRef<T>(initial: T) {
      if (!harness.active) return actual.useRef(initial);
      const idx = harness.hookIndex++;
      if (!(idx in harness.refs)) {
        harness.refs[idx] = { current: initial };
      }
      return harness.refs[idx] as { current: T };
    },
    useMemo<T>(factory: () => T, deps?: unknown[]) {
      if (!harness.active) return actual.useMemo(factory, deps ?? []);
      const idx = harness.hookIndex++;
      const prev = harness.memos[idx];
      const unchanged =
        prev &&
        deps &&
        prev.deps &&
        deps.length === prev.deps.length &&
        deps.every((d, i) => Object.is(d, prev.deps![i]));
      if (!unchanged) {
        harness.memos[idx] = { deps, value: factory() };
      }
      return harness.memos[idx]!.value as T;
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps?: unknown[]) {
      if (!harness.active) return actual.useCallback(fn, deps ?? []);
      const idx = harness.hookIndex++;
      const prev = harness.callbacks[idx];
      const unchanged =
        prev &&
        deps &&
        prev.deps &&
        deps.length === prev.deps.length &&
        deps.every((d, i) => Object.is(d, prev.deps![i]));
      if (!unchanged) {
        harness.callbacks[idx] = { deps, fn };
      }
      return harness.callbacks[idx]!.fn as T;
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      if (!harness.active) return actual.useEffect(effect, deps);
    }
  };
});

import { AiSettingsSection, sortProvidersPopularFirst } from "../src/components/AiSettingsSection";

function seedAiStates(opts: {
  configured: boolean;
  provider?: string;
  model?: string;
  savedSelection?: { provider: string; model: string } | null;
}) {
  const provider = opts.provider ?? "openai";
  const model = opts.model ?? "gpt-4o-mini";
  // Hook order in AiSettingsSection:
  // 0: loading, 1: error, 2: success, 3: providers, 4: providerQuery,
  // 5: configuredProviders, 6: savedSelection, 7: selectedProvider, 8: selectedModel, 9: models
  harness.states[0] = false;
  harness.states[1] = null;
  harness.states[2] = null;
  harness.states[3] = ["anthropic", "opencode-go", "openai", "cerebras", "google", "openrouter"];
  harness.states[4] = "";
  harness.states[5] = opts.configured
    ? [{ provider, type: "api_key", configured: true }]
    : [];
  harness.states[6] = opts.savedSelection ?? null;
  harness.states[7] = provider;
  harness.states[8] = model;
  harness.states[9] = [{ id: model, name: "GPT-4o mini", contextWindow: 128000 }];
}

describe("AiSettingsSection M3 audit polish", () => {
  beforeEach(() => {
    harness.active = false;
    harness.hookIndex = 0;
    harness.states = [];
    harness.refs = [];
    harness.memos = [];
    harness.callbacks = [];
  });

  it("orders popular providers first, followed by alphabetical", () => {
    const sorted = sortProvidersPopularFirst([
      "xai",
      "google",
      "cerebras",
      "openai",
      "opencode-go",
      "anthropic",
      "openrouter"
    ]);
    expect(sorted).toEqual([
      "openai",
      "anthropic",
      "google",
      "openrouter",
      "opencode-go",
      "cerebras",
      "xai"
    ]);
  });

  it("hides model selection, test connection, and unsaved badge until a credential is configured for the selected provider", () => {
    seedAiStates({ configured: false, provider: "openai" });
    harness.active = true;
    harness.hookIndex = 0;
    const html = renderToStaticMarkup(<AiSettingsSection />);
    harness.active = false;

    expect(html).toContain("Pengaturan AI dan BYOK");
    expect(html).toContain("Mode lokal aktif");
    expect(html).toContain("Simpan Kunci");
    expect(html).toContain("Simpan kunci API di atas untuk memilih model dan menguji koneksi.");
    expect(html).not.toContain("Pilihan model belum disimpan");
    expect(html).not.toContain("Simpan Pilihan Model");
    expect(html).not.toContain("Test Connection");
  });

  it("unlocks model selection, test connection, and unsaved badge once the selected provider has a configured key", () => {
    seedAiStates({
      configured: true,
      provider: "opencode-go",
      model: "glm-5",
      savedSelection: null
    });
    harness.active = true;
    harness.hookIndex = 0;
    const html = renderToStaticMarkup(<AiSettingsSection />);
    harness.active = false;

    expect(html).toContain("Terkonfigurasi · belum diuji");
    expect(html).toContain("Hapus Kunci");
    expect(html).toContain("Simpan Pilihan Model");
    expect(html).toContain("Pilihan model belum disimpan");
    expect(html).toContain("Test Connection");
  });
});
