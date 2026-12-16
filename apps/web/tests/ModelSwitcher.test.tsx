// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getAiStatusMock, listAiModelsMock, putSelectionMock } = vi.hoisted(() => ({
  getAiStatusMock: vi.fn(),
  listAiModelsMock: vi.fn(),
  putSelectionMock: vi.fn()
}));

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getAiStatus: getAiStatusMock,
      listAiModels: listAiModelsMock,
      putAiSelection: putSelectionMock,
      saveAiSelection: putSelectionMock
    }
  };
});

import { ModelSwitcher } from "../src/components/ModelSwitcher";

afterEach(cleanup);

const MODELS_BY_PROVIDER: Record<string, Array<Record<string, unknown>>> = {
  openai: [
    { id: "gpt-4o-mini", name: "GPT-4o mini", contextWindow: 128000 },
    { id: "gpt-4o", name: "GPT-4o", contextWindow: 128000 },
    { id: "o3-mini", name: "o3 mini", contextWindow: 200000, reasoning: true }
  ],
  anthropic: [{ id: "claude-sonnet-4", name: "Claude Sonnet 4", contextWindow: 200000 }],
  google: [{ id: "gemini-2.0-flash", name: "Gemini 2.0 Flash", contextWindow: 1000000 }]
};

describe("ModelSwitcher", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAiStatusMock.mockResolvedValue({
      providers: [
        { provider: "openai", type: "api_key", configured: true, verification_status: "verified" },
        { provider: "anthropic", type: "api_key", configured: true, verification_status: "untested" },
        { provider: "google", type: "api_key", configured: false }
      ],
      selection: { provider: "openai", model: "gpt-4o-mini" }
    });
    listAiModelsMock.mockImplementation(async (provider: string) => ({
      provider,
      source: "live",
      models: MODELS_BY_PROVIDER[provider] ?? []
    }));
    putSelectionMock.mockImplementation(
      async (payload: { provider: string; model: string }) => ({
        provider: payload.provider,
        model: payload.model
      })
    );
  });

  it("chip menampilkan provider dan model aktif", async () => {
    render(<ModelSwitcher />);
    expect(await screen.findByText(/OpenAI · gpt-4o-mini/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Model AI aktif: openai gpt-4o-mini/ })).toBeTruthy();
  });

  it("popover hanya berisi provider terkonfigurasi beserta modelnya", async () => {
    render(<ModelSwitcher />);
    fireEvent.click(await screen.findByRole("button", { name: /Model AI aktif/ }));

    expect(await screen.findByText("Claude Sonnet 4")).toBeTruthy();
    expect(screen.getByText("GPT-4o")).toBeTruthy();
    expect(screen.queryByText("Gemini 2.0 Flash")).toBeNull();
    // Daftar berasal dari mock live fetch, bukan katalog statis.
    expect(screen.queryByText("gpt-4-turbo-statis")).toBeNull();
    expect(screen.queryByText("Model Katalog Statis")).toBeNull();
    expect(screen.queryByText("Google")).toBeNull();

    const fetchedProviders = listAiModelsMock.mock.calls.map((call) => call[0]);
    expect(fetchedProviders).toContain("openai");
    expect(fetchedProviders).toContain("anthropic");
    expect(fetchedProviders).not.toContain("google");
  });

  it("memilih model memanggil putAiSelection dan onChanged", async () => {
    const onChanged = vi.fn();
    render(<ModelSwitcher onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole("button", { name: /Model AI aktif/ }));

    fireEvent.click(await screen.findByText("GPT-4o"));

    await waitFor(() => {
      expect(putSelectionMock).toHaveBeenCalledWith({ provider: "openai", model: "gpt-4o" });
    });
    expect(onChanged).toHaveBeenCalledWith({ provider: "openai", model: "gpt-4o" });
  });

  it("membuka popover ke atas saat placement top dan sejajar kiri trigger", async () => {
    render(<ModelSwitcher placement="top" />);
    fireEvent.click(await screen.findByRole("button", { name: /Model AI aktif/ }));

    const dialog = await screen.findByRole("dialog", { name: "Pilih model AI" });
    expect(dialog.getAttribute("data-placement")).toBe("top");
    expect(dialog.className).toContain("bottom-full");
    expect(dialog.className).not.toContain("top-full");
    expect(dialog.className).toContain("left-0");
    expect(dialog.className).not.toContain("right-0");
  });

  it("membuka popover ke bawah saat placement bottom", async () => {
    render(<ModelSwitcher placement="bottom" />);
    fireEvent.click(await screen.findByRole("button", { name: /Model AI aktif/ }));

    const dialog = await screen.findByRole("dialog", { name: "Pilih model AI" });
    expect(dialog.getAttribute("data-placement")).toBe("bottom");
    expect(dialog.className).toContain("top-full");
    expect(dialog.className).not.toContain("bottom-full");
  });

  it("tidak menampilkan input Model ID Kustom", async () => {
    render(<ModelSwitcher />);
    fireEvent.click(await screen.findByRole("button", { name: /Model AI aktif/ }));
    await screen.findByText("GPT-4o");

    expect(screen.queryByLabelText(/kustom/i)).toBeNull();
    expect(screen.queryByText(/Model ID Kustom/)).toBeNull();
  });

  it("pencarian menyaring daftar model secara real-time lintas provider", async () => {
    render(<ModelSwitcher />);
    fireEvent.click(await screen.findByRole("button", { name: /Model AI aktif/ }));
    await screen.findByText("GPT-4o");

    const search = screen.getByPlaceholderText("Cari model...");
    fireEvent.change(search, { target: { value: "claude" } });
    expect(screen.getByText("Claude Sonnet 4")).toBeTruthy();
    expect(screen.queryByText("GPT-4o")).toBeNull();

    fireEvent.change(search, { target: { value: "GPT" } });
    expect(screen.getByText("GPT-4o")).toBeTruthy();
    expect(screen.queryByText("Claude Sonnet 4")).toBeNull();

    fireEvent.change(search, { target: { value: "tidak-ada-model-xyz" } });
    expect(await screen.findByText("Tidak ada model yang cocok")).toBeTruthy();
  });

  it("tombol refresh memuat ulang model live melewati cache", async () => {
    render(<ModelSwitcher />);
    fireEvent.click(await screen.findByRole("button", { name: /Model AI aktif/ }));
    await screen.findByText("Claude Sonnet 4");

    const before = listAiModelsMock.mock.calls.length;
    expect(before).toBeGreaterThan(0);
    const refresh = screen.getByRole("button", { name: /muat ulang/i });
    await waitFor(() => {
      expect((refresh as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(refresh);

    await waitFor(() => {
      expect(listAiModelsMock.mock.calls.length).toBeGreaterThan(before);
    });
    const fetchedProviders = listAiModelsMock.mock.calls.map((call) => call[0]);
    expect(fetchedProviders.filter((p) => p === "openai").length).toBeGreaterThan(1);
    expect(fetchedProviders.filter((p) => p === "anthropic").length).toBeGreaterThan(1);
  });

  it("model reasoning menawarkan effort lalu menyimpan thinking_level pilihan", async () => {
    render(<ModelSwitcher />);
    fireEvent.click(await screen.findByRole("button", { name: /Model AI aktif/ }));
    await screen.findByText("o3 mini");

    fireEvent.click(screen.getByText("o3 mini"));
    expect(await screen.findByText("Effort")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "high" }));
    // Klik level saat pending hanya mengubah state lokal; belum menyimpan.
    expect(putSelectionMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Gunakan Model Ini" }));

    await waitFor(() => {
      expect(putSelectionMock).toHaveBeenCalledWith({
        provider: "openai",
        model: "o3-mini",
        mode: "manual",
        overrides: { thinking_level: "high" }
      });
    });
  });
});
