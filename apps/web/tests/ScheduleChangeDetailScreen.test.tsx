import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AssistantProposal } from "@malamin/core";
import { ApiError } from "../src/api/client";
import { ScheduleChangeDetailScreen } from "../src/screens/ScheduleChangeDetailScreen";

function makeRescheduleProposal(
  overrides: Partial<AssistantProposal> = {}
): AssistantProposal {
  return {
    id: "prop_resched_1",
    session_id: "sess_1",
    message_id: "msg_1",
    action_type: "reschedule_plan",
    title: "Jadwal ulang tugas minggu ini",
    summary: "Memindahkan blok pengerjaan ke sore hari agar tidak bentrok dengan rapat.",
    diff: [
      {
        field: "reason",
        label: "Alasan",
        before: null,
        after: "Menghindari bentrok rapat pagi"
      }
    ],
    schedule_diff: {
      timezone: "Asia/Jakarta",
      changes: [
        {
          key: "chg_1",
          task_id: "tsk_1",
          preparation_step_id: "pst_1",
          title: "Susun kerangka laporan",
          change: "moved",
          before: {
            start_at: "2026-11-27T02:00:00Z",
            end_at: "2026-11-27T03:00:00Z"
          },
          after: {
            start_at: "2026-11-27T09:00:00Z",
            end_at: "2026-11-27T10:00:00Z"
          }
        },
        {
          key: "chg_2",
          task_id: "tsk_2",
          preparation_step_id: null,
          title: "Tinjau catatan lama",
          change: "removed",
          before: {
            start_at: "2026-11-28T03:00:00Z",
            end_at: "2026-11-28T04:00:00Z"
          },
          after: null
        }
      ]
    },
    auto_applied: false,
    can_undo: false,
    proposal_hash: "sha256:detail_hash_1",
    expected_context_version: 5,
    status: "pending",
    applied_resource_id: null,
    decided_at: null,
    created_at: "2026-11-27T01:00:00Z",
    ...overrides
  };
}

describe("ScheduleChangeDetailScreen", () => {
  it("renders day-grouped Before vs After timeline, datetime-local inputs, actions, technical details, and no word sesi", () => {
    const html = renderToStaticMarkup(
      <ScheduleChangeDetailScreen
        proposal={makeRescheduleProposal()}
        deciding={false}
        revising={false}
        error={null}
        onClearError={() => undefined}
        onBack={() => undefined}
        onApprove={() => undefined}
        onReject={() => undefined}
        onRevise={async () => null}
      />
    );

    expect(html).toContain("Kembali ke Asisten");
    expect(html).toContain("Detail Perubahan Jadwal");
    expect(html).toContain("Menunggu Persetujuan");
    expect(html).toContain("Alasan &amp; Catatan Rencana");
    expect(html).toContain("Menghindari bentrok rapat pagi");
    expect(html).toContain("Perbandingan Sebelum vs Sesudah");
    expect(html).toContain("Susun kerangka laporan");
    expect(html).toContain("Digeser");
    expect(html).toContain("Dihapus");
    expect(html).toContain("Dihapus dari rencana");
    expect(html).toContain('type="datetime-local"');
    expect(html).toContain('value="2026-11-27T16:00"');
    expect(html).toContain("Hitung ulang");
    expect(html).toContain("Tolak");
    expect(html).toContain("Setujui Perubahan");
    expect(html).toContain("Detail teknis persetujuan");
    expect(html).toContain("sha256:detail_hash_1");
    expect(html).not.toMatch(/\bsesi\b/i);
  });

  it("renders error banner and hides editable controls when proposal is already approved", () => {
    const html = renderToStaticMarkup(
      <ScheduleChangeDetailScreen
        proposal={makeRescheduleProposal({
          status: "approved",
          applied_resource_id: "rev_7"
        })}
        deciding={false}
        revising={false}
        error={
          new ApiError({
            status: 409,
            code: "CONSTRAINT_VIOLATION",
            message: "Hash usulan kedaluwarsa karena jadwal berubah.",
            retryable: false,
            requestId: "req_409"
          })
        }
        onClearError={() => undefined}
        onBack={() => undefined}
        onApprove={() => undefined}
        onReject={() => undefined}
        onRevise={async () => null}
      />
    );

    expect(html).toContain("Disetujui &amp; Diterapkan");
    expect(html).toContain("Hash usulan kedaluwarsa karena jadwal berubah.");
    expect(html).toContain("rev_7");
    expect(html).not.toContain('type="datetime-local"');
    expect(html).not.toContain("Hitung ulang");
    expect(html).not.toContain("Setujui Perubahan");
    expect(html).not.toMatch(/\bsesi\b/i);
  });
});
