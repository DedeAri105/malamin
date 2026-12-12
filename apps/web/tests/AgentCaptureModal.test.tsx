import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const { harness } = vi.hoisted(() => ({
  harness: {
    active: false,
    hookIndex: 0,
    refs: [] as Array<{ current: unknown }>
  }
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef<T>(initial: T) {
      if (!harness.active) return actual.useRef(initial);
      const index = harness.hookIndex++;
      if (!(index in harness.refs)) harness.refs[index] = { current: initial };
      return harness.refs[index] as { current: T };
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      if (!harness.active) return actual.useEffect(effect, deps);
      harness.hookIndex++;
    }
  };
});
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

interface ModalKeyEvent {
  key: string;
  preventDefault: () => void;
  stopPropagation: () => void;
}

function findKeyDownHandler(node: unknown): ((event: ModalKeyEvent) => void) | null {
  if (!node || typeof node !== "object") return null;
  const element = node as {
    props?: {
      children?: unknown;
      onKeyDown?: (event: ModalKeyEvent) => void;
    };
  };
  if (element.props?.onKeyDown) return element.props.onKeyDown;
  const children = element.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findKeyDownHandler(child);
      if (found) return found;
    }
    return null;
  }
  return findKeyDownHandler(children);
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

  it("closes on Escape unless the agent submission is in flight", () => {
    const session = {
      session_id: "ags_escape",
      status: "waiting_for_user" as const,
      questions: [],
      proposal: null,
      result: null,
      error: null
    };

    harness.active = true;
    harness.hookIndex = 0;
    const idle = controller(session);
    const tree = AgentCaptureModal({ controller: idle, timezone: "Asia/Jakarta" });
    harness.active = false;

    const handler = findKeyDownHandler(tree);
    expect(handler).not.toBeNull();
    const event: ModalKeyEvent = {
      key: "Escape",
      preventDefault: vi.fn(),
      stopPropagation: vi.fn()
    };
    handler!(event);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(idle.reset).toHaveBeenCalledWith({ keepText: true });

    harness.active = true;
    harness.hookIndex = 0;
    const busy = { ...controller(session), submitting: true };
    const busyTree = AgentCaptureModal({ controller: busy, timezone: "Asia/Jakarta" });
    harness.active = false;

    findKeyDownHandler(busyTree)!({
      key: "Escape",
      preventDefault: vi.fn(),
      stopPropagation: vi.fn()
    });
    expect(busy.reset).not.toHaveBeenCalled();
  });
});
