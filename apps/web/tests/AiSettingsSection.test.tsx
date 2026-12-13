import type * as ClientModule from "../src/api/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hookHarness, renderSettled, resetHookHarness } from "./helpers/hooks";

const { getAiStatusMock, listAiProvidersMock, listAiModelsMock } = vi.hoisted(() => ({
  getAiStatusMock: vi.fn(),
  listAiProvidersMock: vi.fn(),
  listAiModelsMock: vi.fn()
}));


vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getAiStatus: getAiStatusMock,
      listAiProviders: listAiProvidersMock,
      listAiModels: listAiModelsMock
    },
    updateAiSelectionSettings: vi.fn().mockResolvedValue({}),
    updateAvailabilityProfile: vi.fn().mockResolvedValue({}),
    createPairingToken: vi.fn()
  };
});

// Dynamic import: vi.mock factories run before the file's static imports.
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  const { installReactHookMock } = await import("./helpers/hooks");
  return { ...actual, ...installReactHookMock(actual) };
});

import { AiSettingsSection, sortProvidersPopularFirst } from "../src/components/AiSettingsSection";
import { updateAiSelectionSettings } from "../src/api/client";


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

const DEFAULT_PROVIDERS = [
  "anthropic",
  "opencode-go",
  "openai",
  "cerebras",
  "google",
  "openrouter"
];

type Overrides = { temperature?: number; max_output_tokens?: number; thinking_level?: string };
type StatusExtras = {
  providers: Array<{ provider: string; type: "api_key"; configured: true }>;
  selection: {
    provider: string;
    model: string;
    mode?: "auto" | "manual";
    overrides?: Overrides;
    reasoning?: boolean;
    contextWindow?: number;
  } | null;
  mode?: "auto" | "manual";
  overrides?: Overrides;
  resolved_defaults?: Record<string, unknown>;
};

function aiStatus(extras: Partial<StatusExtras> = {}): StatusExtras {
  return { providers: [], selection: null, ...extras };
}

function renderTree(): Promise<unknown> {
  return renderSettled(hookHarness, () => AiSettingsSection());
}

function renderHtml(): Promise<string> {
  return renderSettled(hookHarness, () => renderToStaticMarkup(<AiSettingsSection />));
}

describe("AiSettingsSection M3 audit polish", () => {
  beforeEach(() => {
    resetHookHarness(hookHarness);
    vi.clearAllMocks();
    listAiProvidersMock.mockResolvedValue({ providers: DEFAULT_PROVIDERS });
    listAiModelsMock.mockResolvedValue({
      provider: "openai",
      models: [{ id: "gpt-4o-mini", name: "GPT-4o mini", contextWindow: 128000 }]
    });
    getAiStatusMock.mockResolvedValue(aiStatus());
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

  it("hides model selection, test connection, and unsaved badge until a credential is configured for the selected provider", async () => {
    const html = await renderHtml();

    expect(html).toContain("Pengaturan AI dan BYOK");
    expect(html).toContain("API key AI belum diatur");
    expect(html).toContain("Simpan Kunci");
    expect(html).toContain("Simpan kunci API di atas untuk memilih model dan menguji koneksi.");
    expect(html).not.toContain("Pilihan model belum disimpan");
    expect(html).not.toContain("Simpan Pilihan Model");
    expect(html).not.toContain("Test Connection");
  });

  it("unlocks model selection, test connection, and unsaved badge once the selected provider has a configured key", async () => {
    getAiStatusMock.mockResolvedValue(
      aiStatus({
        providers: [{ provider: "opencode-go", type: "api_key", configured: true }],
        selection: { provider: "opencode-go", model: "glm-4" }
      })
    );
    listAiModelsMock.mockResolvedValue({
      provider: "opencode-go",
      models: [{ id: "glm-5", name: "GLM 5", contextWindow: 128000 }]
    });

    const html = await renderHtml();

    expect(html).toContain("Terkonfigurasi · belum diuji");
    expect(html).toContain("Hapus Kunci");
    expect(html).toContain("Simpan Pilihan Model");
    expect(html).toContain("Pilihan model belum disimpan");
    expect(html).toContain("Test Connection");
  });

  it("shows capability badges and disables temperature for a reasoning model", async () => {
    getAiStatusMock.mockResolvedValue(
      aiStatus({
        providers: [{ provider: "openai", type: "api_key", configured: true }],
        mode: "manual",
        selection: { provider: "openai", model: "o3-mini" }
      })
    );
    listAiModelsMock.mockResolvedValue({
      provider: "openai",
      models: [{ id: "o3-mini", name: "o3 mini", contextWindow: 200000, reasoning: true }]
    });

    const tree = await renderTree();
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

  it("summarizes resolved defaults in auto mode and hides manual overrides", async () => {
    getAiStatusMock.mockResolvedValue(
      aiStatus({
        providers: [{ provider: "openai", type: "api_key", configured: true }],
        mode: "auto",
        selection: { provider: "openai", model: "gpt-4o-mini" },
        resolved_defaults: {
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
    );

    const tree = await renderTree();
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
    getAiStatusMock.mockResolvedValue(
      aiStatus({
        providers: [{ provider: "openai", type: "api_key", configured: true }],
        mode: "manual",
        overrides: { temperature: 0.9, max_output_tokens: 2048, thinking_level: "medium" },
        selection: { provider: "openai", model: "o3-mini", reasoning: true }
      })
    );
    listAiModelsMock.mockResolvedValue({
      provider: "openai",
      models: [{ id: "o3-mini", name: "o3 mini", contextWindow: 200000, reasoning: true }]
    });

    const tree = await renderTree();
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
