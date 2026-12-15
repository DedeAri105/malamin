import { useEffect, useMemo, useRef, useState } from "react";
import type {
  Availability,
  CalendarDeadlineItem,
  CalendarResponse,
  CalendarSessionItem,
  CalendarView,
  Commitment,
  Task
} from "@malamin/core";
import type { ApiError } from "../api/client";
import {
  AssistantIcon,
  CalendarClockIcon,
  CheckCircleIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  FlagIcon,
  LayersIcon,
  PlusIcon,
  RefreshIcon
} from "../components/Icons";
import {
  Button,
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  StatusPill,
  trapFocusKeyDown
} from "../components/ui";
import { CommitmentManager } from "../components/CommitmentManager";
import { TASK_STATUS_LABELS, getSessionDisplayLabels } from "../utils/labels";
import {
  formatDateTimeInZone,
  formatTimeInZone,
  getLocalDateKeyInZone,
  getLocalHourMinuteInZone,
  shiftIsoDate,
  type CalendarDayColumn
} from "../utils/time";

export interface CalendarScreenProps {
  calendar: CalendarResponse | null;
  days: CalendarDayColumn[];
  view: CalendarView;
  timezone: string;
  loading: boolean;
  error: ApiError | string | null;
  tasks: Task[];
  commitments: Commitment[];
  commitmentsLoading: boolean;
  onCommitmentsChanged: () => Promise<void>;
  onViewChange: (view: CalendarView) => void;
  onShiftRange: (deltaDays: number) => void;
  onJumpToday: () => void;
  onRetry: () => void;
  onCreateAtSlot: (localDateTime: string) => void;
  onOpenPlanPreview: (task: Task) => void;
  onAskAssistant?: (prompt: string) => void;
  availability?: Availability | null;
  onScheduleWithAi?: (prefillText?: string) => void;
}

const GRID_START_HOUR = 6;
const GRID_END_HOUR = 23;
export const HOUR_HEIGHT_PX = 80;
const TIMELINE_HEIGHT_PX = (GRID_END_HOUR - GRID_START_HOUR) * HOUR_HEIGHT_PX;
const MIN_TIMELINE_BLOCK_MINUTES = 24;
const HOURS = Array.from(
  { length: GRID_END_HOUR - GRID_START_HOUR },
  (_, idx) => GRID_START_HOUR + idx
);

export type CalendarSlotState = "sleep" | "inactive" | "active";

function parseLocalTimeToMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function timeRangeSegments(startMin: number, endMin: number): Array<[number, number]> {
  if (startMin === endMin) return [];
  if (startMin < endMin) return [[startMin, endMin]];
  return [
    [startMin, 1440],
    [0, endMin]
  ];
}

function slotOverlapsRange(
  hour: number,
  startMin: number | null,
  endMin: number | null
): boolean {
  if (startMin === null || endMin === null) return false;
  const slotStartMin = hour * 60;
  const slotEndMin = slotStartMin + 60;
  return timeRangeSegments(startMin, endMin).some(
    ([segmentStartMin, segmentEndMin]) =>
      slotStartMin < segmentEndMin && slotEndMin > segmentStartMin
  );
}

export function getCalendarSlotState(
  availability: Availability | null | undefined,
  isoDate: string,
  hour: number
): CalendarSlotState {
  if (!availability) return "active";
  if (
    slotOverlapsRange(
      hour,
      parseLocalTimeToMinutes(availability.sleep_start),
      parseLocalTimeToMinutes(availability.sleep_end)
    )
  ) {
    return "sleep";
  }
  const weeklyWindows = availability.weekly_windows ?? [];
  if (weeklyWindows.length === 0) return "active";
  const [year, month, day] = isoDate.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day, 12, 0, 0)).getUTCDay();
  const todaysWindows = weeklyWindows.filter((window) => window.day === weekday);
  if (todaysWindows.length === 0) return "inactive";
  const isActive = todaysWindows.some((window) =>
    slotOverlapsRange(
      hour,
      parseLocalTimeToMinutes(window.start),
      parseLocalTimeToMinutes(window.end)
    )
  );
  return isActive ? "active" : "inactive";
}

export function getCurrentTimeLineTopPx(hour: number, minute: number): number | null {
  const nowMinutes = hour * 60 + minute;
  const startMinutes = GRID_START_HOUR * 60;
  const endMinutes = GRID_END_HOUR * 60;
  if (nowMinutes < startMinutes || nowMinutes > endMinutes) return null;
  return Math.round((nowMinutes - startMinutes) * (HOUR_HEIGHT_PX / 60));
}

export interface TimelineInputItem<T = unknown> {
  id: string;
  startMin: number;
  endMin: number;
  payload: T;
}

export interface TimelinePositionedBlock<T = unknown> {
  id: string;
  startMin: number;
  endMin: number;
  topPx: number;
  heightPx: number;
  colIndex: number;
  totalCols: number;
  payload: T;
}

