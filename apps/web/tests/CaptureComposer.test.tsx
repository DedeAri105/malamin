// @vitest-environment happy-dom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  useCaptureController,
  type CaptureController
} from "../src/hooks/useCaptureController";
import type * as ApiClientModule from "../src/api/client";
import type { AgentCaptureSessionResponse } from "../src/api/client";
import { CaptureComposer } from "../src/components/CaptureComposer";

const { createAgentCaptureSessionMock } = vi.hoisted(() => ({
  createAgentCaptureSessionMock: vi.fn()
}));

vi.mock("../src/components/ModelSwitcher", () => ({
  ModelSwitcher: () => <div data-testid="model-switcher-stub">ModelSwitcher</div>
}));

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiClientModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      createAgentCaptureSession: createAgentCaptureSessionMock,
      getAiStatus: vi.fn().mockResolvedValue({ providers: [], selection: null })
    }
  };
});

function baseController(overrides: Partial<CaptureController> = {}): CaptureController {
  return {
    text: "",
    setText: vi.fn(),
    submitting: false,
    activity: null,
    error: null,
    clearError: vi.fn(),
    agentCapture: null,
    setAgentAnswer: vi.fn(),
    submitAgentAnswers: vi.fn().mockResolvedValue(undefined),
    confirmAgentCapture: vi.fn().mockResolvedValue(undefined),
    outOfScope: null,
    clearOutOfScope: vi.fn(),
    submitCapture: vi.fn().mockResolvedValue(undefined),
    reset: vi.fn(),
    ...overrides
  };
}

function Harness({ onSetText }: { onSetText?: (next: string) => void }) {
  const [text, setTextState] = useState("");
  const controller = baseController({
    text,
    setText: (next: string) => {
      setTextState(next);
      onSetText?.(next);
    }
  });
  return (
    <CaptureComposer
      controller={controller}
      onQuickCreateActivity={vi.fn()}
      onOpenSettings={vi.fn()}
    />
  );
}

function LiveHarness() {
  const controller = useCaptureController({
    timezone: "Asia/Jakarta",
    onDraftCreated: vi.fn()
  });
  return (
    <CaptureComposer
      controller={controller}
      onQuickCreateActivity={vi.fn()}
      onOpenSettings={vi.fn()}
    />
  );
}

afterEach(() => cleanup());

