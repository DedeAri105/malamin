// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useCaptureController } from "../src/hooks/useCaptureController";
import { TodayScreen } from "../src/screens/TodayScreen";

vi.mock("../src/components/ModelSwitcher", () => ({
  ModelSwitcher: () => <div data-testid="model-switcher-stub">ModelSwitcher</div>
}));

const PROMPT =
  "Hari Minggu pagi jam 07.00–08.30 lari pagi, siangnya jam 13.00–15.00 beres-beres kamar, lalu sore jam 16.00–17.30 review materi.";

function TodayHarness() {
  const captureController = useCaptureController({
    timezone: "Asia/Jakarta",
    onDraftCreated: vi.fn()
  });
  return (
    <TodayScreen
      today={null}
      loading={false}
      error={null}
      tasks={[]}
      onRetry={vi.fn()}
      onNavigate={vi.fn()}
      captureController={captureController}
      onOpenPlanPreview={vi.fn()}
      onQuickCreateActivity={vi.fn()}
    />
  );
}

function multiReceiptSse() {
  const receipts = [
    {
      receipt_id: "rct_lari",
      status: "applied",
      summary: "Lari pagi (fixed) tercatat. Bisa dibatalkan.",
      undoable: true,
      proposal_id: null,
      created_at: "2026-12-12T03:00:00Z"
    },
    {
      receipt_id: "rct_kamar",
      status: "applied",
      summary: "Beres kamar (fixed) tercatat. Bisa dibatalkan.",
      undoable: true,
      proposal_id: null,
      created_at: "2026-12-12T03:00:00Z"
    },
    {
      receipt_id: "rct_review",
      status: "applied",
      summary: "Review materi (fixed) tercatat. Bisa dibatalkan.",
      undoable: true,
      proposal_id: null,
      created_at: "2026-12-12T03:00:00Z"
    }
  ];
  const appliedChanges = [
    {
      receipt_id: "rct_lari",
      event_id: "evt_lari",
      action: "added",
      before: null,
      after: {
        id: "evt_lari",
        title: "Lari pagi",
        start_at: "2026-12-13T00:00:00.000Z",
        end_at: "2026-12-13T01:30:00.000Z",
        kind: "fixed"
      }
    },
    {
      receipt_id: "rct_kamar",
      event_id: "evt_kamar",
      action: "added",
      before: null,
      after: {
        id: "evt_kamar",
        title: "Beres-beres kamar",
        start_at: "2026-12-13T06:00:00.000Z",
        end_at: "2026-12-13T08:00:00.000Z",
        kind: "fixed"
      }
    },
    {
      receipt_id: "rct_review",
      event_id: "evt_review",
      action: "added",
      before: null,
      after: {
        id: "evt_review",
        title: "Review materi",
        start_at: "2026-12-13T09:00:00.000Z",
        end_at: "2026-12-13T10:30:00.000Z",
        kind: "fixed"
      }
    }
  ];
  const final = {
    session_id: "ags_multi",
    status: "completed",
    questions: [],
    proposal: null,
    result: {
      text: "Tiga kegiatan sudah tercatat.",
      receipts,
      applied_changes: appliedChanges,
      receipt: {
        receipt_id: "rct_aggregate",
        status: "applied",
        summary: "3 perubahan diterapkan otomatis dan bisa dibatalkan.",
        undoable: true,
        proposal_id: "apr_lari",
        applied_proposal_ids: ["apr_lari", "apr_kamar", "apr_review"],
        pending_proposals: [],
        created_at: "2026-12-12T03:00:00Z"
      }
    },
    error: null
  };
  const frames = [
    ...receipts.map((receipt) => ({
      event: "receipt",
      data: {
        session_id: "ags_multi",
        receipt_id: receipt.receipt_id,
        status: receipt.status,
        summary: receipt.summary,
        proposal_id: null,
        created_at: receipt.created_at
      }
    })),
    { event: "final", data: final }
  ];
  return frames
    .map((frame) => `event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`)
    .join("");
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("TodayScreen multi-receipt auto-apply", () => {
  it("renders all three AutoAppliedReceiptCards from SSE receipts + final and re-enables Jadwalkan", async () => {
    const sse = multiReceiptSse();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url === "/v1/ai/status") {
        return new Response(JSON.stringify({ providers: [], selection: null }), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }
      if (url.startsWith("/v1/agent/capture-sessions?stream=true")) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(sse));
            controller.close();
          }
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-type": "text/event-stream" }
        });
      }
      return new Response(JSON.stringify({ code: "NOT_FOUND", message: "not mocked" }), {
        status: 404,
        headers: { "content-type": "application/json" }
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TodayHarness />);
    const textarea = (await screen.findByLabelText(
      /Ada rencana atau kegiatan apa\?/
    )) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: PROMPT } });

    const initialSubmit = screen.getByRole("button", {
      name: "Jadwalkan"
    }) as HTMLButtonElement;
    expect(initialSubmit.disabled).toBe(false);
    fireEvent.click(initialSubmit);

    await waitFor(() => {
      expect(screen.getAllByRole("region", { name: /^Tercatat:/ })).toHaveLength(3);
    });
    expect(screen.getByRole("region", { name: "Tercatat: Lari pagi" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Tercatat: Beres-beres kamar" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Tercatat: Review materi" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Batalkan" })).toHaveLength(3);

    await waitFor(() => {
      const schedule = screen.getByRole("button", {
        name: "Jadwalkan"
      }) as HTMLButtonElement;
      expect(schedule.disabled).toBe(false);
    });
    expect(
      (screen.getByLabelText(/Ada rencana atau kegiatan apa\?/) as HTMLTextAreaElement).value
    ).toBe(PROMPT);

    const captureCall = fetchMock.mock.calls.find(([input]) =>
      String(input).includes("/v1/agent/capture-sessions")
    );
    expect(captureCall?.[0]).toBe("/v1/agent/capture-sessions?stream=true");
    expect(
      (captureCall?.[1]?.headers as Record<string, string>).Accept
    ).toBe("text/event-stream");
  });

  it("renders an auto-applied receipt and a pending proposal from the same turn", async () => {
    const finalBody = {
      session_id: "ags_mixed",
      status: "waiting_for_confirmation",
      questions: [],
      proposal: {
        title: "Rencana belajar",
        tags: [],
        deadline: null,
        start_at: null,
        end_at: null,
        estimate_minutes: null,
        priority: "medium",
        notes: "",
        assumptions: [],
        steps: [],
        unified: {
          unified: true,
          assistant_session_id: "asx_mixed",
          assistant_message_id: "ams_mixed",
          proposal_ids: ["prp_strategy"],
          applied_proposal_ids: ["apr_event"],
          proposals: [
            {
              id: "prp_strategy",
              kind: "strategy_plan",
              action_type: "propose_strategy_plan",
              title: "Strategi Ujian",
              summary: "Blok belajar menunggu persetujuan.",
              payload: {
                blocks: [
                  {
                    title: "Latihan soal",
                    start_at: "2026-12-17T05:00:00Z",
                    end_at: "2026-12-17T06:00:00Z",
                    reason: "Persiapan ujian."
                  }
                ]
              },
              diff: [],
              proposal_hash: "sha256:mixed",
              created_at: "2026-12-12T03:00:00Z"
            }
          ],
          receipts: [
            {
              receipt_id: "rct_lari",
              status: "applied",
              summary: "Lari pagi (fixed) tercatat. Bisa dibatalkan.",
              undoable: true,
              proposal_id: null,
              created_at: "2026-12-12T03:00:00Z"
            }
          ],
          applied_changes: [
            {
              receipt_id: "rct_lari",
              event_id: "evt_lari",
              action: "added",
              before: null,
              after: {
                title: "Lari pagi",
                start_at: "2026-12-17T00:00:00.000Z",
                end_at: "2026-12-17T01:30:00.000Z",
                kind: "fixed"
              }
            }
          ],
          text: "Satu kegiatan tercatat; rencana belajar menunggu persetujuan."
        }
      },
      result: null,
      error: null
    };
    const sse = `event: final\ndata: ${JSON.stringify(finalBody)}\n\n`;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url === "/v1/ai/status") {
        return new Response(JSON.stringify({ providers: [], selection: null }), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }
      if (url.startsWith("/v1/agent/capture-sessions?stream=true")) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(sse));
            controller.close();
          }
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-type": "text/event-stream" }
        });
      }
      return new Response(JSON.stringify({ code: "NOT_FOUND", message: "not mocked" }), {
        status: 404,
        headers: { "content-type": "application/json" }
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TodayHarness />);
    const textarea = (await screen.findByLabelText(
      /Ada rencana atau kegiatan apa\?/
    )) as HTMLTextAreaElement;
    fireEvent.change(textarea, {
      target: { value: "Hari Minggu lari pagi 07.00–08.30 dan siapkan strategi ujian" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Jadwalkan" }));

    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Usulan AI: Strategi Ujian" })).toBeTruthy();
    });
    expect(screen.getByRole("region", { name: "Tercatat: Lari pagi" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Batalkan" })).toBeTruthy();
  });
});
