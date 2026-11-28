import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AssistantProposal } from "@malamin/core";
import { AssistantProposalCard } from "../src/components/AssistantProposalCard";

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
    schedule_diff: null,
    auto_applied: false,
    can_undo: false,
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

  it("renders auto-applied state with Undo and no approval buttons", () => {
    const html = renderToStaticMarkup(
      <AssistantProposalCard
        proposal={makeProposal({
          status: "approved",
          auto_applied: true,
          can_undo: true,
          action_type: "schedule_direct_block"
        })}
        onUndo={() => undefined}
      />
    );

    expect(html).toContain("Diterapkan Otomatis");
    expect(html).toContain("Jadwal Langsung");
    expect(html).toContain("Batalkan (Undo)");
    expect(html).not.toContain("Setujui Perubahan");
  });

  it("renders reverted state after Undo", () => {
    const html = renderToStaticMarkup(
      <AssistantProposalCard proposal={makeProposal({ status: "reverted" })} />
    );

    expect(html).toContain("Dibatalkan (Undo)");
    expect(html).not.toContain("Setujui Perubahan");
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

  it("renders structured schedule_diff for reschedule_plan with Digeser, Detail, and no technical details or word sesi", () => {
    const html = renderToStaticMarkup(
      <AssistantProposalCard
        proposal={makeProposal({
          action_type: "reschedule_plan",
          title: "Jadwal ulang tugas hari ini",
          summary: "Menggeser pengerjaan tugas agar tidak bentrok dengan kuliah.",
          diff: [
            {
              field: "raw_legacy_field",
              label: "Tabel mentah lama",
              before: "lama",
              after: "baru"
            }
          ],
          schedule_diff: {
            timezone: "Asia/Jakarta",
            changes: [
              {
                key: "chg_1",
                task_id: "tsk_1",
                preparation_step_id: "pst_1",
                title: "Riset bahan makalah",
                change: "moved",
                before: {
                  start_at: "2026-11-27T03:00:00Z",
                  end_at: "2026-11-27T04:00:00Z"
                },
                after: {
                  start_at: "2026-11-27T12:00:00Z",
                  end_at: "2026-11-27T13:00:00Z"
                }
              },
              {
                key: "chg_2",
                task_id: "tsk_2",
                preparation_step_id: null,
                title: "Finalisasi slide",
                change: "added",
                before: null,
                after: {
                  start_at: "2026-11-27T13:15:00Z",
                  end_at: "2026-11-27T14:00:00Z"
                }
              },
              {
                key: "chg_3",
                task_id: "tsk_3",
                preparation_step_id: null,
                title: "Review catatan lama",
                change: "removed",
                before: {
                  start_at: "2026-11-27T05:00:00Z",
                  end_at: "2026-11-27T05:45:00Z"
                },
                after: null
              },
              {
                key: "chg_4",
                task_id: "tsk_4",
                preparation_step_id: null,
                title: "Baca literatur",
                change: "unchanged",
                before: {
                  start_at: "2026-11-28T02:00:00Z",
                  end_at: "2026-11-28T03:00:00Z"
                },
                after: {
                  start_at: "2026-11-28T02:00:00Z",
                  end_at: "2026-11-28T03:00:00Z"
                }
              }
            ]
          }
        })}
        onOpenDetail={() => undefined}
        onApprove={() => undefined}
        onReject={() => undefined}
      />
    );

    expect(html).toContain("Riset bahan makalah");
    expect(html).toContain("Digeser");
    expect(html).toContain("Baru");
    expect(html).toContain("Dihapus");
    expect(html).toContain("Belum terjadwal");
    expect(html).toContain("Dihapus dari rencana");
    expect(html).toContain("1 jadwal tidak berubah");
    expect(html).toContain("Detail");
    expect(html).toContain("Tolak");
    expect(html).toContain("Setujui Perubahan");
    expect(html).toContain("line-through");
    expect(html).not.toContain("Tabel mentah lama");
    expect(html).not.toContain("Detail teknis persetujuan");
    expect(html).not.toMatch(/\bsesi\b/i);
  });
});