describe("CaptureComposer quick prompt", () => {
  it("shows Jadwalkan without Masuk sebagai Draft or Buat Draft, with rows=3 and hidden overflow below max", async () => {
    const { container } = render(<Harness />);

    expect(screen.getByText("Ada rencana atau kegiatan apa?")).toBeTruthy();
    expect(screen.queryByText(/Masuk sebagai Draft/)).toBeNull();
    expect(screen.getByRole("button", { name: /Jadwalkan/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Buat Draft/ })).toBeNull();
    expect(container.textContent).not.toContain("Buat Draft");

    const textarea = screen.getByLabelText(
      /Ada rencana atau kegiatan apa\?/
    ) as HTMLTextAreaElement;
    expect(textarea.getAttribute("rows")).toBe("3");
    expect(textarea.className).toContain("overflow-y-hidden");
    expect(textarea.className).not.toContain("overflow-y-auto");

    await screen.findByTestId("model-switcher-stub");
  });

  it("places ModelSwitcher in the bottom action bar after the textarea and before Jadwalkan, inside the same form", async () => {
    render(<Harness />);

    const textarea = screen.getByLabelText(
      /Ada rencana atau kegiatan apa\?/
    ) as HTMLTextAreaElement;
    const switcher = await screen.findByTestId("model-switcher-stub");
    const schedule = screen.getByRole("button", { name: /Jadwalkan/ });

    expect(textarea.compareDocumentPosition(switcher) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(switcher.compareDocumentPosition(schedule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const form = textarea.closest("form");
    expect(form).not.toBeNull();
    expect(form!.contains(textarea)).toBe(true);
    expect(form!.contains(switcher)).toBe(true);
    expect(form!.contains(schedule)).toBe(true);
  });

  it("example chip fills the textarea and focuses it", async () => {
    const onSetText = vi.fn();
    render(<Harness onSetText={onSetText} />);

    const textarea = screen.getByLabelText(
      /Ada rencana atau kegiatan apa\?/
    ) as HTMLTextAreaElement;
    const chip = screen.getByRole("button", { name: "Kondangan Sabtu 19.00" });
    expect(chip.getAttribute("type")).toBe("button");
    expect(screen.getByRole("button", { name: "Ujian Jumat 13.00–15.00" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fokus nugas 45 menit malam ini" })).toBeTruthy();

    fireEvent.click(chip);

    expect(onSetText).toHaveBeenCalledWith("Kondangan Sabtu 19.00");
    expect(textarea.value).toBe("Kondangan Sabtu 19.00");
    expect(document.activeElement).toBe(textarea);
    await screen.findByTestId("model-switcher-stub");
  });

  it("hides example chips while submitting", () => {
    render(
      <CaptureComposer
        controller={baseController({ submitting: true })}
        onQuickCreateActivity={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );

    expect(screen.queryByRole("button", { name: "Ujian Jumat 13.00–15.00" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Kondangan Sabtu 19.00" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Fokus nugas 45 menit malam ini" })).toBeNull();
  });

  it("shows Hentikan while submitting the initial capture and calls cancelSubmit", () => {
    const cancelSubmit = vi.fn();
    render(
      <CaptureComposer
        controller={baseController({ submitting: true, text: "Ujian Jumat", cancelSubmit })}
        onQuickCreateActivity={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Hentikan" }));
    expect(cancelSubmit).toHaveBeenCalledTimes(1);
  });

  it("never leaves Jadwalkan locked without a status surface when agentCapture is stale", () => {
    const reset = vi.fn();
    const staleSession: AgentCaptureSessionResponse = {
      session_id: "acs_stale",
      status: "failed",
      questions: [],
      proposal: null,
      result: null,
      error: null
    };
    render(
      <CaptureComposer
        controller={baseController({
          text: "Ujian Jumat 13.00–15.00",
          agentCapture: { session: staleSession, answers: {} },
          reset
        })}
        onQuickCreateActivity={vi.fn()}
        onOpenSettings={vi.fn()}
      />
    );

    const schedule = screen.getByRole("button", { name: "Jadwalkan" }) as HTMLButtonElement;
    expect(schedule.disabled).toBe(true);
    expect(screen.getByTestId("stale-capture-status")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reset" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(reset).toHaveBeenCalledWith({ keepText: true });
  });

  it("unlocks Jadwalkan and shows a retryable error when the capture stream aborts before final", async () => {
    createAgentCaptureSessionMock.mockReset();
    createAgentCaptureSessionMock.mockRejectedValueOnce(
      Object.assign(new Error("The user aborted a request"), { name: "AbortError" })
    );
    render(<LiveHarness />);
    await screen.findByTestId("model-switcher-stub");

    const textarea = screen.getByLabelText(
      /Ada rencana atau kegiatan apa\?/
    ) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Ujian Jumat 13.00–15.00" } });
    const initialSubmit = screen.getByRole("button", {
      name: "Jadwalkan"
    }) as HTMLButtonElement;
    expect(initialSubmit.disabled).toBe(false);

    fireEvent.click(initialSubmit);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Koneksi AI terputus sebelum selesai");
    expect(screen.getByRole("button", { name: "Coba Kirim Lagi" })).toBeTruthy();
    await waitFor(() => {
      const schedule = screen.getByRole("button", {
        name: "Jadwalkan"
      }) as HTMLButtonElement;
      expect(schedule.disabled).toBe(false);
    });
  });

  it("clears a failed agent capture response instead of holding an unrenderable session", async () => {
    createAgentCaptureSessionMock.mockReset();
    createAgentCaptureSessionMock.mockResolvedValueOnce({
      session_id: "acs_failed",
      status: "failed",
      questions: [],
      proposal: null,
      result: null,
      error: { code: "provider_error", message: "Provider menolak permintaan." }
    } satisfies AgentCaptureSessionResponse);
    render(<LiveHarness />);
    await screen.findByTestId("model-switcher-stub");

    const textarea = screen.getByLabelText(
      /Ada rencana atau kegiatan apa\?/
    ) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Ujian Jumat 13.00–15.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Jadwalkan" }));

    expect(await screen.findByText("Provider menolak permintaan.")).toBeTruthy();
    await waitFor(() => {
      const schedule = screen.getByRole("button", {
        name: "Jadwalkan"
      }) as HTMLButtonElement;
      expect(schedule.disabled).toBe(false);
    });
    expect(screen.queryByTestId("stale-capture-status")).toBeNull();
  });
});
