import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AssistantProposal } from "@malamin/core";
import { AssistantProposalCard } from "./AssistantProposalCard";

function makeProposal(overrides: Partial<AssistantProposal> = {}): AssistantProposal {
  return {
    id: "prop_1",
    session_id: "sess_1",
    message_id: "msg_1",
    action_type: "update_availability",
    title: "Perbarui jam tidur & jam tenang",
    summary: "Menggeser jam tidur menjadi 23:00–06:30 dan jam tenang menjadi 22:00–07:00.",
    diff: [
      {
        field: "sleep_window",
        label: "Jam tidur",
        before: "22:30–06:00",
        after: "23:00–06:30"
      },
      {
        field: "quiet_hours",
        label: "Jam tenang",
        before: null,
        after: "22:00–07:00"
      }
    ],
    proposal_hash: "hash_abc123",
    expected_context_version: 4,
    status: "pending",
    applied_resource_id: null,
    decided_at: null,
    created_at: "2026-11-26T10:00:00Z",
    ...overrides
  };
}

describe("AssistantProposalCard", () => {
  it("renders pending state with Menunggu Persetujuan, diff rows, and action buttons", () => {
    const html = renderToStaticMarkup(
      <AssistantProposalCard
        proposal={makeProposal({ status: "pending" })}
        onApprove={() => undefined}
        onReject={() => undefined}
      />
    );

    expect(html).toContain("Menunggu Persetujuan");
    expect(html).toContain("Rutinitas");
    expect(html).toContain("Perbarui jam tidur &amp; jam tenang");
    expect(html).toContain("Jam tidur");
    expect(html).toContain("22:30–06:00");
    expect(html).toContain("23:00–06:30");
    expect(html).toContain("Jam tenang");
    expect(html).toContain("—");
    expect(html).toContain("22:00–07:00");
    expect(html).toContain("Tolak");
    expect(html).toContain("Setujui Perubahan");
    expect(html).toContain("Detail teknis persetujuan");
    expect(html).toContain("hash_abc123");
  });

  it("renders approved state with Disetujui & Diterapkan and hides decision buttons", () => {
    const html = renderToStaticMarkup(
      <AssistantProposalCard
        proposal={makeProposal({
          status: "approved",
          action_type: "create_commitment",
          applied_resource_id: "cmt_99"
        })}
      />
    );

    expect(html).toContain("Disetujui &amp; Diterapkan");
    expect(html).toContain("Komitmen Baru");
    expect(html).toContain("cmt_99");
    expect(html).not.toContain("Setujui Perubahan");
    expect(html).not.toContain(">Tolak<");
  });

  it("renders rejected state with Ditolak and hides decision buttons", () => {
    const html = renderToStaticMarkup(
      <AssistantProposalCard
        proposal={makeProposal({
          status: "rejected",
          action_type: "archive_task"
        })}
      />
    );

    expect(html).toContain("Ditolak");
    expect(html).toContain("Arsipkan Kegiatan");
    expect(html).not.toContain("Setujui Perubahan");
    expect(html).not.toContain(">Tolak<");
  });

  it("disables action buttons while deciding is true", () => {
    const html = renderToStaticMarkup(
      <AssistantProposalCard
        proposal={makeProposal({ status: "pending" })}
        deciding={true}
      />
    );

    expect(html).toContain("disabled");
    expect(html).toContain('aria-busy="true"');
  });

  it("renders reschedule_plan label correctly", () => {
    const html = renderToStaticMarkup(
      <AssistantProposalCard
        proposal={makeProposal({
          action_type: "reschedule_plan",
          title: "Jadwalkan ulang rencana aktif"
        })}
      />
    );

    expect(html).toContain("Jadwal Ulang Rencana");
    expect(html).toContain("Jadwalkan ulang rencana aktif");
  });
});
