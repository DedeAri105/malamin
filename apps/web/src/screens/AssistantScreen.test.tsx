import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type {
  AssistantMessage,
  AssistantProposal,
  AssistantSessionSummary
} from "@malamin/core";
import { AssistantScreen, type AssistantController } from "./AssistantScreen";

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
    error: null,
    clearError: () => undefined,
    draftInput: "",
    setDraftInput: () => undefined,
    decidingProposalId: null,
    deletingSessionId: null,
    exportingSessionId: null,
    loadSessions: async () => undefined,
    createSession: async () => null,
    selectSession: async () => undefined,
    deleteSession: async () => false,
    exportSession: async () => undefined,
    sendMessage: async () => false,
    approveProposal: async () => false,
    rejectProposal: async () => false,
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
    created_at: "2026-11-26T09:01:00Z"
  },
  {
    id: "msg_asst_1",
    session_id: "sess_1",
    role: "assistant",
    content: "Aku sudah menyiapkan usulan perubahan jam tidur. Silakan tinjau perbedaannya.",
    provider_status: "not_configured",
    tools_used: ["propose_update_availability"],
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
  proposal_hash: "hash_sleep_1",
  expected_context_version: 2,
  status: "pending",
  applied_resource_id: null,
  decided_at: null,
  created_at: "2026-11-26T09:01:05Z"
};

describe("AssistantScreen", () => {
  it("renders empty state with welcome message and starter prompt chips", () => {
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
    expect(html).toContain("Ctrl/Cmd+Enter");
  });

  it("renders populated session with user message, assistant message, and pending proposal card", () => {
    const html = renderToStaticMarkup(
      <AssistantScreen
        controller={createStubController({
          sessions: [sampleSession],
          activeSessionId: sampleSession.id,
          messages: sampleMessages,
          proposals: [sampleProposal]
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
    expect(html).toContain("Ditangani dalam mode lokal tanpa AI.");
    expect(html).toContain("Menunggu Persetujuan");
    expect(html).toContain("Perbarui jam tidur");
    expect(html).toContain("22:00–06:00");
    expect(html).toContain("23:00–06:30");
    expect(html).toContain("Setujui Perubahan");
    expect(html).toContain("Ekspor JSON");
  });

  it("renders sending status footer without layout shift controls", () => {
    const html = renderToStaticMarkup(
      <AssistantScreen
        controller={createStubController({
          sending: true,
          activity: {
            stage: "preparing_draft",
            label: "Menyusun usulan rutinitas"
          }
        })}
        onOpenAiSettings={() => undefined}
      />
    );

    expect(html).toContain("Asisten sedang meninjau... · Menyusun usulan rutinitas");
    expect(html).toContain("Asisten MalamIn sedang meninjau");
  });
});
