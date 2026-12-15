// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import type { JSX } from "react";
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

import { TodayScreen } from "../src/screens/TodayScreen";
import type { CaptureController } from "../src/hooks/useCaptureController";
import type { AgentCaptureSessionResponse } from "../src/api/client";
import type { NavSection } from "../src/components/AppShell";

afterEach(cleanup);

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

function captureController(): CaptureController {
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
    reset: vi.fn()
  };
}

function waitingUserSession(): AgentCaptureSessionResponse {
  return {
    session_id: "acs_user",
    status: "waiting_for_user",
    questions: [
      {
        id: "q_mulai",
        code: "CLARIFY_DETAILS",
        question: "Mau mulai jam berapa?",
        field: "start_at",
        options: ["Pagi", "Malam"]
      }
    ],
    proposal: null,
    result: null,
    error: null
  };
}

function confirmationSession(): AgentCaptureSessionResponse {
  return {
    session_id: "acs_1",
    status: "waiting_for_confirmation",
    questions: [],
    proposal: {
      title: "Rencana belajar",
      tags: [],
      deadline: null,
      start_at: "2026-12-14T02:00:00Z",
      end_at: "2026-12-14T03:00:00Z",
      estimate_minutes: 60,
      priority: "medium",
      notes: "Fokus malam",
      assumptions: [],
      steps: [],
      unified: {
        unified: true,
        assistant_session_id: "asx_1",
        assistant_message_id: "ams_1",
        proposal_ids: ["aprop_1"],
        applied_proposal_ids: [],
        proposals: [
          {
            id: "aprop_1",
            kind: "strategy_plan",
            action_type: "reschedule_plan",
            title: "Strategi belajar",
            summary: "1 blok menunggu persetujuan.",
            payload: {
              anchor_event: {
                kind: "fixed",
                title: "Ujian SPK",
                start_at: "2026-12-14T02:00:00Z",
                end_at: "2026-12-14T04:00:00Z"
              },
              blocks: [
                {
                  title: "Latihan soal",
                  start_at: "2026-12-14T04:30:00Z",
                  end_at: "2026-12-14T05:30:00Z",
                  reason: "Setelah ujian agar materi masih segar.",
                  order: 0
                }
              ]
            },
            diff: [],
            proposal_hash: "sha256:abc",
            created_at: "2026-12-14T01:00:00Z"
          }
        ],
        receipts: [],
        applied_changes: [],
        text: ""
      }
    },
    result: null,
    error: null
  };
}

interface RenderTodayOptions {
  onNavigate?: (section: NavSection) => void;
  onOpenAssistantSession?: (sessionId: string) => void;
}

function todayElement(
  controller: CaptureController,
  options: RenderTodayOptions = {}
): JSX.Element {
  return (
    <TodayScreen
      today={null}
      loading={false}
      error={null}
      tasks={[]}
      onRetry={vi.fn()}
      onNavigate={options.onNavigate ?? vi.fn()}
      captureController={controller}
      onOpenPlanPreview={vi.fn()}
      onOpenAssistantSession={options.onOpenAssistantSession}
      onQuickCreateActivity={vi.fn()}
    />
  );
}

function renderToday(controller: CaptureController, options: RenderTodayOptions = {}) {
  return render(todayElement(controller, options));
}

