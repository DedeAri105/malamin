// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AssistantMessage,
  AssistantProposal,
  AssistantSessionSummary
} from "@malamin/core";
import { ApiError } from "../src/api/client";
import { AssistantScreen, type AssistantController } from "../src/screens/AssistantScreen";
import { useAssistantController } from "../src/hooks/useAssistantController";

const {
  getAiStatusMock,
  listAiModelsMock,
  putSelectionMock,
  createAssistantSessionMock,
  sendAssistantMessageMock
} = vi.hoisted(() => ({
  getAiStatusMock: vi.fn(),
  listAiModelsMock: vi.fn(),
  putSelectionMock: vi.fn(),
  createAssistantSessionMock: vi.fn(),
  sendAssistantMessageMock: vi.fn()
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
      saveAiSelection: putSelectionMock,
      createAssistantSession: createAssistantSessionMock,
      sendAssistantMessage: sendAssistantMessageMock
    }
  };
});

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
  createAssistantSessionMock.mockResolvedValue({
    id: "sess_1",
    title: "Sesi baru",
    created_at: "2026-12-15T09:00:00Z",
    updated_at: "2026-12-15T09:00:00Z",
    message_count: 0,
    pending_proposals_count: 0
  });
});
function createStubController(
  overrides: Partial<AssistantController> = {}
): AssistantController {
  return {
    sessions: [],
    activeSessionId: null,
    messages: [],
    proposals: [],
    loadingSessions: false,
    loadingDetail: false,
    sending: false,
    activity: null,
    streamingState: null,
    processSummaries: {},
    error: null,
    lastFailedContent: null,
    clearError: () => undefined,
    draftInput: "",
    setDraftInput: () => undefined,
    decidingProposalId: null,
    revisingProposalId: null,
    deletingSessionId: null,
    exportingSessionId: null,
    loadSessions: async () => undefined,
    createSession: async () => null,
    selectSession: async () => undefined,
    deleteSession: async () => false,
    exportSession: async () => undefined,
    sendMessage: async () => false,
    retryLastMessage: async () => false,
    retryFailedSend: async () => false,
    approveProposal: async () => false,
    undoProposal: async () => false,
    rejectProposal: async () => false,
    reviseProposal: async () => null,
    reset: () => undefined,
    ...overrides
  };
}

const sampleSession: AssistantSessionSummary = {
  id: "sess_1",
  title: "Penyesuaian Jam Tidur",
  created_at: "2026-11-26T09:00:00Z",
  updated_at: "2026-11-26T09:05:00Z",
  message_count: 2,
  pending_proposals_count: 1
};

const sampleMessages: AssistantMessage[] = [
  {
    id: "msg_user_1",
    session_id: "sess_1",
    role: "user",
    content: "Tolong geser jam tidurku jadi 23:00–06:30",
    provider_status: "not_configured",
    tools_used: [],
    input_tokens: null,
    context_window: null,
    created_at: "2026-11-26T09:01:00Z"
  },
  {
    id: "msg_asst_1",
    session_id: "sess_1",
    role: "assistant",
    content: "Aku sudah menyiapkan usulan perubahan jam tidur. Silakan tinjau perbedaannya.",
    provider_status: "not_configured",
    tools_used: ["propose_update_availability"],
    input_tokens: 12_400,
    context_window: 128_000,
    created_at: "2026-11-26T09:01:05Z"
  }
];

const sampleProposal: AssistantProposal = {
  id: "prop_1",
  session_id: "sess_1",
  message_id: "msg_asst_1",
  action_type: "update_availability",
  title: "Perbarui jam tidur",
  summary: "Jam tidur digeser menjadi 23:00–06:30.",
  diff: [
    {
      field: "sleep_window",
      label: "Jam tidur",
      before: "22:00–06:00",
      after: "23:00–06:30"
    }
  ],
  schedule_diff: null,
  auto_applied: false,
  can_undo: false,
  proposal_hash: "hash_sleep_1",
  expected_context_version: 2,
  status: "pending",
  applied_resource_id: null,
  decided_at: null,
  created_at: "2026-11-26T09:01:05Z"
};

