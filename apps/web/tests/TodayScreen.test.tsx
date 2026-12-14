import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { CaptureController } from "../src/hooks/useCaptureController";

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      return [
        typeof initial === "function" ? (initial as () => T)() : initial,
        vi.fn()
      ] as const;
    }
  };
});

import { TodayScreen } from "../src/screens/TodayScreen";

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

function findElementWithClick(
  node: unknown,
  label: string
): { props: { onClick?: () => unknown } } | null {
  if (!node || typeof node !== "object") return null;
  const element = node as {
    type?: unknown;
    props?: { children?: unknown; onClick?: () => unknown };
  };
  const children = element.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findElementWithClick(child, label);
      if (found) return found;
    }
  } else if (children) {
    const found = findElementWithClick(children, label);
    if (found) return found;
  }
  const text =
    typeof element.props?.children === "string" ? element.props.children : "";
  if (
    (element.type === "button" || typeof element.type === "function") &&
    element.props?.onClick &&
    text.includes(label)
  ) {
    return element as { props: { onClick?: () => unknown } };
  }
  return null;
}

describe("TodayScreen commitments", () => {
  it("routes the Tambah Komitmen action to the calendar commitment manager", () => {
    const onNavigate = vi.fn();
    const tree = TodayScreen({
      today: null,
      loading: false,
      error: null,
      tasks: [],
      onRetry: vi.fn(),
      onNavigate,
      onQuickCreateActivity: vi.fn(),
      captureController: captureController(),
      onOpenPlanPreview: vi.fn()
    });

    const addCommitment = findElementWithClick(tree, "Tambah Komitmen");
    expect(addCommitment).not.toBeNull();
    addCommitment!.props.onClick!();

    expect(onNavigate).toHaveBeenCalledWith("calendar");
  });

  it("renders hybrid proposal and receipt cards inline under the composer", () => {
    const html = renderToStaticMarkup(
      <TodayScreen
        today={null}
        loading={false}
        error={null}
        tasks={[]}
        onRetry={vi.fn()}
        onNavigate={vi.fn()}
        onQuickCreateActivity={vi.fn()}
        captureController={{
          ...captureController(),
          agentCapture: {
            session: {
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
            },
            answers: {}
          },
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
        }}
        onOpenPlanPreview={vi.fn()}
      />
    );

    expect(html).toContain("Acara Tetap");
    expect(html).toContain("Ujian SPK");
    expect(html).toContain("Latihan soal");
    expect(html).toContain("Setelah ujian agar materi masih segar.");
    expect(html).toContain("Terapkan ke Kalender");
    expect(html).toContain("Tercatat");
    expect(html).toContain("Belajar kalkulus");
    expect(html).toContain("Batalkan");
  });

  it("escalates a quick-prompt receipt to Chat through the navigation prop", async () => {
    const onOpenAssistantSession = vi.fn();
    const escalateAgentCapture = vi.fn().mockResolvedValue("asx_9");
    const tree = TodayScreen({
      today: null,
      loading: false,
      error: null,
      tasks: [],
      onRetry: vi.fn(),
      onNavigate: vi.fn(),
      onQuickCreateActivity: vi.fn(),
      captureController: {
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
      onOpenPlanPreview: vi.fn(),
      onOpenAssistantSession
    });

    const link = findElementWithClick(tree, "Lanjut diskusi di Chat");
    expect(link).not.toBeNull();
    link!.props.onClick!();
    await Promise.resolve();
    await Promise.resolve();

    expect(escalateAgentCapture).toHaveBeenCalledTimes(1);
    expect(onOpenAssistantSession).toHaveBeenCalledWith("asx_9");
  });

  it("renders the quick prompt card with Jadwalkan, example chips, and no draft badge", () => {
    const html = renderToStaticMarkup(
      <TodayScreen
        today={null}
        loading={false}
        error={null}
        tasks={[]}
        onRetry={vi.fn()}
        onNavigate={vi.fn()}
        onQuickCreateActivity={vi.fn()}
        captureController={captureController()}
        onOpenPlanPreview={vi.fn()}
      />
    );

    expect(html).toContain("Ada rencana atau kegiatan apa?");
    expect(html).toContain("Jadwalkan");
    expect(html).not.toContain("Masuk sebagai Draft");
    expect(html).not.toContain("Buat Draft");
    expect(html).not.toContain("Tinjau draft &amp; usulan langkah");
    expect(html).toContain("Ujian Jumat 13.00–15.00");
    expect(html).toContain("Kondangan Sabtu 19.00");
    expect(html).toContain("Fokus nugas 45 menit malam ini");
    expect(html).toContain('rows="3"');
    expect(html).toContain("overflow-y-hidden");
    const textareaIndex = html.indexOf('id="nl-capture-input"');
    const switcherIndex = html.indexOf("AI · Model");
    const scheduleIndex = html.indexOf("Jadwalkan");
    expect(textareaIndex).toBeGreaterThan(-1);
    expect(switcherIndex).toBeGreaterThan(textareaIndex);
    expect(scheduleIndex).toBeGreaterThan(switcherIndex);
  });
});
