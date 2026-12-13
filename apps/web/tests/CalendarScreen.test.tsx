import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CalendarResponse, Task } from "@malamin/core";
import { CalendarScreen, layoutDayTimelineBlocks } from "../src/screens/CalendarScreen";
import { formatSessionStepLabel, getSessionDisplayLabels } from "../src/utils/labels";
import type { CalendarDayColumn } from "../src/utils/time";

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
        commitments={sampleCalendar.commitments}
        commitmentsLoading={false}
        onCommitmentsChanged={async () => undefined}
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
    expect(html.indexOf("Susun kerangka slide")).toBeLessThan(
      html.indexOf("Presentasi Sistem")
    );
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
        commitments={sampleCalendar.commitments}
        commitmentsLoading={false}
        onCommitmentsChanged={async () => undefined}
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
    // Exact geometry is the layoutDayTimelineBlocks contract (covered below);
    // here we assert the week grid wires entries into positioned blocks.
    const positioned = layoutDayTimelineBlocks([
      { id: "commitment", startMin: 8 * 60, endMin: 9 * 60 + 30, payload: null },
      { id: "session", startMin: 10 * 60, endMin: 10 * 60 + 45, payload: null }
    ]);
    for (const block of positioned) {
      expect(html).toContain(`top:${block.topPx}px`);
      expect(html).toContain(`height:${block.heightPx}px`);
    }
  });

  it("positions overlapping blocks side-by-side in proportional columns via layoutDayTimelineBlocks", () => {
    const blocks = layoutDayTimelineBlocks([
      {
        id: "game_low",
        startMin: 10 * 60, // 10:00
        endMin: 11 * 60, // 11:00
        payload: { label: "Main game" }
      },
      {
        id: "db_high",
        startMin: 10 * 60, // 10:00
        endMin: 10 * 60 + 40, // 10:40
        payload: { label: "Tugas Basis Data" }
      }
    ]);

    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.topPx).toBe(320);
    expect(blocks[0]!.heightPx).toBe(80);
    expect(blocks[0]!.totalCols).toBe(2);
    expect(blocks[1]!.topPx).toBe(320);
    expect(blocks[1]!.heightPx).toBe(53);
    expect(blocks[1]!.totalCols).toBe(2);
    expect(new Set(blocks.map((b) => b.colIndex))).toEqual(new Set([0, 1]));

    // Blocks fully outside the 06:00-23:00 grid stay visible at the nearest edge.
    const offGrid = layoutDayTimelineBlocks([
      { id: "before", startMin: 4 * 60, endMin: 5 * 60, payload: null },
      { id: "after", startMin: 23 * 60 + 40, endMin: 24 * 60 + 20, payload: null }
    ]);
    expect(offGrid.map((block) => block.id).sort()).toEqual(["after", "before"]);
    expect(offGrid.find((block) => block.id === "before")!.startMin).toBe(6 * 60);
    expect(offGrid.find((block) => block.id === "after")!.endMin).toBe(23 * 60);

    const weekDays: CalendarDayColumn[] = Array.from({ length: 7 }, (_, i) => ({
      isoDate: `2026-11-${23 + i}`,
      weekdayShort: ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"][i]!,
      dayNumber: 23 + i,
      monthShort: "Nov",
      isToday: i === 4
    }));
    const overlappingHtml = renderToStaticMarkup(
      <CalendarScreen
        calendar={{
          ...sampleCalendar,
          view: "week",
          sessions: [
            ...sampleCalendar.sessions,
            {
              id: "ses_overlap",
              revision_id: "rev_1",
              task_id: "tsk_2",
              task_title: "Tugas Basis Data",
              tags: ["kuliah"],
              preparation_step_id: null,
              title: "Tugas Basis Data",
              start_at: "2026-11-27T03:00:00Z", // overlaps 10:00-10:45 WIB
              end_at: "2026-11-27T03:40:00Z",
              duration_minutes: 40,
              chunk_index: 1,
              chunk_count: 1,
              energy_requirement: "high",
              reason: "Menumpuk slot prioritas rendah"
            }
          ]
        }}
        days={weekDays}
        view="week"
        timezone="Asia/Jakarta"
        loading={false}
        error={null}
        tasks={[unscheduledTask]}
        commitments={sampleCalendar.commitments}
        commitmentsLoading={false}
        onCommitmentsChanged={async () => undefined}
        onViewChange={() => undefined}
        onShiftRange={() => undefined}
        onJumpToday={() => undefined}
        onRetry={() => undefined}
        onCreateAtSlot={() => undefined}
        onOpenPlanPreview={() => undefined}
      />
    );
    const overlapping = layoutDayTimelineBlocks([
      { id: "base", startMin: 10 * 60, endMin: 10 * 60 + 45, payload: null },
      { id: "overlap", startMin: 10 * 60, endMin: 10 * 60 + 40, payload: null }
    ]);
    const columns = Math.max(...overlapping.map((block) => block.totalCols));
    expect(columns).toBe(2);
    expect(overlappingHtml).toContain(`calc(${100 / columns}% - 4px)`);
  });

  it("strips duplicated parent task prefixes from step labels via formatSessionStepLabel", () => {
    expect(
      formatSessionStepLabel(
        "Pergi ke pasar: Eksekusi dan finalisasi Pergi ke pasar (1/2)",
        "Pergi ke pasar"
      )
    ).toBe("Eksekusi dan finalisasi Pergi ke pasar (1/2)");
    expect(
      formatSessionStepLabel("Tugas Basis Data — Kerjakan bagian utama", "Tugas Basis Data")
    ).toBe("Kerjakan bagian utama");
    expect(formatSessionStepLabel("Tugas Basis Data", "Tugas Basis Data")).toBe("");
  });

  it("uses the preparation step as the primary session label and the task as context", () => {
    expect(getSessionDisplayLabels("Susun kerangka slide", "Presentasi Sistem")).toEqual({
      primary: "Susun kerangka slide",
      context: "Presentasi Sistem"
    });
    expect(getSessionDisplayLabels("Tugas Basis Data", "Tugas Basis Data")).toEqual({
      primary: "Tugas Basis Data",
      context: null
    });
  });
});
