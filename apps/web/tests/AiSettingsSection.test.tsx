// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  getAiStatusMock,
  listAiProvidersMock,
  listAiModelsMock,
  putCredentialMock,
  putSelectionMock,
  testConnectionMock,
  deleteCredentialMock
} = vi.hoisted(() => ({
  getAiStatusMock: vi.fn(),
  listAiProvidersMock: vi.fn(),
  listAiModelsMock: vi.fn(),
  putCredentialMock: vi.fn(),
  putSelectionMock: vi.fn(),
  testConnectionMock: vi.fn(),
  deleteCredentialMock: vi.fn()
}));

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getAiStatus: getAiStatusMock,
      listAiProviders: listAiProvidersMock,
      listAiModels: listAiModelsMock,
      putAiCredential: putCredentialMock,
      saveAiCredential: putCredentialMock,
      putAiSelection: putSelectionMock,
      saveAiSelection: putSelectionMock,
      testConnection: testConnectionMock,
      testAiConnection: testConnectionMock,
      deleteAiCredential: deleteCredentialMock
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
  "google",
  "openrouter",
  "groq",
  "custom-openai"
];

type Overrides = { temperature?: number; max_output_tokens?: number; thinking_level?: string };
type ProviderStatus = {
  provider: string;
  type: "api_key";
  configured: boolean;
  verification_status?: "untested" | "verified" | "failed";
  verified_at?: string | null;
  last_error_category?: string | null;
  last_latency_ms?: number | null;
};
type StatusExtras = {
  providers: ProviderStatus[];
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

const CHECKED_AT = "2026-12-14T09:30:00.000Z";

async function renderSection() {
  render(<AiSettingsSection />);
  await screen.findByRole("region", { name: "Pengaturan AI dan BYOK" });
}

describe("AiSettingsSection Gelombang 2", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listAiProvidersMock.mockResolvedValue({ providers: DEFAULT_PROVIDERS });
    listAiModelsMock.mockImplementation(async (provider: string) => ({
      provider,
      source: "live",
      fetched_at: CHECKED_AT,
      models:
        provider === "custom-openai"
          ? []
          : [{ id: "gpt-4o-mini", name: "GPT-4o mini", contextWindow: 128000 }]
    }));
    getAiStatusMock.mockResolvedValue(aiStatus());
    putCredentialMock.mockResolvedValue({ provider: "custom-openai", configured: true });
    putSelectionMock.mockImplementation(async (payload: { provider: string; model: string }) => ({
      provider: payload.provider,
      model: payload.model
    }));
    testConnectionMock.mockResolvedValue({
      status: "connected",
      provider: "openai",
      model: "gpt-4o-mini",
      message: "OK",
      checked_at: CHECKED_AT,
      category: undefined,
      latency_ms: 842,
      verified: true
    });
  });

  it("orders curated providers with opencode-go first and custom-openai last", () => {
    const sorted = sortProvidersPopularFirst([
      "xai",
      "google",
      "custom-openai",
      "opencode-go",
      "anthropic",
      "openai",
      "deepseek"
    ]);
    expect(sorted).toEqual([
      "opencode-go",
      "openai",
      "anthropic",
      "google",
      "deepseek",
      "xai",
      "custom-openai"
    ]);
  });

  it("shows the unconfigured badge and the three BYOK stages before any credential exists", async () => {
    await renderSection();
    await screen.findByText("API key AI belum diatur");
    expect(screen.getAllByText("Belum dikonfigurasi").length).toBeGreaterThan(0);
    expect(screen.getByText("1. Simpan Kunci & Muat Model")).toBeTruthy();
    expect(screen.getByText("2. Pilih Model")).toBeTruthy();
    expect(screen.getByText("3. Simpan & Uji Koneksi")).toBeTruthy();
    expect(screen.getByText("Simpan Kunci & Muat Model")).toBeTruthy();
    expect(screen.getByText("Muat ulang model")).toBeTruthy();
    expect((screen.getByText("Simpan & Uji Koneksi") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByLabelText("Model ID Kustom")).toBeTruthy();
    expect(screen.queryByText("Test Connection")).toBeNull();
    expect(screen.queryByText("Simpan Kunci")).toBeNull();
  });

  it("shows Tersimpan · Belum teruji for a configured but untested provider", async () => {
    getAiStatusMock.mockResolvedValue(
      aiStatus({
        providers: [
          { provider: "openai", type: "api_key", configured: true, verification_status: "untested" }
        ],
        selection: { provider: "openai", model: "gpt-4o-mini" }
      })
    );
    await renderSection();
    expect((await screen.findAllByText("Tersimpan · Belum teruji")).length).toBeGreaterThan(0);
    expect(screen.getByText("Hapus Kunci")).toBeTruthy();
  });

  it("shows Tersimpan · Gagal with category and latency for a failed verification", async () => {
    getAiStatusMock.mockResolvedValue(
      aiStatus({
        providers: [
          {
            provider: "openai",
            type: "api_key",
            configured: true,
            verification_status: "failed",
            last_error_category: "auth",
            last_latency_ms: 210,
            verified_at: CHECKED_AT
          }
        ],
        selection: { provider: "openai", model: "gpt-4o-mini" }
      })
    );
    await renderSection();
    expect((await screen.findAllByText("Tersimpan · Gagal")).length).toBeGreaterThan(0);
    expect(screen.getByText(/Kunci API ditolak/)).toBeTruthy();
    expect(screen.getByText(/210 ms/)).toBeTruthy();
  });

  it("shows Terhubung & Terverifikasi with verified_at and latency for a verified provider", async () => {
    getAiStatusMock.mockResolvedValue(
      aiStatus({
        providers: [
          {
            provider: "openai",
            type: "api_key",
            configured: true,
            verification_status: "verified",
            verified_at: CHECKED_AT,
            last_latency_ms: 842
          }
        ],
        selection: { provider: "openai", model: "gpt-4o-mini" }
      })
    );
    await renderSection();
    expect((await screen.findAllByText("Terhubung & Terverifikasi")).length).toBeGreaterThan(0);
    expect(screen.getByText(/842 ms/)).toBeTruthy();
  });

  it("saves custom-openai with only a base URL and a custom model id (no api key)", async () => {
    await renderSection();
    await screen.findByText("API key AI belum diatur");

    fireEvent.click(screen.getByText("Lokal / Custom OpenAI-Compatible"));
    fireEvent.change(screen.getByLabelText(/Base URL/), {
      target: { value: "http://localhost:11434/v1" }
    });
    fireEvent.change(screen.getByLabelText("Model ID Kustom"), {
      target: { value: "llama3.1:8b" }
    });

    // Tahap 1 saves the credential and refreshes models — no connection test yet.
    fireEvent.click(screen.getByText("Simpan Kunci & Muat Model"));
    expect(await screen.findByText(/daftar model dimuat ulang/)).toBeTruthy();
    expect(putCredentialMock).toHaveBeenCalledWith("custom-openai", {
      base_url: "http://localhost:11434/v1"
    });
    const credentialPayload = putCredentialMock.mock.calls[0][1] as Record<string, unknown>;
    expect("api_key" in credentialPayload).toBe(false);
    expect(listAiModelsMock).toHaveBeenCalledWith("custom-openai", true);
    expect(putSelectionMock).not.toHaveBeenCalled();
    expect(testConnectionMock).not.toHaveBeenCalled();

    // Tahap 3 saves the selection (with the active mode) and tests the connection.
    fireEvent.click(screen.getByText("Simpan & Uji Koneksi"));

    expect(await screen.findByText(/Terhubung & Terverifikasi/)).toBeTruthy();
    expect(putSelectionMock).toHaveBeenCalledWith({
      provider: "custom-openai",
      model: "llama3.1:8b",
      mode: "auto"
    });
    expect(testConnectionMock).toHaveBeenCalledWith({
      provider: "custom-openai",
      model: "llama3.1:8b"
    });
  });

  it("refreshes the live model list with listAiModels refresh=true", async () => {
    getAiStatusMock.mockResolvedValue(
      aiStatus({
        providers: [{ provider: "openai", type: "api_key", configured: true }],
        selection: { provider: "openai", model: "gpt-4o-mini" }
      })
    );
    await renderSection();
    await screen.findAllByText("Tersimpan · Belum teruji");

    listAiModelsMock.mockClear();
    fireEvent.click(screen.getByText("Muat ulang model"));

    expect(await screen.findByText("Muat ulang model")).toBeTruthy();
    expect(listAiModelsMock).toHaveBeenCalledWith("openai", true);
  });

  it("shows the Indonesian auth diagnostic with latency after a failed test", async () => {
    getAiStatusMock.mockResolvedValue(
      aiStatus({
        providers: [{ provider: "openai", type: "api_key", configured: true }],
        selection: { provider: "openai", model: "gpt-4o-mini" }
      })
    );
    testConnectionMock.mockResolvedValue({
      status: "auth",
      provider: "openai",
      model: "gpt-4o-mini",
      message: "401 Unauthorized",
      checked_at: CHECKED_AT,
      category: "auth",
      latency_ms: 45,
      verified: false
    });
    await renderSection();
    await screen.findAllByText("Tersimpan · Belum teruji");

    fireEvent.click(screen.getByText("Simpan & Uji Koneksi"));

    expect(await screen.findByText(/Kunci API ditolak — periksa kembali API key/)).toBeTruthy();
    expect(screen.getByText(/45 ms/)).toBeTruthy();
  });

  it("shows the Indonesian network diagnostic after a timeout test", async () => {
    getAiStatusMock.mockResolvedValue(
      aiStatus({
        providers: [{ provider: "openai", type: "api_key", configured: true }],
        selection: { provider: "openai", model: "gpt-4o-mini" }
      })
    );
    testConnectionMock.mockResolvedValue({
      status: "timeout",
      provider: "openai",
      model: "gpt-4o-mini",
      message: "fetch failed",
      checked_at: CHECKED_AT,
      category: "network",
      latency_ms: 3000,
      verified: false
    });
    await renderSection();
    await screen.findAllByText("Tersimpan · Belum teruji");

    fireEvent.click(screen.getByText("Simpan & Uji Koneksi"));

    expect(await screen.findByText(/Provider tidak terjangkau/)).toBeTruthy();
    expect(screen.getByText(/3000 ms/)).toBeTruthy();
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

  it("Tahap 1 saves the key and refreshes models without testing the connection", async () => {
    await renderSection();
    await screen.findByLabelText(/API Key/);

    listAiModelsMock.mockClear();
    putCredentialMock.mockClear();
    putSelectionMock.mockClear();
    testConnectionMock.mockClear();

    fireEvent.change(screen.getByLabelText(/API Key/), {
      target: { value: "sk-test-key" }
    });
    fireEvent.click(screen.getByText("Simpan Kunci & Muat Model"));

    expect(await screen.findByText(/daftar model dimuat ulang/)).toBeTruthy();
    expect(putCredentialMock).toHaveBeenCalledWith("opencode-go", { api_key: "sk-test-key" });
    expect(listAiModelsMock).toHaveBeenCalledWith("opencode-go", true);
    expect(putSelectionMock).not.toHaveBeenCalled();
    expect(testConnectionMock).not.toHaveBeenCalled();
  });

  it("does not pre-select the first model when there is no saved selection", async () => {
    await renderSection();
    const trigger = await screen.findByLabelText("Model");

    expect(trigger.textContent).toContain("Pilih model...");
    expect((screen.getByText("Simpan & Uji Koneksi") as HTMLButtonElement).disabled).toBe(true);
    expect(putSelectionMock).not.toHaveBeenCalled();
    expect(testConnectionMock).not.toHaveBeenCalled();
  });

  it("saves the model picked through ModelSelect and tests the connection in Tahap 3", async () => {
    getAiStatusMock.mockResolvedValue(
      aiStatus({
        providers: [{ provider: "openai", type: "api_key", configured: true }],
        selection: null
      })
    );
    await renderSection();

    const trigger = await screen.findByLabelText("Model");
    expect(trigger.textContent).toContain("Pilih model...");
    const saveAndTestButton = screen.getByText("Simpan & Uji Koneksi") as HTMLButtonElement;
    expect(saveAndTestButton.disabled).toBe(true);

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("option", { name: /GPT-4o mini/ }));

    expect(saveAndTestButton.disabled).toBe(false);

    fireEvent.click(saveAndTestButton);

    expect(await screen.findByText(/Terhubung & Terverifikasi/)).toBeTruthy();
    expect(putCredentialMock).not.toHaveBeenCalled();
    expect(putSelectionMock).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "openai", model: "gpt-4o-mini", mode: "auto" })
    );
    expect(testConnectionMock).toHaveBeenCalledWith({
      provider: "openai",
      model: "gpt-4o-mini"
    });
  });
});
