import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PlanDraft, PlanRevision, TodayFocusItem, TodayReminderItem } from "@malamin/core";
import { FocusSessionPanel } from "../src/components/FocusSessionPanel";
import { ReminderCenter } from "../src/components/ReminderCenter";
import { ReplanModal } from "../src/components/ReplanModal";

const activeFocus: TodayFocusItem = {
  id: "foc_1",
  account_id: "usr_1",
  task_id: "tsk_1",
  preparation_step_id: null,
  plan_session_id: "ses_1",
  status: "active",
  started_at: "2026-11-29T10:00:00Z",
  ended_at: null,
  notes: "",
  version: 1,
  created_at: "2026-11-29T10:00:00Z",
  updated_at: "2026-11-29T10:00:00Z",
  task_title: "Latihan presentasi",
  tags: ["kuliah"]
};

const reminder: TodayReminderItem = {
  id: "rem_1",
  account_id: "usr_1",
  revision_id: "rev_1",
  task_id: "tsk_1",
  preparation_step_id: null,
  session_id: "ses_1",
  kind: "session_start",
  title: "Sesi fokus dimulai",
  action_label: "Mulai sesi",
  scheduled_at: "2026-11-29T10:00:00Z",
  next_attempt_at: "2026-11-29T10:00:00Z",
  status: "scheduled",
  retry_count: 0,
  version: 1,
  created_at: "2026-11-29T09:00:00Z",
  updated_at: "2026-11-29T09:00:00Z",
  task_title: "Latihan presentasi",
  tags: ["kuliah"]
};

const revision: PlanRevision = {
  id: "rev_1",
  account_id: "usr_1",
  revision_number: 1,
  planning_source: "deterministic",
  source_draft_id: "pln_1",
  approval_id: "apr_1",
  plan_hash: `sha256:${"a".repeat(64)}`,
  context_version: 1,
  status: "active",
  window: {
    start_at: "2026-11-29T10:00:00Z",
    end_at: "2026-12-02T10:00:00Z",
    timezone: "Asia/Jakarta"
  },
  task_ids: ["tsk_1"],
  preparation_steps: [],
  sessions: [],
  reasons: [],
  assumptions: [],
  created_at: "2026-11-29T09:00:00Z",
  superseded_at: null
};

const draft: PlanDraft = {
  id: "pln_2",
  account_id: "usr_1",
  status: "awaiting_approval",
  planning_source: "deterministic",
  distribution: "auto",
  session_overrides: [],
  version: 1,
  plan_hash: `sha256:${"b".repeat(64)}`,
  expected_context_version: 1,
  window: revision.window,
  current_energy: "medium",
  task_ids: ["tsk_1"],
  preparation_steps: [],
  sessions: [],
  reasons: [],
  assumptions: [],
  conflicts: [],
  alternatives: [],
  diff: { before: [], after: [] },
  expires_at: "2026-11-29T11:00:00Z",
  created_at: "2026-11-29T10:00:00Z",
  updated_at: "2026-11-29T10:00:00Z"
};

describe("M5 lifecycle UI", () => {
  it("shows an active focus session with its finish action", () => {
    const html = renderToStaticMarkup(
      <FocusSessionPanel
        activeFocus={activeFocus}
        startTarget={null}
        onChanged={() => undefined}
        onRequestReplan={() => undefined}
      />
    );
    expect(html).toContain("Latihan presentasi");
    expect(html).toContain("Selesai &amp; catat hasil");
    expect(html).toContain("MalamIn tidak mengerjakan tugasmu");
  });

  it("offers a focus start for an unscheduled task", () => {
    const html = renderToStaticMarkup(
      <FocusSessionPanel
        activeFocus={null}
        startTarget={{
          taskId: "tsk_1",
          taskTitle: "Menulis catatan",
          preparationStepId: null,
          planSessionId: null,
          detail: "Fokus tanpa sesi kalender · estimasi 30 menit"
        }}
        onChanged={() => undefined}
        onRequestReplan={() => undefined}
      />
    );
    expect(html).toContain("Menulis catatan");
    expect(html).toContain("Mulai fokus sekarang");
  });

  it("shows reminder actions without claiming a schedule change", () => {
    const html = renderToStaticMarkup(
      <ReminderCenter
        reminders={[reminder]}
        timezone="Asia/Jakarta"
        onChanged={() => undefined}
      />
    );
    expect(html).toContain("Tunda 10 mnt");
    expect(html).toContain("Tutup");
    expect(html).toContain("tidak mengubah jadwal");
  });

  it("asks for the new condition before creating a replan draft", () => {
    const html = renderToStaticMarkup(
      <ReplanModal
        open
        timezone="Asia/Jakarta"
        activeRevision={revision}
        expectedContextVersion={1}
        onClose={() => undefined}
        onDraft={() => undefined}
      />
    );
    expect(html).toContain("Susun ulang rencana");
    expect(html).toContain("Rencana lama tetap tersimpan");
    expect(html).toContain("Buat draft baru");
  });
});