export function layoutDayTimelineBlocks<T>(
  items: ReadonlyArray<TimelineInputItem<T>>
): TimelinePositionedBlock<T>[] {
  const startGridMin = GRID_START_HOUR * 60;
  const endGridMin = GRID_END_HOUR * 60;
  const pxPerMin = HOUR_HEIGHT_PX / 60;

  const normalized = items
    .map((item) => {
      // Off-grid items (before 06:00 or after 23:00) stay visible as a minimum
      // block pinned to the nearest edge instead of being clamped away.
      const endsBeforeGrid = item.endMin <= startGridMin;
      const startsAfterGrid = item.startMin >= endGridMin;
      const clampedStart = endsBeforeGrid
        ? startGridMin
        : startsAfterGrid
          ? endGridMin - MIN_TIMELINE_BLOCK_MINUTES
          : Math.max(startGridMin, item.startMin);
      const clampedEnd = endsBeforeGrid
        ? startGridMin + MIN_TIMELINE_BLOCK_MINUTES
        : startsAfterGrid
          ? endGridMin
          : Math.max(
              clampedStart + MIN_TIMELINE_BLOCK_MINUTES,
              Math.min(endGridMin, item.endMin)
            );
      return {
        ...item,
        clampedStart,
        clampedEnd,
        visualEnd: Math.max(clampedStart + MIN_TIMELINE_BLOCK_MINUTES, clampedEnd)
      };
    })
    .filter((item) => item.clampedEnd > item.clampedStart)
    .sort(
      (a, b) =>
        a.clampedStart - b.clampedStart ||
        b.clampedEnd - a.clampedEnd ||
        a.id.localeCompare(b.id)
    );

  const clusters: Array<typeof normalized> = [];
  let currentCluster: typeof normalized = [];
  let clusterMaxEnd = -1;

  for (const item of normalized) {
    if (currentCluster.length === 0) {
      currentCluster = [item];
      clusterMaxEnd = item.visualEnd;
    } else if (item.clampedStart < clusterMaxEnd) {
      currentCluster.push(item);
      if (item.visualEnd > clusterMaxEnd) {
        clusterMaxEnd = item.visualEnd;
      }
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterMaxEnd = item.visualEnd;
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }

  const placed: TimelinePositionedBlock<T>[] = [];
  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const assigned: Array<{ item: (typeof normalized)[number]; colIndex: number }> = [];

    for (const item of cluster) {
      let colIndex = colEnds.findIndex((endMin) => endMin <= item.clampedStart);
      if (colIndex === -1) {
        colIndex = colEnds.length;
        colEnds.push(item.visualEnd);
      } else {
        colEnds[colIndex] = item.visualEnd;
      }
      assigned.push({ item, colIndex });
    }

    const totalCols = Math.max(1, colEnds.length);
    for (const { item, colIndex } of assigned) {
      const durationMin = Math.max(MIN_TIMELINE_BLOCK_MINUTES, item.clampedEnd - item.clampedStart);
      placed.push({
        id: item.id,
        startMin: item.clampedStart,
        endMin: item.clampedEnd,
        topPx: Math.round((item.clampedStart - startGridMin) * pxPerMin),
        heightPx: Math.round(durationMin * pxPerMin),
        colIndex,
        totalCols,
        payload: item.payload
      });
    }
  }

  return placed;
}

type DayTimelinePayload =
  | { kind: "commitment"; item: Commitment }
  | { kind: "session"; item: CalendarSessionItem };

type SelectedCalendarItem =
  | { kind: "commitment"; item: Commitment }
  | { kind: "session"; item: CalendarSessionItem }
  | { kind: "deadline"; item: CalendarDeadlineItem };

type DayAgendaEntry =
  | {
      kind: "commitment";
      id: string;
      sortMs: number;
      item: Commitment;
    }
  | {
      kind: "session";
      id: string;
      sortMs: number;
      item: CalendarSessionItem;
    }
  | {
      kind: "deadline";
      id: string;
      sortMs: number;
      item: CalendarDeadlineItem;
    };

