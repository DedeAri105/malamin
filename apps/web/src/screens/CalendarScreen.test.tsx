import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CalendarResponse, Task } from "@malamin/core";
import { CalendarScreen } from "./CalendarScreen";
import type { CalendarDayColumn } from "../utils/time";

const dayColumn: CalendarDayColumn = {
  isoDate: "2026-11-27",
  weekdayShort: "Jum",
  dayNumber: 27,
  monthShort: "Nov",
  isToday: false
};

const unscheduledTask: Task = {
  id: "tsk_unscheduled",
  account_id: "usr_1",
  origin_draft_id: "drf_1",
  tags: ["kuliah", "etika"],
  title: "Review Jurnal Etika",
  deadline: "2026-11-29T10:00:00Z",
  estimate_minutes: 40,
  progress: 0,
  priority: "medium",
  energy_requirement: "medium",
  commitment_id: null,
  notes: "",
  source: "manual",
  status: "draft",
  version: 1,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

const sampleCalendar: CalendarResponse = {
  view: "day",
  start_at: "2026-11-27T00:00:00Z",
  end_at: "2026-11-28T00:00:00Z",
  timezone: "Asia/Jakarta",
  active_revision_id: "rev_1",
  commitments: [
    {
      id: "cmt_1",
      account_id: "usr_1",
      title: "Kuliah Pagi",
      start_at: "2026-11-27T01:00:00Z",
      end_at: "2026-11-27T02:30:00Z",
      source: "manual",
      status: "active",
      version: 1,
      created_at: "2026-11-26T00:00:00Z",
      updated_at: "2026-11-26T00:00:00Z"
    }
  ],
  sessions: [
    {
      id: "ses_1",
      revision_id: "rev_1",
      task_id: "tsk_1",
      task_title: "Presentasi Sistem",
      tags: ["spk", "presentasi"],
      preparation_step_id: "stp_1",
      title: "Susun kerangka slide",
      start_at: "2026-11-27T03:00:00Z",
      end_at: "2026-11-27T03:45:00Z",
      duration_minutes: 45,
      chunk_index: 1,
      chunk_count: 1,
      energy_requirement: "medium",
      reason: "Slot kosong setelah kuliah pagi."
    }
  ],
  deadlines: [
    {
      task_id: "tsk_1",
      tags: ["spk"],
      title: "Presentasi Sistem",
      deadline: "2026-11-27T10:00:00Z",
      status: "scheduled",
      priority: "high",
      progress: 0
    }
  ],
  unscheduled: [unscheduledTask]
};

describe("CalendarScreen H1 agenda view and Tag migration", () => {
  it("renders a 7-day strip and chronological Agenda Harian cards in day view without areas", () => {
    const html = renderToStaticMarkup(
      <CalendarScreen
        calendar={sampleCalendar}
        days={[dayColumn]}
        view="day"
        timezone="Asia/Jakarta"
        loading={false}
        error={null}
        tasks={[unscheduledTask]}
        onViewChange={() => undefined}
        onShiftRange={() => undefined}
        onJumpToday={() => undefined}
        onRetry={() => undefined}
        onCreateAtSlot={() => undefined}
        onOpenPlanPreview={() => undefined}
      />
    );

    expect(html).toContain("Agenda Harian Kalender");
    expect(html).toContain("Pilih hari dalam minggu");
    expect(html).toContain("Daftar agenda harian kronologis");
    expect(html).toContain("Kuliah Pagi");
    expect(html).toContain("Presentasi Sistem");
    expect(html).toContain("Susun kerangka slide");
    expect(html).toContain("#spk");
    expect(html).toContain("#presentasi");
    expect(html).toContain("#kuliah");
    expect(html).toContain("#etika");
  });

  it("renders the 7-column Grid Kalender Mingguan when view is week", () => {
    const weekDays: CalendarDayColumn[] = Array.from({ length: 7 }, (_, i) => ({
      isoDate: `2026-11-${23 + i}`,
      weekdayShort: ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"][i]!,
      dayNumber: 23 + i,
      monthShort: "Nov",
      isToday: i === 4
    }));

    const html = renderToStaticMarkup(
      <CalendarScreen
        calendar={{ ...sampleCalendar, view: "week" }}
        days={weekDays}
        view="week"
        timezone="Asia/Jakarta"
        loading={false}
        error={null}
        tasks={[unscheduledTask]}
        onViewChange={() => undefined}
        onShiftRange={() => undefined}
        onJumpToday={() => undefined}
        onRetry={() => undefined}
        onCreateAtSlot={() => undefined}
        onOpenPlanPreview={() => undefined}
      />
    );

    expect(html).toContain("Grid Kalender Mingguan");
    expect(html).toContain("Review Jurnal Etika");
    expect(html).toContain("#kuliah");
  });
});
