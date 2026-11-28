import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CaptureController } from "../src/hooks/useCaptureController";
import { AgentCaptureModal } from "../src/components/AgentCaptureModal";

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
    clarification: null,
    answers: {},
    setAnswer: vi.fn(),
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
  it("renders AI questions as a popup", () => {
    const html = renderToStaticMarkup(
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
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Ujian selesai jam berapa?");
    expect(html).toContain("Kirim ke AI");
  });

  it("shows the AI proposal and sends approval back to the agent", () => {
    const html = renderToStaticMarkup(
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
    expect(html).toContain("Ujian SPK");
    expect(html).toContain("Review materi SPK");
    expect(html).toContain("Setujui &amp; minta AI simpan");
  });
});
