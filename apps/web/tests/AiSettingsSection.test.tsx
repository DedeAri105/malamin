// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { AiSettingsSection, sortProvidersPopularFirst } from "../src/components/AiSettingsSection";
import { updateAiSelectionSettings } from "../src/api/client";

afterEach(cleanup);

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

async function renderSection() {
  render(<AiSettingsSection />);
  await screen.findByRole("region", { name: "Pengaturan AI dan BYOK" });
}

describe("AiSettingsSection M3 audit polish", () => {
  beforeEach(() => {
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
    await renderSection();
    await screen.findByText("API key AI belum diatur");

    expect(screen.getByText("API key AI belum diatur")).toBeTruthy();
    expect(screen.getByText("Simpan Kunci")).toBeTruthy();
    expect(
      screen.getByText("Simpan kunci API di atas untuk memilih model dan menguji koneksi.")
    ).toBeTruthy();
    expect(screen.queryByText("Pilihan model belum disimpan")).toBeNull();
    expect(screen.queryByText("Simpan Pilihan Model")).toBeNull();
    expect(screen.queryByText("Test Connection")).toBeNull();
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

    await renderSection();

    expect(await screen.findByText("Terkonfigurasi · belum diuji")).toBeTruthy();
    expect(screen.getByText("Hapus Kunci")).toBeTruthy();
    expect(screen.getByText("Simpan Pilihan Model")).toBeTruthy();
    expect(screen.getAllByText("Pilihan model belum disimpan").length).toBeGreaterThan(0);
    expect(screen.getByText("Test Connection")).toBeTruthy();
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

    await renderSection();
    await screen.findByText(/Reasoning/);

    const temperature = document.getElementById(
      "ai-override-temperature"
    ) as HTMLInputElement | null;
    expect(temperature).not.toBeNull();
    expect(temperature!.disabled).toBe(true);
    expect(screen.getByText(/Konteks 200K token/)).toBeTruthy();
    expect(screen.getByText(/Model reasoning tidak memakai temperature/)).toBeTruthy();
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

    await renderSection();
    await screen.findByText(/maks 4096 token/);

    expect(screen.getByText("Quick")).toBeTruthy();
    expect(screen.getByText("Chat")).toBeTruthy();
    expect(screen.getByText(/suhu 0.2/)).toBeTruthy();
    expect(screen.getByText(/thinking low/)).toBeTruthy();
    expect(document.getElementById("ai-override-temperature")).toBeNull();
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

    await renderSection();
    fireEvent.click(await screen.findByText("Simpan Parameter AI"));

    expect(updateAiSelectionSettings).toHaveBeenCalledWith({
      provider: "openai",
      model: "o3-mini",
      mode: "manual",
      overrides: { max_output_tokens: 2048, thinking_level: "medium" }
    });
  });
});
