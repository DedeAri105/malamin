import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type {
  AssistantMessage,
  AssistantProposal,
  AssistantSessionSummary
} from "@malamin/core";
import { ApiError } from "../src/api/client";
import { AssistantScreen, type AssistantController } from "../src/screens/AssistantScreen";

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

    expect(html).toContain(
      "Konsultasikan jadwal, rutinitas, atau tugas sebelum mengubah apa pun"
    );
    expect(html).toContain("Atur jam tidur 23:00–06:30 dan jam tenang 22:00–07:00");
    expect(html).toContain("Tambah komitmen kuliah SPK besok jam 10:00–12:00");
    expect(html).toContain("Ringkas tugas &amp; jadwal saya minggu ini");
    expect(html).toContain("Atur AI di Pengaturan");
    expect(html).not.toContain("Mode eksekusi");
    expect(html).toContain("Enter untuk kirim · Shift+Enter baris baru");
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
});