describe("AssistantScreen", () => {
  it("renders empty state with welcome message, starter prompt chips, and Enter hint", () => {
    const html = renderToStaticMarkup(
      <AssistantScreen
        controller={createStubController()}
        onOpenAiSettings={() => undefined}
      />
    );

    expect(html).toContain('aria-label="Percakapan Asisten MalamIn"');
    expect(html).toContain('aria-label="Tulis pesan untuk Asisten MalamIn"');
    // Starter chips stay actionable prompts without pinning their full copy.
    expect(html).toContain("Atur jam tidur");
    expect(html).toContain("Tambah komitmen");
    expect(html).toContain("Ringkas tugas");
    expect(html).toContain("Atur AI");
    expect(html).not.toContain("Mode eksekusi");
    expect(html).toContain("Shift+Enter");
    expect(html).not.toContain("Ctrl/Cmd+Enter");
    expect(html).toContain("100dvh");
  });

  it("renders populated session with user message, assistant message, Coba lagi button, and pending proposal preview", () => {
    const html = renderToStaticMarkup(
      <AssistantScreen
        controller={createStubController({
          sessions: [sampleSession],
          activeSessionId: sampleSession.id,
          messages: sampleMessages,
          proposals: [sampleProposal],
          proposalPreview: sampleProposal,
          processSummaries: {
            msg_asst_1: {
              durationSeconds: 3,
              thinkingText: "",
              steps: [{ id: "step-1", tool: "propose_update_availability", label: "Menyusun usulan jam tidur", status: "end" }],
              hasThinking: false
            }
          }
        })}
        onOpenAiSettings={() => undefined}
      />
    );

    expect(html).toContain("Penyesuaian Jam Tidur");
    expect(html).toContain("1 menunggu");
    expect(html).toContain("Tolong geser jam tidurku jadi 23:00–06:30");
    expect(html).toContain(
      "Aku sudah menyiapkan usulan perubahan jam tidur. Silakan tinjau perbedaannya."
    );
    expect(html).toContain("AI belum dikonfigurasi. Hubungkan provider di Pengaturan → AI.");
    expect(html).toContain("Berpikir selama 3 dtk · Lihat proses");
    expect(html).toContain("Coba lagi");
    expect(html).toContain("Usulan AI");
    expect(html).toContain("Perbarui jam tidur");
    expect(html).toContain("Jam tidur");
    expect(html).toContain("23:00–06:30");
    expect(html).toContain("Terapkan ke Kalender");
    expect(html).toContain("Ekspor JSON");
  });

  it("shows the context meter and suggests a new session when usage passes 75%", () => {
    const html = renderToStaticMarkup(
      <AssistantScreen
        controller={createStubController({
          sessions: [sampleSession],
          activeSessionId: sampleSession.id,
          messages: [
            sampleMessages[0]!,
            { ...sampleMessages[1]!, input_tokens: 100_000, context_window: 128_000 }
          ]
        })}
        onOpenAiSettings={() => undefined}
      />
    );

    expect(html).toContain("Pemakaian konteks sesi");
    expect(html).toContain('aria-valuenow="78"');
    expect(html).toContain("100k/128k");
    expect(html).toContain("78%");
    expect(html).toContain("Sesi ini sudah panjang. Mulai sesi baru agar konteksnya tetap akurat.");
    expect(html).toContain("Sesi baru");
  });

  it("hides Coba lagi on last assistant message when an attached proposal is already approved", () => {
    const html = renderToStaticMarkup(
      <AssistantScreen
        controller={createStubController({
          sessions: [sampleSession],
          activeSessionId: sampleSession.id,
          messages: sampleMessages,
          proposals: [{ ...sampleProposal, status: "approved" }]
        })}
        onOpenAiSettings={() => undefined}
      />
    );

    expect(html).not.toContain("Coba lagi");
  });

  it("deduplicates an SSE receipt with its approved auto-applied proposal and shows local time plus undo", () => {
    const receipt = {
      receiptId: "rct_sse_1",
      title: "Lari pagi",
      startAt: null,
      endAt: null,
      flexibility: "fixed" as const,
      summary: "Lari pagi (Tetap) tercatat Kam, 17 Des 2026, 16.30–18.30 WIB. Bisa dibatalkan.",
      undoable: false,
      proposalId: null
    };
    const proposal = {
      ...sampleProposal,
      id: "prop_auto_1",
      action_type: "schedule_direct_block" as const,
      title: "Lari pagi",
      summary: "Menambahkan blok jadwal.",
      status: "approved" as const,
      auto_applied: true,
      can_undo: true,
      diff: [
        {
          field: "waktu",
          label: "Waktu",
          before: null,
          after: "2026-12-17T09:30:00Z – 2026-12-17T11:30:00Z"
        },
        {
          field: "block_kind",
          label: "Jenis blok",
          before: null,
          after: "Tetap"
        }
      ]
    };
    const undoReceipt = vi.fn();
    const setDraftInput = vi.fn();
    render(
      <AssistantScreen
        controller={createStubController({
          sessions: [sampleSession],
          activeSessionId: sampleSession.id,
          messages: sampleMessages,
          proposals: [proposal],
          receipts: [receipt],
          undoReceipt,
          setDraftInput
        })}
        timezone="Asia/Jakarta"
        onOpenAiSettings={() => undefined}
      />
    );

    expect(screen.getAllByRole("region", { name: /Tercatat:/ })).toHaveLength(1);
    expect(screen.getByRole("region", { name: "Tercatat: Lari pagi" })).toBeTruthy();
    expect(screen.getAllByText(/16\.30–18\.30/).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/09:30|2026-12-17T/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Batalkan" }));
    expect(undoReceipt).toHaveBeenCalledWith("rct_sse_1");
    fireEvent.click(screen.getByRole("button", { name: "Ubah" }));
    expect(setDraftInput).toHaveBeenCalledWith('Ubah jadwal "Lari pagi": ');
  });

  it("deduplicates a receipt that already carries the approved proposal_id", () => {
    const proposal = {
      ...sampleProposal,
      id: "prop_direct_1",
      action_type: "schedule_direct_block" as const,
      title: "Belajar malam",
      status: "approved" as const,
      auto_applied: true,
      can_undo: true,
      diff: [
        {
          field: "waktu",
          label: "Waktu",
          before: null,
          after: "2026-12-17T15:00:00Z – 2026-12-17T16:00:00Z"
        },
        {
          field: "block_kind",
          label: "Jenis blok",
          before: null,
          after: "Fleksibel"
        }
      ]
    };
    render(
      <AssistantScreen
        controller={createStubController({
          sessions: [sampleSession],
          activeSessionId: sampleSession.id,
          messages: sampleMessages,
          proposals: [proposal],
          receipts: [
            {
              receiptId: "rct_direct_1",
              title: "Belajar malam",
              startAt: "2026-12-17T15:00:00Z",
              endAt: "2026-12-17T16:00:00Z",
              flexibility: "flexible",
              summary: "Belajar malam (Fleksibel) tercatat Kam, 17 Des 2026, 22.00–23.00 WIB.",
              undoable: true,
              proposalId: "prop_direct_1"
            }
          ]
        })}
        timezone="Asia/Jakarta"
        onOpenAiSettings={() => undefined}
      />
    );

    expect(screen.getAllByRole("region", { name: "Tercatat: Belajar malam" })).toHaveLength(1);
    expect(screen.getByText("Fleksibel")).toBeTruthy();
    expect(screen.getAllByText(/22\.00–23\.00/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: "Batalkan" })).toBeTruthy();
  });

  it("renders an applied undoable proposal as a receipt card without the legacy card", () => {
    const html = renderToStaticMarkup(
      <AssistantScreen
        controller={createStubController({
          sessions: [sampleSession],
          activeSessionId: sampleSession.id,
          messages: sampleMessages,
          proposals: [
            { ...sampleProposal, status: "approved", auto_applied: true, can_undo: true }
          ]
        })}
        onOpenAiSettings={() => undefined}
      />
    );

    expect(html).toContain("Tercatat");
    expect(html).toContain("Batalkan");
    expect(html).not.toContain("Menunggu Persetujuan");
    expect(html).not.toContain("Setujui Perubahan");
  });

  it("keeps a pending strategy as a proposal preview and never as a Tercatat + Tetap receipt", () => {
    const pendingStrategy: AssistantProposal = {
      ...sampleProposal,
      id: "prop_strategy_pending",
      action_type: "reschedule_plan",
      title: "Deadline tugas Grid and Co",
      summary: "Strategi berisi 5 blok (660 menit) menunggu persetujuan.",
      diff: [
        { field: "blok", label: "Blok strategi", before: null, after: "Grid 1, Grid 2" }
      ],
      status: "pending",
      can_undo: false
    };
    render(
      <AssistantScreen
        controller={createStubController({
          sessions: [sampleSession],
          activeSessionId: sampleSession.id,
          messages: sampleMessages,
          proposals: [pendingStrategy],
          proposalPreview: pendingStrategy,
          receipts: [
            {
              receiptId: "rct_pending_strategy",
              title: pendingStrategy.title,
              startAt: null,
              endAt: null,
              flexibility: "fixed",
              kind: "strategy_plan",
              status: "pending",
              summary: pendingStrategy.summary,
              undoable: false,
              proposalId: pendingStrategy.id
            }
          ]
        })}
        timezone="Asia/Jakarta"
        onOpenAiSettings={() => undefined}
      />
    );

    expect(screen.getByRole("region", { name: /Usulan AI:/ })).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Tercatat:/ })).toBeNull();
    expect(screen.queryByText("Tetap")).toBeNull();
  });

  it("renders an approved strategy with an applied summary and Strategi badge, not Tetap", () => {
    const approvedStrategy: AssistantProposal = {
      ...sampleProposal,
      id: "prop_strategy_approved",
      action_type: "reschedule_plan",
      title: "Deadline tugas Grid and Co",
      summary: "Strategi berisi 5 blok (660 menit) menunggu persetujuan.",
      diff: [
        { field: "blok", label: "Blok strategi", before: null, after: "Grid 1, Grid 2" }
      ],
      status: "approved",
      auto_applied: false,
      can_undo: true
    };
    render(
      <AssistantScreen
        controller={createStubController({
          sessions: [sampleSession],
          activeSessionId: sampleSession.id,
          messages: sampleMessages,
          proposals: [approvedStrategy],
          receipts: []
        })}
        timezone="Asia/Jakarta"
        onOpenAiSettings={() => undefined}
      />
    );

    const card = screen.getByRole("region", {
      name: "Tercatat: Deadline tugas Grid and Co"
    });
    expect(card.textContent).toContain("Strategi");
    expect(card.textContent).toContain("sudah diterapkan");
    expect(card.textContent).not.toContain("menunggu persetujuan");
    expect(card.textContent).not.toContain("Tetap");
  });

  it("opens ModelSwitcher popover upward above the composer", async () => {
    render(
      <AssistantScreen
        controller={createStubController()}
        timezone="Asia/Jakarta"
        onOpenAiSettings={() => undefined}
      />
    );

    fireEvent.click(await screen.findByRole("button", { name: /Model AI aktif/ }));

    const dialog = await screen.findByRole("dialog", { name: "Pilih model AI" });
    expect(dialog.getAttribute("data-placement")).toBe("top");
    expect(dialog.className).toContain("bottom-full");
    expect(dialog.className).not.toContain("top-full");
  });

  it("renders retry action in footer ErrorBanner when send fails and lastFailedContent is present", () => {
    const html = renderToStaticMarkup(
      <AssistantScreen
        controller={createStubController({
          draftInput: "Tolong cek jadwal besok",
          lastFailedContent: "Tolong cek jadwal besok",
          error: new ApiError({
            status: 429,
            code: "RATE_LIMITED",
            message: "Batas permintaan tercapai sementara.",
            retryable: true,
            requestId: "req_1"
          })
        })}
        onOpenAiSettings={() => undefined}
      />
    );

    expect(html).toContain("Batas permintaan tercapai sementara.");
    expect(html).toContain("Coba lagi");
    expect(html).toContain("Tolong cek jadwal besok");
  });

  it("renders live AgentThinkingPanel with streaming textBuffer safely escaped as plain text", () => {
    const html = renderToStaticMarkup(
      <AssistantScreen
        controller={createStubController({
          sending: true,
          activity: {
            stage: "preparing_draft",
            label: "Menyusun usulan rutinitas"
          },
          streamingState: {
            startedAtMs: Date.now() - 2000,
            thinkingText: "<script>alert(1)</script>",
            textBuffer: "Sebentar ya, <b>sedang disiapkan</b>.",
            steps: [
              {
                id: "s1",
                tool: "get_planning_context",
                label: "Membaca jadwal aktif",
                status: "end"
              }
            ],
            hasThinking: true
          }
        })}
        onOpenAiSettings={() => undefined}
      />
    );

    expect(html).toContain("Asisten sedang meninjau... · Menyusun usulan rutinitas");
    expect(html).toContain("Asisten MalamIn sedang meninjau");
    expect(html).toContain("Lihat proses");
    expect(html).toContain("Berpikir · ");
    expect(html).toContain("&lt;b&gt;sedang disiapkan&lt;/b&gt;");
    expect(html).not.toContain("<b>sedang disiapkan</b>");
    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("renders ask_user, proposal preview, and receipt cards from the controller", () => {
    const previewProposal: AssistantProposal = {
      ...sampleProposal,
      id: "prop_preview",
      action_type: "reschedule_plan",
      title: "Rencana belajar",
      summary: "Ada bentrok dengan jadwal lain.",
      diff: [
        { field: "blok", label: "Blok strategi", before: null, after: "Latihan soal" }
      ],
      schedule_diff: {
        timezone: "Asia/Jakarta",
        changes: [
          {
            key: "s1",
            task_id: "tsk_1",
            preparation_step_id: null,
            title: "Latihan soal",
            change: "moved",
            before: {
              start_at: "2026-12-14T02:00:00Z",
              end_at: "2026-12-14T03:00:00Z"
            },
            after: {
              start_at: "2026-12-14T04:00:00Z",
              end_at: "2026-12-14T05:00:00Z"
            }
          }
        ]
      }
    };
    const html = renderToStaticMarkup(
      <AssistantScreen
        controller={createStubController({
          sessions: [sampleSession],
          activeSessionId: sampleSession.id,
          messages: sampleMessages,
          pendingAskUser: {
            sessionId: sampleSession.id,
            toolCallId: "tc_1",
            questions: [
              {
                id: "q1",
                prompt: "Hari ujian?",
                options: ["Senin", "Kamis"],
                allow_custom: true
              }
            ]
          },
          proposalPreview: previewProposal,
          receipts: [
            {
              receiptId: "rct_1",
              title: "Belajar kalkulus",
              startAt: "2026-12-14T02:00:00Z",
              endAt: "2026-12-14T03:00:00Z",
              flexibility: "fixed",
              summary: "Blok belajar tercatat.",
              undoable: true,
              proposalId: "prop_1"
            }
          ]
        })}
        onOpenAiSettings={() => undefined}
      />
    );

    expect(html).toContain("Hari ujian?");
    expect(html).toContain("Lanjutkan");
    expect(html).toContain("Rencana belajar");
    expect(html).toContain("Latihan soal");
    expect(html).toContain("Ada bentrok dengan jadwal lain");
    expect(html).toContain("1 jadwal lama akan tergeser");
    expect(html).toContain("Tercatat");
    expect(html).toContain("Belajar kalkulus");
    expect(html).toContain("Batalkan");
  });

describe("AssistantScreen stream cancel", () => {
  it("Hentikan aborts the in-flight chat stream and re-enables sending without an error banner", async () => {
    let capturedSignal: AbortSignal | undefined;
    sendAssistantMessageMock.mockImplementation(
      (
        _sessionId: string,
        _payload: unknown,
        signal?: AbortSignal
      ) => {
        const { promise, reject } = Promise.withResolvers<never>();
        capturedSignal = signal;
        signal?.addEventListener("abort", () => {
          const abortError = new Error("The operation was aborted.");
          abortError.name = "AbortError";
          reject(abortError);
        });
        return promise;
      }
    );

    function AssistantHarness() {
      const assistant = useAssistantController({ timezone: "Asia/Jakarta" });
      return (
        <AssistantScreen controller={assistant} onOpenAiSettings={() => undefined} />
      );
    }

    render(<AssistantHarness />);
    const textarea = screen.getByLabelText("Tulis pesan untuk Asisten MalamIn");
    fireEvent.change(textarea, { target: { value: "Tolong geser jam tidurku" } });
    fireEvent.click(screen.getByRole("button", { name: "Kirim" }));

    const stopButton = await screen.findByRole("button", { name: "Hentikan" });
    fireEvent.click(stopButton);

    expect(capturedSignal).toBeInstanceOf(AbortSignal);
    expect(capturedSignal?.aborted).toBe(true);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Kirim" }).hasAttribute("disabled")).toBe(
        false
      );
    });
    expect(screen.queryByText(/Gagal mengirim pesan ke Asisten/)).toBeNull();
    expect(
      (screen.getByLabelText("Tulis pesan untuk Asisten MalamIn") as HTMLTextAreaElement).disabled
    ).toBe(false);
  });
});

describe("AssistantScreen prefilled composer", () => {
  it("shows the prefilled draft focused and does not auto-send it", async () => {
    const prefill = "Atur ulang rencana untuk: Persiapan presentasi";
    render(
      <AssistantScreen
        controller={createStubController({ draftInput: prefill, composerFocusNonce: 1 })}
        onOpenAiSettings={() => undefined}
      />
    );

    const textarea = screen.getByLabelText(
      "Tulis pesan untuk Asisten MalamIn"
    ) as HTMLTextAreaElement;
    expect(textarea.value).toBe(prefill);
    await waitFor(() => {
      expect(document.activeElement).toBe(textarea);
    });
    expect(sendAssistantMessageMock).not.toHaveBeenCalled();
  });
});
});
