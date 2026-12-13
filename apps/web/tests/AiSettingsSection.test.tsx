import type * as ClientModule from "../src/api/client";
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

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return {
    ...actual,
    updateAiSelectionSettings: vi.fn().mockResolvedValue({}),
    updateAvailabilityProfile: vi.fn().mockResolvedValue({}),
    createPairingToken: vi.fn()
  };
});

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
import { updateAiSelectionSettings } from "../src/api/client";
import type { AiPolicyState } from "../src/components/AiSettingsSection";

interface TestElement {
  type?: unknown;
  props?: Record<string, unknown>;
}

function findElement(
  node: unknown,
  predicate: (element: TestElement) => boolean
): TestElement | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
    return null;
  }
  const element = node as TestElement;
  if (predicate(element)) return element;
  const children = element.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
  } else if (children) {
    return findElement(children, predicate);
  }
  return null;
}

function collectText(node: unknown): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(" ");
  const element = node as TestElement;
  return collectText(element.props?.children);
}

function findButtonWithClick(tree: unknown, label: string): TestElement | null {
  return findElement(
    tree,
    (element) =>
      typeof element.type === "function" &&
      typeof element.props?.onClick === "function" &&
      collectText(element.props?.children).includes(label)
  );
}

function defaultPolicy(overrides: Partial<AiPolicyState> = {}): AiPolicyState {
  return {
    mode: "auto",
    overrides: {},
    resolvedDefaults: null,
    reasoning: false,
    ...overrides
  };
}

function seedAiStates(opts: {
  configured: boolean;
  provider?: string;
  model?: string;
  savedSelection?: { provider: string; model: string } | null;
  policy?: AiPolicyState;
  advancedOpen?: boolean;
}) {
  const provider = opts.provider ?? "openai";
  const model = opts.model ?? "gpt-4o-mini";
  // Hook order in AiSettingsSection:
  // 0: loading, 1: error, 2: success, 3: providers, 4: providerQuery,
  // 5: configuredProviders, 6: savedSelection, 7: selectedProvider, 8: selectedModel, 9: models,
  // 10: modelsLoading, 11: apiKeyInput, 12: savingKey, 13: savingSelection,
  // 14: deleteTargetProvider, 15: deletingKey, 16: testingConnection, 17: connectionResult,
  // 18: aiPolicy, 19: advancedOpen, 20: savingPolicy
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
  harness.states[18] = opts.policy ?? defaultPolicy();
  harness.states[19] = opts.advancedOpen ?? true;
  harness.states[20] = false;
}

function renderTree(): unknown {
  harness.active = true;
  harness.hookIndex = 0;
  const tree = AiSettingsSection();
  harness.active = false;
  return tree;
}

describe("AiSettingsSection M3 audit polish", () => {
  beforeEach(() => {
    harness.active = false;
    harness.hookIndex = 0;
    harness.states = [];
    harness.refs = [];
    harness.memos = [];
    harness.callbacks = [];
    vi.clearAllMocks();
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
    expect(html).toContain("API key AI belum diatur");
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

  it("shows capability badges and disables temperature for a reasoning model", () => {
    seedAiStates({
      configured: true,
      provider: "openai",
      model: "o3-mini",
      policy: defaultPolicy({ mode: "manual", reasoning: true })
    });
    harness.states[9] = [
      { id: "o3-mini", name: "o3 mini", contextWindow: 200000, reasoning: true }
    ];

    const tree = renderTree();
    const temperature = findElement(
      tree,
      (element) => element.props?.id === "ai-override-temperature"
    );
    const text = collectText(tree).replace(/\s+/g, " ");

    expect(temperature).not.toBeNull();
    expect(temperature!.props?.disabled).toBe(true);
    expect(text).toContain("Reasoning");
    expect(text).toContain("Konteks 200K token");
    expect(text).toContain("Model reasoning tidak memakai temperature");
  });

  it("summarizes resolved defaults in auto mode and hides manual overrides", () => {
    seedAiStates({
      configured: true,
      policy: defaultPolicy({
        mode: "auto",
        resolvedDefaults: {
          quick: {
            maxTokens: 4096,
            temperature: 0.2,
            thinkingLevel: "off",
            contextProfile: "standard"
          },
          chat: {
            maxTokens: 8192,
            thinkingLevel: "low",
            contextProfile: "compact"
          }
        }
      })
    });

    const tree = renderTree();
    const text = collectText(tree);

    expect(text).toContain("Quick");
    expect(text).toContain("Chat");
    expect(text).toContain("maks 4096 token");
    expect(text).toContain("suhu 0.2");
    expect(text).toContain("thinking low");
    expect(
      findElement(tree, (element) => element.props?.id === "ai-override-temperature")
    ).toBeNull();
  });

  it("saves manual overrides through the contract wrapper and drops temperature for reasoning models", async () => {
    seedAiStates({
      configured: true,
      provider: "openai",
      model: "o3-mini",
      policy: defaultPolicy({
        mode: "manual",
        reasoning: true,
        overrides: { temperature: 0.9, max_output_tokens: 2048, thinking_level: "medium" }
      })
    });

    const tree = renderTree();
    const save = findButtonWithClick(tree, "Simpan Parameter AI");
    expect(save).not.toBeNull();
    await (save!.props!.onClick as () => Promise<void>)();

    expect(updateAiSelectionSettings).toHaveBeenCalledWith({
      provider: "openai",
      model: "o3-mini",
      mode: "manual",
      overrides: { max_output_tokens: 2048, thinking_level: "medium" }
    });
  });
});