describe("TodayScreen commitments", () => {
  it("routes the Tambah Komitmen action to the calendar commitment manager", () => {
    const onNavigate = vi.fn();
    renderToday(captureController(), { onNavigate });

    fireEvent.click(screen.getByRole("button", { name: "Tambah Komitmen" }));

    expect(onNavigate).toHaveBeenCalledWith("calendar");
  });

  it("renders hybrid proposal and receipt cards inline under the composer", () => {
    renderToday({
      ...captureController(),
      agentCapture: { session: confirmationSession(), answers: {} },
      receipts: [
        {
          receiptId: "rct_1",
          title: "Belajar kalkulus",
          startAt: "2026-12-14T02:00:00Z",
          endAt: "2026-12-14T03:00:00Z",
          flexibility: "fixed",
          summary: "Blok belajar tercatat.",
          undoable: true,
          proposalId: "aprop_2"
        }
      ]
    });

    expect(screen.getByText("Usulan AI")).toBeTruthy();
    expect(screen.getByText("Acara Tetap")).toBeTruthy();
    expect(screen.getByText("Ujian SPK")).toBeTruthy();
    expect(screen.getByText("Latihan soal")).toBeTruthy();
    expect(screen.getByText("Setelah ujian agar materi masih segar.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Terapkan ke Kalender" })).toBeTruthy();
    expect(screen.getByText("Tercatat")).toBeTruthy();
    expect(screen.getByText("Belajar kalkulus")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Batalkan$/ })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Setujui rencana kegiatan")).toBeNull();
  });

  it("shows AskUserCard inline without a dialog when waiting_for_user", () => {
    renderToday({
      ...captureController(),
      agentCapture: { session: waitingUserSession(), answers: {} }
    });

    expect(screen.getAllByText("AI butuh satu klarifikasi")).toHaveLength(1);
    expect(screen.getByText("Mau mulai jam berapa?")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pagi" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Setujui rencana kegiatan")).toBeNull();
    expect(screen.queryByText("Usulan AI")).toBeNull();
  });

  it("cancels the clarification session inline via Batal (eks-modal)", () => {
    const reset = vi.fn();
    renderToday({
      ...captureController(),
      reset,
      agentCapture: { session: waitingUserSession(), answers: {} }
    });

    fireEvent.click(screen.getByRole("button", { name: "Batal" }));

    expect(reset).toHaveBeenCalledWith({ keepText: true });
  });

  it("replaces the AskUserCard with the progress indicator after answers are submitted", () => {
    const submitAgentAnswers = vi.fn().mockResolvedValue(undefined);
    const base: CaptureController = {
      ...captureController(),
      submitAgentAnswers,
      agentCapture: { session: waitingUserSession(), answers: {} }
    };
    const { rerender } = renderToday(base);

    fireEvent.click(screen.getByRole("button", { name: "Pagi" }));
    fireEvent.click(screen.getByRole("button", { name: "Lanjutkan" }));

    expect(submitAgentAnswers).toHaveBeenCalledWith({ q_mulai: "Pagi" });

    rerender(todayElement({ ...base, submitting: true }));

    expect(screen.queryByText("AI butuh satu klarifikasi")).toBeNull();
    expect(screen.getByText("AI sedang menyusun draft")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the inline progress indicator while submitting", () => {
    renderToday({ ...captureController(), submitting: true });

    expect(screen.getByText("AI sedang menyusun draft")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("escalates a quick-prompt receipt to Chat through the navigation prop", async () => {
    const onOpenAssistantSession = vi.fn();
    const escalateAgentCapture = vi.fn().mockResolvedValue("asx_9");
    renderToday(
      {
        ...captureController(),
        escalateAgentCapture,
        receipts: [
          {
            receiptId: "rct_1",
            title: "Belajar kalkulus",
            startAt: null,
            endAt: null,
            flexibility: "flexible",
            undoable: false,
            proposalId: null
          }
        ]
      },
      { onOpenAssistantSession }
    );

    fireEvent.click(screen.getByRole("button", { name: /Lanjut diskusi di Chat/ }));

    await waitFor(() =>
      expect(onOpenAssistantSession).toHaveBeenCalledWith("asx_9")
    );
    expect(escalateAgentCapture).toHaveBeenCalledTimes(1);
  });

  it("renders the quick prompt card with Jadwalkan, example chips, and no draft badge", () => {
    const { container } = renderToday(captureController());

    expect(screen.getByLabelText("Ada rencana atau kegiatan apa?")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Jadwalkan" })).toBeTruthy();
    expect(screen.queryByText("Masuk sebagai Draft")).toBeNull();
    expect(screen.queryByText("Buat Draft")).toBeNull();
    expect(screen.queryByText("Tinjau draft & usulan langkah")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Ujian Jumat 13.00–15.00" })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Kondangan Sabtu 19.00" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Fokus nugas 45 menit malam ini" })
    ).toBeTruthy();

    const textarea = container.querySelector("#nl-capture-input");
    const switcher = screen.getByText("AI · Model").closest("button")!;
    const schedule = screen.getByRole("button", { name: "Jadwalkan" });
    expect(textarea).toBeTruthy();
    expect(
      textarea!.compareDocumentPosition(switcher) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      switcher.compareDocumentPosition(schedule) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });
});