function diffIsoDays(fromIsoDate: string, toIsoDate: string): number {
  const [fy, fm, fd] = fromIsoDate.split("-").map(Number);
  const [ty, tm, td] = toIsoDate.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

function buildWeekStrip(anchorIsoDate: string, timezone: string): CalendarDayColumn[] {
  const [y, m, d] = anchorIsoDate.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  const mondayIso = shiftIsoDate(anchorIsoDate, diffToMonday);
  const todayIso = getLocalDateKeyInZone(new Date().toISOString(), timezone);

  const strip: CalendarDayColumn[] = [];
  for (let i = 0; i < 7; i += 1) {
    const isoDate = shiftIsoDate(mondayIso, i);
    const [sy, sm, sd] = isoDate.split("-").map(Number);
    const probe = new Date(Date.UTC(sy, sm - 1, sd, 12, 0, 0));
    const weekdayShort = new Intl.DateTimeFormat("id-ID", {
      timeZone: "UTC",
      weekday: "short"
    }).format(probe);
    const monthShort = new Intl.DateTimeFormat("id-ID", {
      timeZone: "UTC",
      month: "short"
    }).format(probe);
    strip.push({
      isoDate,
      weekdayShort,
      dayNumber: sd,
      monthShort,
      isToday: isoDate === todayIso
    });
  }
  return strip;
}

function TagChips({
  tags,
  tone = "sand"
}: {
  tags: readonly string[];
  tone?: "sand" | "surface";
}) {
  if (tags.length === 0) return null;
  const pillClass =
    tone === "surface"
      ? "bg-surface/85 text-ink border border-border/70"
      : "bg-sand text-ink";
  return (
    <div className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <span
          key={tag}
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${pillClass}`}
        >
          #{tag}
        </span>
      ))}
    </div>
  );
}

export function CalendarScreen({
  calendar,
  days,
  view,
  timezone,
  loading,
  error,
  tasks,
  commitments,
  commitmentsLoading,
  onCommitmentsChanged,
  onViewChange,
  onShiftRange,
  onJumpToday,
  onRetry,
  onCreateAtSlot,
  onOpenPlanPreview,
  onAskAssistant,
  availability,
  onScheduleWithAi
}: CalendarScreenProps) {
  const [selectedItem, setSelectedItem] = useState<SelectedCalendarItem | null>(null);
  const selectedSessionLabels =
    selectedItem?.kind === "session"
      ? getSessionDisplayLabels(selectedItem.item.title, selectedItem.item.task_title)
      : null;
  const detailDialogRef = useRef<HTMLDivElement | null>(null);
  const detailCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [nowIso, setNowIso] = useState(() => new Date().toISOString());

  useEffect(() => {
    if (view !== "week") return;
    const updateNow = () => setNowIso(new Date().toISOString());
    updateNow();
    const intervalId = window.setInterval(updateNow, 60_000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") updateNow();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [view]);

  useEffect(() => {
    if (!selectedItem) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    detailCloseBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setSelectedItem(null);
        return;
      }
      trapFocusKeyDown(detailDialogRef.current, event);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [selectedItem]);

  const timelineBlocksByDay = useMemo(() => {
    const map = new Map<string, TimelinePositionedBlock<DayTimelinePayload>[]>();
    const gridStartMin = GRID_START_HOUR * 60;
    const gridEndMin = GRID_END_HOUR * 60;

    for (const day of days) {
      const items: TimelineInputItem<DayTimelinePayload>[] = [];

      for (const c of calendar?.commitments ?? []) {
        const sDate = getLocalDateKeyInZone(c.start_at, timezone);
        const eDate = getLocalDateKeyInZone(c.end_at, timezone);
        if (day.isoDate < sDate || day.isoDate > eDate) continue;
        const sHm = getLocalHourMinuteInZone(c.start_at, timezone);
        const eHm = getLocalHourMinuteInZone(c.end_at, timezone);
        const startMin = sDate < day.isoDate ? gridStartMin : sHm.hour * 60 + sHm.minute;
        const endMin = eDate > day.isoDate ? gridEndMin : eHm.hour * 60 + eHm.minute;
        items.push({
          id: `cmt_${c.id}`,
          startMin,
          endMin,
          payload: { kind: "commitment", item: c }
        });
      }

      for (const s of calendar?.sessions ?? []) {
        const sDate = getLocalDateKeyInZone(s.start_at, timezone);
        const eDate = getLocalDateKeyInZone(s.end_at, timezone);
        if (day.isoDate < sDate || day.isoDate > eDate) continue;
        const sHm = getLocalHourMinuteInZone(s.start_at, timezone);
        const eHm = getLocalHourMinuteInZone(s.end_at, timezone);
        const startMin = sDate < day.isoDate ? gridStartMin : sHm.hour * 60 + sHm.minute;
        const endMin = eDate > day.isoDate ? gridEndMin : eHm.hour * 60 + eHm.minute;
        items.push({
          id: `ses_${s.id}`,
          startMin,
          endMin,
          payload: { kind: "session", item: s }
        });
      }

      map.set(day.isoDate, layoutDayTimelineBlocks(items));
    }

    return map;
  }, [days, calendar, timezone]);

  const deadlinesByDay = useMemo(() => {
    const map = new Map<string, CalendarDeadlineItem[]>();
    for (const d of calendar?.deadlines ?? []) {
      const dateKey = getLocalDateKeyInZone(d.deadline, timezone);
      const list = map.get(dateKey) ?? [];
      list.push(d);
      map.set(dateKey, list);
    }
    return map;
  }, [calendar, timezone]);

  const timelineDeadlinesByDay = useMemo(() => {
    const timed = new Map<string, Array<{ dl: CalendarDeadlineItem; topPx: number }>>();
    const offGrid = new Map<string, CalendarDeadlineItem[]>();
    const startGridMin = GRID_START_HOUR * 60;
    const endGridMin = GRID_END_HOUR * 60;
    const pxPerMin = HOUR_HEIGHT_PX / 60;

    for (const [dateKey, list] of deadlinesByDay.entries()) {
      const sorted = list.slice().sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline));
      const inRange: Array<{ dl: CalendarDeadlineItem; topPx: number }> = [];
      const outRange: CalendarDeadlineItem[] = [];
      let lastTop = -999;

      for (const dl of sorted) {
        const { hour, minute } = getLocalHourMinuteInZone(dl.deadline, timezone);
        const dlMin = hour * 60 + minute;
        if (dlMin >= startGridMin && dlMin <= endGridMin) {
          const rawTop = Math.round((dlMin - startGridMin) * pxPerMin);
          const clampedTop = Math.min(
            TIMELINE_HEIGHT_PX - 24,
            Math.max(0, Math.max(rawTop, lastTop + 24))
          );
          inRange.push({ dl, topPx: clampedTop });
          lastTop = clampedTop;
        } else {
          outRange.push(dl);
        }
      }

      timed.set(dateKey, inRange);
      offGrid.set(dateKey, outRange);
    }

    return { timed, offGrid };
  }, [deadlinesByDay, timezone]);

  const activeDay = days[0] ?? null;

  const dayStrip = useMemo(() => {
    if (view !== "day" || !activeDay) return [];
    return buildWeekStrip(activeDay.isoDate, timezone);
  }, [view, activeDay, timezone]);

  const dayAgendaEntries = useMemo(() => {
    if (view !== "day" || !activeDay || !calendar) return [];
    const targetIso = activeDay.isoDate;
    const entries: DayAgendaEntry[] = [];

    for (const c of calendar.commitments) {
      if (getLocalDateKeyInZone(c.start_at, timezone) !== targetIso) continue;
      entries.push({
        kind: "commitment",
        id: `c_${c.id}`,
        sortMs: Date.parse(c.start_at),
        item: c
      });
    }
    for (const s of calendar.sessions) {
      if (getLocalDateKeyInZone(s.start_at, timezone) !== targetIso) continue;
      entries.push({
        kind: "session",
        id: `s_${s.id}`,
        sortMs: Date.parse(s.start_at),
        item: s
      });
    }
    for (const d of calendar.deadlines) {
      if (getLocalDateKeyInZone(d.deadline, timezone) !== targetIso) continue;
      entries.push({
        kind: "deadline",
        id: `d_${d.task_id}`,
        sortMs: Date.parse(d.deadline),
        item: d
      });
    }

    return entries.sort((a, b) => a.sortMs - b.sortMs || a.id.localeCompare(b.id));
  }, [view, activeDay, calendar, timezone]);

  const rangeTitle =
    days.length === 1
      ? `${days[0].weekdayShort}, ${days[0].dayNumber} ${days[0].monthShort}`
      : days.length > 1
        ? `${days[0].dayNumber} ${days[0].monthShort} – ${days[days.length - 1].dayNumber} ${days[days.length - 1].monthShort}`
        : "";

  const pad = (n: number) => String(n).padStart(2, "0");

  const handleScheduleWithAi = () => {
    if (!activeDay) return;
    if (onScheduleWithAi) {
      onScheduleWithAi(
        `Jadwalkan kegiatan pada ${activeDay.isoDate} — ceritakan kegiatan dan waktu yang diinginkan.`
      );
      return;
    }
    onCreateAtSlot(`${activeDay.isoDate}T09:00`);
  };

  return (
    <div className="space-y-6">
      <ErrorBanner error={error} onRetry={onRetry} retryLabel="Muat Ulang Kalender" />

      {/* Top Toolbar */}
      <section className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 rounded-xl border border-border bg-surface p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-canvas p-0.5">
            <button
              type="button"
              onClick={() => onViewChange("week")}
              aria-pressed={view === "week"}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                view === "week" ? "bg-primary text-surface" : "text-ink hover:bg-sand"
              }`}
            >
              Minggu
            </button>
            <button
              type="button"
              onClick={() => onViewChange("day")}
              aria-pressed={view === "day"}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                view === "day" ? "bg-primary text-surface" : "text-ink hover:bg-sand"
              }`}
            >
              Hari
            </button>
          </div>

          <div className="flex items-center gap-1">
            <Button
              variant="secondary"
              size="sm"
              aria-label={view === "week" ? "Minggu sebelumnya" : "Hari sebelumnya"}
              onClick={() => onShiftRange(view === "week" ? -7 : -1)}
            >
              <ChevronLeftIcon size={15} />
            </Button>
            <Button variant="secondary" size="sm" onClick={onJumpToday}>
              Hari Ini
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-label={view === "week" ? "Minggu berikutnya" : "Hari berikutnya"}
              onClick={() => onShiftRange(view === "week" ? 7 : 1)}
            >
              <ChevronRightIcon size={15} />
            </Button>
          </div>

          <span className="tabular-time text-sm font-semibold text-ink">{rangeTitle}</span>
        </div>

        {/* Legend (Non-Color Signal Rule: border + label + icon) */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs">
          <StatusPill tone="neutral" icon={<CalendarClockIcon size={12} />} className="px-2.5 py-0.5 text-[11px] sm:px-3 sm:py-1 sm:text-xs">
            Komitmen Tetap
          </StatusPill>
          <StatusPill tone="primary" icon={<CheckCircleIcon size={12} />} className="px-2.5 py-0.5 text-[11px] sm:px-3 sm:py-1 sm:text-xs">
            Rencana Aktif
          </StatusPill>
          <StatusPill tone="coral" icon={<FlagIcon size={12} />} className="px-2.5 py-0.5 text-[11px] sm:px-3 sm:py-1 sm:text-xs">
            Target / Deadline
          </StatusPill>
        </div>
      </section>

      {/* Main Calendar View: Agenda Harian (day) or Grid Mingguan (week) */}
      {loading && !calendar ? (
        <LoadingSkeleton rows={4} />
      ) : view === "day" && activeDay ? (
        <section
          aria-label="Agenda Harian Kalender"
          className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-4"
        >
          {/* 7-day strip */}
          <div
            role="group"
            aria-label="Pilih hari dalam minggu"
            className="grid grid-cols-7 gap-1.5"
          >
            {dayStrip.map((stripDay) => {
              const isSelected = stripDay.isoDate === activeDay.isoDate;
              return (
                <button
                  key={stripDay.isoDate}
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={`${stripDay.weekdayShort}, ${stripDay.dayNumber} ${stripDay.monthShort}`}
                  onClick={() => {
                    const delta = diffIsoDays(activeDay.isoDate, stripDay.isoDate);
                    if (delta !== 0) onShiftRange(delta);
                  }}
                  className={`flex flex-col items-center justify-center rounded-xl border px-1.5 py-2 text-center transition-colors cursor-pointer ${
                    isSelected
                      ? "border-primary bg-primary text-surface"
                      : stripDay.isToday
                        ? "border-primary/60 bg-primary-soft/60 text-ink hover:bg-primary-soft"
                        : "border-border bg-canvas text-ink hover:bg-sand"
                  }`}
                >
                  <span
                    className={`text-[10px] font-semibold uppercase ${
                      isSelected ? "text-surface/85" : "text-muted"
                    }`}
                  >
                    {stripDay.weekdayShort}
                  </span>
                  <span className="tabular-time mt-0.5 text-sm font-bold leading-tight">
                    {stripDay.dayNumber}
                  </span>
                  {stripDay.isToday && (
                    <span
                      aria-hidden="true"
                      className={`mt-1 h-1.5 w-1.5 rounded-full ${
                        isSelected ? "bg-surface" : "bg-primary"
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Active day header + quick add */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-ink">
                Agenda {activeDay.weekdayShort},{" "}
                <span className="tabular-time">{activeDay.dayNumber}</span> {activeDay.monthShort}
              </h2>
              {activeDay.isToday && (
                <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-surface">
                  Hari Ini
                </span>
              )}
            </div>
            <Button variant="secondary" size="sm" onClick={handleScheduleWithAi}>
              <AssistantIcon size={14} />
              <span>Jadwalkan dengan AI</span>
            </Button>
          </div>

          {/* Chronological Agenda List */}
          {dayAgendaEntries.length === 0 ? (
            <EmptyState
              embedded
              icon={<CalendarClockIcon size={20} />}
              title="Belum ada agenda pada hari ini"
              description="Belum ada komitmen tetap, sesi terencana, atau target pada tanggal ini."
              action={
                <Button variant="primary" size="sm" onClick={handleScheduleWithAi}>
                  <AssistantIcon size={14} />
                  <span>Jadwalkan dengan AI</span>
                </Button>
              }
            />
          ) : (
            <ul className="space-y-2.5" aria-label="Daftar agenda harian kronologis">
              {dayAgendaEntries.map((entry) => {
                if (entry.kind === "commitment") {
                  const c = entry.item;
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedItem({ kind: "commitment", item: c })}
                        className="w-full rounded-xl border border-border bg-sand p-3.5 text-left transition-colors hover:border-muted cursor-pointer space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="tabular-time text-xs font-semibold text-muted">
                            {formatTimeInZone(c.start_at, timezone)}–
                            {formatTimeInZone(c.end_at, timezone)}
                          </span>
                          <StatusPill tone="neutral" icon={<CalendarClockIcon size={12} />}>
                            Komitmen Tetap
                          </StatusPill>
                        </div>
                        <p className="text-sm font-semibold text-ink break-words">{c.title}</p>
                      </button>
                    </li>
                  );
                }

                if (entry.kind === "session") {
                  const s = entry.item;
                  const labels = getSessionDisplayLabels(s.title, s.task_title);
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedItem({ kind: "session", item: s })}
                        className="w-full rounded-xl border border-primary bg-primary-soft p-3.5 text-left text-ink-teal transition-opacity hover:opacity-95 cursor-pointer space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="tabular-time text-xs font-semibold">
                            {formatTimeInZone(s.start_at, timezone)}–
                            {formatTimeInZone(s.end_at, timezone)} · {s.duration_minutes} menit
                          </span>
                          <StatusPill tone="primary" icon={<CheckCircleIcon size={12} />}>
                            Rencana Aktif
                          </StatusPill>
                        </div>
                        <div>
                          <p className="text-sm font-semibold text-ink break-words">
                            {labels.primary}
                          </p>
                          {labels.context && (
                            <p className="text-xs font-medium text-ink-teal break-words">
                              Kegiatan: {labels.context}
                            </p>
                          )}
                        </div>
                        <TagChips tags={s.tags} tone="surface" />
                      </button>
                    </li>
                  );
                }

                const dl = entry.item;
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedItem({ kind: "deadline", item: dl })}
                      className="w-full rounded-xl border border-coral bg-coral-soft p-3.5 text-left text-ink-coral transition-opacity hover:opacity-95 cursor-pointer space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="tabular-time text-xs font-semibold">
                          Target pukul {formatTimeInZone(dl.deadline, timezone)}
                        </span>
                        <StatusPill tone="coral" icon={<FlagIcon size={12} />}>
                          Target / Deadline
                        </StatusPill>
                      </div>
                      <p className="text-sm font-semibold text-ink break-words">{dl.title}</p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-coral">
                        <span>{TASK_STATUS_LABELS[dl.status]}</span>
                        <TagChips tags={dl.tags} tone="surface" />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : (
        <section
          aria-label="Grid Kalender Mingguan"
          className="rounded-xl border border-border bg-surface overflow-x-auto"
        >
          <div className="min-w-[780px]">
            {/* Day Header Row (+ off-grid deadlines outside 06:00-23:00) */}
            <div
              className="grid border-b border-border bg-sand/70"
              style={{
                gridTemplateColumns: `64px repeat(${days.length}, minmax(0, 1fr))`
              }}
            >
              <div className="p-2.5 text-[11px] font-semibold text-muted border-r border-border">
                Jam
              </div>
              {days.map((day) => {
                const offGridDeadlines = timelineDeadlinesByDay.offGrid.get(day.isoDate) ?? [];
                return (
                  <div
                    key={day.isoDate}
                    className={`p-2.5 border-r border-border last:border-r-0 space-y-1.5 ${
                      day.isToday ? "bg-primary-soft/50" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-ink">
                        {day.weekdayShort},{" "}
                        <span className="tabular-time">{day.dayNumber}</span> {day.monthShort}
                      </span>
                      {day.isToday && (
                        <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-surface">
                          Hari Ini
                        </span>
                      )}
                    </div>

                    {offGridDeadlines.length > 0 && (
                      <div className="space-y-1">
                        {offGridDeadlines.map((dl) => (
                          <button
                            key={dl.task_id}
                            type="button"
                            onClick={() => setSelectedItem({ kind: "deadline", item: dl })}
                            className="flex w-full items-center gap-1 rounded-full border border-coral bg-coral-soft px-2 py-0.5 text-left text-[11px] font-semibold text-ink-coral hover:opacity-90 cursor-pointer"
                          >
                            <FlagIcon size={11} className="shrink-0" />
                            <span className="tabular-time shrink-0">
                              {formatTimeInZone(dl.deadline, timezone)}
                            </span>
                            <span className="truncate">{dl.title}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Proportional Continuous Hourly Timeline (Google Calendar style) */}
            <div
              className="grid"
              style={{
                gridTemplateColumns: `64px repeat(${days.length}, minmax(0, 1fr))`,
                height: `${TIMELINE_HEIGHT_PX}px`
              }}
            >
              {/* Time Gutter */}
              <div className="border-r border-border divide-y divide-border">
                {HOURS.map((hour) => (
                  <div
                    key={hour}
                    style={{ height: `${HOUR_HEIGHT_PX}px` }}
                    className="tabular-time px-2 py-1 text-[11px] font-medium text-muted"
                  >
                    {pad(hour)}:00
                  </div>
                ))}
              </div>

              {/* Day Columns */}
              {days.map((day) => {
                const dayBlocks = timelineBlocksByDay.get(day.isoDate) ?? [];
                const timedDeadlines = timelineDeadlinesByDay.timed.get(day.isoDate) ?? [];
                let currentTimeTopPx: number | null = null;
                if (day.isToday) {
                  const { hour, minute } = getLocalHourMinuteInZone(nowIso, timezone);
                  currentTimeTopPx = getCurrentTimeLineTopPx(hour, minute);
                }

                return (
                  <div
                    key={day.isoDate}
                    data-date={day.isoDate}
                    style={{ height: `${TIMELINE_HEIGHT_PX}px` }}
                    className={`relative border-r border-border last:border-r-0 ${
                      day.isToday ? "bg-primary-soft/15" : ""
                    }`}
                  >
                    {/* Background Hour Rows for click-to-create */}
                    <div className="divide-y divide-border">
                      {HOURS.map((hour) => {
                        const slotValue = `${day.isoDate}T${pad(hour)}:00`;
                        const slotState = getCalendarSlotState(availability, day.isoDate, hour);
                        return (
                          <div
                            key={`${day.isoDate}:${hour}`}
                            data-slot-state={slotState}
                            data-date={day.isoDate}
                            data-hour={hour}
                            style={{ height: `${HOUR_HEIGHT_PX}px` }}
                            className={`group relative ${
                              slotState === "sleep"
                                ? "bg-ink/10"
                                : slotState === "inactive"
                                  ? "bg-sand/60"
                                  : ""
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onCreateAtSlot(slotValue)}
                              aria-label={`Tambah kegiatan pada ${day.isoDate} jam ${pad(hour)}:00`}
                              className="flex h-full w-full items-center justify-center text-[11px] font-semibold text-transparent hover:bg-canvas/70 group-hover:text-primary focus-visible:text-primary focus-visible:bg-primary-soft/50 cursor-pointer"
                            >
                              <PlusIcon size={13} />
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {/* Proportional Side-by-Side Timed Blocks */}
                    {dayBlocks.map((block) => {
                      const showStepSubtitle = block.heightPx >= 60;
                      const blockStyle = {
                        top: `${block.topPx}px`,
                        height: `${block.heightPx}px`,
                        left: `calc(${(block.colIndex / block.totalCols) * 100}% + 2px)`,
                        width: `calc(${100 / block.totalCols}% - 4px)`
                      };

                      if (block.payload.kind === "commitment") {
                        const c = block.payload.item;
                        return (
                          <button
                            key={block.id}
                            type="button"
                            style={blockStyle}
                            onClick={() => setSelectedItem({ kind: "commitment", item: c })}
                            className="absolute z-10 overflow-hidden rounded-lg border border-border bg-sand/95 px-2 py-0.5 text-left text-xs text-ink shadow-xs hover:border-muted cursor-pointer flex flex-col justify-start"
                          >
                            <div className="flex min-h-0 flex-col gap-0.5 overflow-hidden">
                              <span className="tabular-time text-[9px] font-semibold leading-none text-muted">
                                {formatTimeInZone(c.start_at, timezone)}–
                                {formatTimeInZone(c.end_at, timezone)}
                              </span>
                              <p className="break-words text-[10px] font-semibold leading-[1.15] line-clamp-2">
                                {c.title}
                              </p>
                            </div>
                          </button>
                        );
                      }

                      const s = block.payload.item;
                      const labels = getSessionDisplayLabels(s.title, s.task_title);
                      return (
                        <button
                          key={block.id}
                          type="button"
                          style={blockStyle}
                          onClick={() => setSelectedItem({ kind: "session", item: s })}
                          className="absolute z-10 overflow-hidden rounded-lg border border-primary bg-primary-soft/95 px-2 py-0.5 text-left text-xs text-ink-teal shadow-xs hover:opacity-95 cursor-pointer flex flex-col justify-start"
                        >
                          <div className="flex min-h-0 flex-col gap-0.5 overflow-hidden">
                            <span className="tabular-time text-[9px] font-semibold leading-none">
                              {formatTimeInZone(s.start_at, timezone)}–
                              {formatTimeInZone(s.end_at, timezone)}
                            </span>
                            <p className="break-words text-[10px] font-semibold leading-[1.15] line-clamp-2">
                              {labels.primary}
                            </p>
                            {showStepSubtitle && labels.context && (
                              <p className="break-words text-[10px] leading-[1.15] opacity-85 line-clamp-1">
                                {labels.context}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}

                    {/* Target / Deadline Markers positioned at their deadline hour */}
                    {timedDeadlines.map(({ dl, topPx }) => (
                      <div
                        key={`dl_${dl.task_id}`}
                        style={{ top: `${topPx}px` }}
                        className="pointer-events-none absolute inset-x-0.5 z-20 border-t-2 border-coral"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedItem({ kind: "deadline", item: dl })}
                          className="pointer-events-auto mt-0.5 flex max-w-full items-center gap-1 rounded-full border border-coral bg-coral-soft px-2 py-0.5 text-left text-[10px] font-semibold text-ink-coral shadow-xs hover:opacity-95 cursor-pointer"
                        >
                          <FlagIcon size={10} className="shrink-0" />
                          <span className="tabular-time shrink-0">
                            {formatTimeInZone(dl.deadline, timezone)}
                          </span>
                          <span className="truncate">{dl.title}</span>
                        </button>
                      </div>
                    ))}

                    {/* Current time marker (today column only) */}
                    {currentTimeTopPx !== null && (
                      <div
                        data-testid="current-time-line"
                        aria-hidden="true"
                        style={{ top: `${currentTimeTopPx}px` }}
                        className="pointer-events-none absolute inset-x-0 z-30 border-t-2 border-primary"
                      >
                        <span className="absolute left-0 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      <details
        id="calendar-commitment-manager"
        className="rounded-xl border border-border bg-surface p-4 sm:p-5"
      >
        <summary className="cursor-pointer select-none text-sm font-semibold text-ink">
          Kelola Jadwal Tetap
          <span className="ml-2 text-xs font-normal text-muted">
            Acara satu kali yang tidak boleh digeser planner
          </span>
        </summary>
        <div className="mt-4">
          <CommitmentManager
            timezone={timezone}
            commitments={commitments}
            loading={commitmentsLoading}
            onCommitmentsChanged={onCommitmentsChanged}
            hideCreateForm
          />
        </div>
      </details>

      {/* Selected Calendar Item Detail Modal */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedItem(null);
          }}
        >
          <div
            ref={detailDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Detail item kalender"
            className="overlay-lift w-full max-w-lg rounded-2xl border border-border bg-surface p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                {selectedItem.kind === "commitment" && (
                  <StatusPill tone="neutral" icon={<CalendarClockIcon size={12} />}>
                    Komitmen Tetap
                  </StatusPill>
                )}
                {selectedItem.kind === "session" && (
                  <StatusPill tone="primary" icon={<CheckCircleIcon size={12} />}>
                    Sesi Rencana Aktif
                  </StatusPill>
                )}
                {selectedItem.kind === "deadline" && (
                  <StatusPill tone="coral" icon={<FlagIcon size={12} />}>
                    Target / Deadline
                  </StatusPill>
                )}
                <h3 className="mt-2 text-base font-semibold text-ink break-words">
                  {selectedSessionLabels
                    ? selectedSessionLabels.primary
                    : selectedItem.item.title}
                </h3>
                {selectedSessionLabels?.context && (
                  <p className="mt-1 text-sm font-medium text-muted break-words">
                    Kegiatan: {selectedSessionLabels.context}
                  </p>
                )}
              </div>
              <button
                ref={detailCloseBtnRef}
                type="button"
                onClick={() => setSelectedItem(null)}
                aria-label="Tutup detail item kalender"
                className="rounded-lg p-1.5 text-muted hover:bg-sand hover:text-ink cursor-pointer shrink-0"
              >
                <CloseIcon size={18} />
              </button>
            </div>

            {selectedItem.kind === "commitment" && (
              <div className="space-y-3">
                <p className="tabular-time text-sm text-muted">
                  {formatDateTimeInZone(selectedItem.item.start_at, timezone)} –{" "}
                  {formatTimeInZone(selectedItem.item.end_at, timezone)}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setSelectedItem(null);
                      document
                        .getElementById("calendar-commitment-manager")
                        ?.scrollIntoView({ block: "start" });
                    }}
                  >
                    <span>Kelola Jadwal Tetap</span>
                  </Button>
                  {onAskAssistant && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        const c = selectedItem.item;
                        setSelectedItem(null);
                        onAskAssistant(
                          `Saya ingin mengubah komitmen "${c.title}" (${formatDateTimeInZone(c.start_at, timezone)}–${formatTimeInZone(c.end_at, timezone)}).`
                        );
                      }}
                    >
                      <span>Minta Asisten Ubah</span>
                    </Button>
                  )}
                </div>
              </div>
            )}

            {selectedItem.kind === "session" && (() => {
              const s = selectedItem.item;
              const task = tasks.find((t) => t.id === s.task_id);
              return (
                <div className="space-y-3">
                  <p className="tabular-time text-xs text-muted">
                    {formatDateTimeInZone(s.start_at, timezone)} –{" "}
                    {formatTimeInZone(s.end_at, timezone)} ·{" "}
                    {s.duration_minutes} menit
                    {s.chunk_count > 1 ? ` (Bagian ${s.chunk_index}/${s.chunk_count})` : ""}
                  </p>
                  <TagChips tags={s.tags} />
                  {task?.notes?.trim() && (
                    <p className="rounded-lg bg-sand p-3 text-xs leading-5 text-ink">
                      <span className="font-semibold">Catatan kegiatan: </span>
                      {task.notes}
                    </p>
                  )}
                  <p className="rounded-lg border border-border bg-canvas p-3 text-xs leading-5 text-muted">
                    <span className="font-semibold text-ink">Info penjadwalan: </span>
                    {s.reason}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {task && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setSelectedItem(null);
                          onOpenPlanPreview(task);
                        }}
                      >
                        <LayersIcon size={14} />
                        <span>Planning Plan & Pratinjau</span>
                      </Button>
                    )}
                    {onAskAssistant && (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          setSelectedItem(null);
                          onAskAssistant(
                            `Jadwalkan ulang kegiatan "${s.task_title}" ke slot lain yang lebih longgar (saat ini di ${formatDateTimeInZone(s.start_at, timezone)}–${formatTimeInZone(s.end_at, timezone)}).`
                          );
                        }}
                      >
                        <RefreshIcon size={14} />
                        <span>Minta Asisten Reschedule</span>
                      </Button>
                    )}
                  </div>
                </div>
              );
            })()}

            {selectedItem.kind === "deadline" && (
              <div className="space-y-3">
                <p className="tabular-time text-xs text-ink-coral font-medium">
                  Target: {formatDateTimeInZone(selectedItem.item.deadline, timezone)} ·{" "}
                  {TASK_STATUS_LABELS[selectedItem.item.status]}
                </p>
                <TagChips tags={selectedItem.item.tags} />
                <div className="flex flex-wrap gap-2 pt-1">
                  {(() => {
                    const task = tasks.find((t) => t.id === selectedItem.item.task_id);
                    return task ? (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          setSelectedItem(null);
                          onOpenPlanPreview(task);
                        }}
                      >
                        <LayersIcon size={14} />
                        <span>Planning Plan & Pratinjau</span>
                      </Button>
                    ) : null;
                  })()}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Unscheduled Tasks (NEVER rendered as commitments) */}
      <section
        aria-label="Kegiatan Belum Terjadwal"
        className="rounded-xl border border-border bg-surface p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-ink">Belum terjadwal</h2>
            <p className="mt-0.5 text-xs text-muted">
              Kegiatan di bawah ini belum memiliki slot waktu yang disetujui dan tidak ditampilkan
              sebagai komitmen tetap.
            </p>
          </div>
          <StatusPill tone="draft">
            {calendar?.unscheduled.length ?? 0} kegiatan belum terjadwal
          </StatusPill>
        </div>

        {!calendar || calendar.unscheduled.length === 0 ? (
          <EmptyState
            embedded
            icon={<LayersIcon size={20} />}
            title="Tidak ada kegiatan belum terjadwal"
            description="Semua kegiatan aktif sudah memiliki jadwal, atau kamu belum menambahkan kegiatan baru."
          />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {calendar.unscheduled.map((task) => (
              <li
                key={task.id}
                className="draft-dashed rounded-xl bg-canvas p-3.5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-ink break-words">{task.title}</p>
                    <StatusPill tone="draft" className="shrink-0">
                      Belum Dijadwalkan
                    </StatusPill>
                  </div>
                  <p className="text-xs text-muted">
                    {task.estimate_minutes
                      ? `Estimasi ${task.estimate_minutes}m`
                      : "Durasi belum diisi"}
                  </p>
                  <TagChips tags={task.tags} tone="surface" />
                  {task.deadline && (
                    <p className="tabular-time inline-flex items-center gap-1 text-xs text-ink-coral">
                      <FlagIcon size={11} />
                      <span>{formatDateTimeInZone(task.deadline, timezone)}</span>
                    </p>
                  )}
                </div>

                <Button variant="secondary" size="sm" onClick={() => onOpenPlanPreview(task)}>
                  <LayersIcon size={13} />
                  <span>Planning Plan</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
