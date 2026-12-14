// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
import type { CaptureController } from "../src/hooks/useCaptureController";
import { AgentCaptureModal } from "../src/components/AgentCaptureModal";

afterEach(cleanup);

function controller(
  session: NonNullable<CaptureController["agentCapture"]>["session"]
): CaptureController {
  return {
    text: "ujian SPK",
    setText: vi.fn(),
    submitting: false,
    activity: null,
    error: null,
    clearError: vi.fn(),
    agentCapture: { session, answers: {} },
    setAgentAnswer: vi.fn(),
    submitAgentAnswers: vi.fn().mockResolvedValue(undefined),
    confirmAgentCapture: vi.fn().mockResolvedValue(undefined),
    outOfScope: null,
    clearOutOfScope: vi.fn(),
    submitCapture: vi.fn().mockResolvedValue(undefined),
    reset: vi.fn()
  };
}

describe("AgentCaptureModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAiStatusMock.mockResolvedValue({
      providers: [{ provider: "openai", type: "api_key", configured: true }],
      selection: { provider: "openai", model: "gpt-4o-mini" }
    });
    listAiModelsMock.mockResolvedValue({
      provider: "openai",
      models: [{ id: "gpt-4o-mini", name: "GPT-4o mini" }]
    });
    putSelectionMock.mockResolvedValue({ provider: "openai", model: "gpt-4o-mini" });
  });

  it("shows the model switcher chip in the modal header", async () => {
    render(
      <AgentCaptureModal
        timezone="Asia/Jakarta"
        controller={controller({
          session_id: "ags_switcher",
          status: "waiting_for_user",
          questions: [
            {
              id: "q_model",
              code: "CLARIFY_DETAILS",
              question: "Mau mulai jam berapa?",
              field: "start_at",
              options: []
            }
          ],
          proposal: null,
          result: null,
          error: null
        })}
      />
    );
    expect(await screen.findByText(/OpenAI · gpt-4o-mini/)).toBeTruthy();
  });
  it("renders AI questions as a popup", () => {
    render(
      <AgentCaptureModal
        timezone="Asia/Jakarta"
        controller={controller({
          session_id: "ags_1",
          status: "waiting_for_user",
          questions: [
            {
              id: "q_end",
              code: "CLARIFY_DETAILS",
              question: "Ujian selesai jam berapa?",
              field: "end_at",
              options: ["17.00", "18.00"]
            }
          ],
          proposal: null,
          result: null,
          error: null
        })}
      />
    );

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Ujian selesai jam berapa?")).toBeTruthy();
    expect(screen.getByText("Kirim ke AI")).toBeTruthy();
  });

  it("shows the AI proposal and sends approval back to the agent", () => {
    render(
      <AgentCaptureModal
        timezone="Asia/Jakarta"
        controller={controller({
          session_id: "ags_2",
          status: "waiting_for_confirmation",
          questions: [],
          proposal: {
            title: "Ujian SPK",
            tags: ["ujian"],
            deadline: "2026-12-04T09:30:00Z",
            start_at: "2026-12-04T09:30:00Z",
            end_at: "2026-12-04T11:00:00Z",
            estimate_minutes: 90,
            priority: "high",
            notes: "",
            assumptions: [],
            steps: [
              { title: "Review materi SPK", description: null, estimated_minutes: 45, order: 1 }
            ]
          },
          result: null,
          error: null
        })}
      />
    );

    expect(screen.getByText("Ujian SPK")).toBeTruthy();
    expect(screen.getByText(/Review materi SPK/)).toBeTruthy();
    expect(screen.getByText("Setujui & minta AI simpan")).toBeTruthy();
  });

  it("closes on Escape unless the agent submission is in flight", () => {
    const session = {
      session_id: "ags_escape",
      status: "waiting_for_user" as const,
      questions: [],
      proposal: null,
      result: null,
      error: null
    };

    const idle = controller(session);
    render(<AgentCaptureModal controller={idle} timezone="Asia/Jakarta" />);
    expect(fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })).toBe(false);
    expect(idle.reset).toHaveBeenCalledWith({ keepText: true });

    cleanup();

    const busy = { ...controller(session), submitting: true };
    render(<AgentCaptureModal controller={busy} timezone="Asia/Jakarta" />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(busy.reset).not.toHaveBeenCalled();
  });
});
