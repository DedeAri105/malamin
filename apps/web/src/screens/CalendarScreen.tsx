import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CalendarDeadlineItem,
  CalendarResponse,
  CalendarSessionItem,
  CalendarView,
  Commitment,
  Task
} from "@malamin/core";
import type { ApiError } from "../api/client";
import {
  CalendarClockIcon,
  CheckCircleIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  FlagIcon,
  LayersIcon,
  PlusIcon,
  RefreshIcon,
  SlidersIcon
} from "../components/Icons";
import {
  Button,
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  StatusPill,
  trapFocusKeyDown
} from "../components/ui";
import { TASK_STATUS_LABELS } from "../utils/labels";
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
  onViewChange: (view: CalendarView) => void;
  onShiftRange: (deltaDays: number) => void;
  onJumpToday: () => void;
  onRetry: () => void;
  onCreateAtSlot: (localDateTime: string) => void;
  onOpenPlanPreview: (task: Task) => void;
  onAskAssistant?: (prompt: string) => void;
  onOpenRoutineSettings?: () => void;
}

const GRID_START_HOUR = 6;
const GRID_END_HOUR = 23;
const HOURS = Array.from(
  { length: GRID_END_HOUR - GRID_START_HOUR },
  (_, idx) => GRID_START_HOUR + idx
);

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
  onViewChange,
  onShiftRange,
  onJumpToday,
  onRetry,
  onCreateAtSlot,
  onOpenPlanPreview,
  onAskAssistant,
  onOpenRoutineSettings
}: CalendarScreenProps) {
  const [selectedItem, setSelectedItem] = useState<SelectedCalendarItem | null>(null);
  const detailDialogRef = useRef<HTMLDivElement | null>(null);
  const detailCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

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

  const commitmentsByDayHour = useMemo(() => {
    const map = new Map<string, Commitment[]>();
    for (const c of calendar?.commitments ?? []) {
      const dateKey = getLocalDateKeyInZone(c.start_at, timezone);
      const { hour } = getLocalHourMinuteInZone(c.start_at, timezone);
      const clampedHour = Math.min(Math.max(hour, GRID_START_HOUR), GRID_END_HOUR - 1);
      const key = `${dateKey}:${clampedHour}`;
      const list = map.get(key) ?? [];
      list.push(c);
      map.set(key, list);
    }
    return map;
  }, [calendar, timezone]);

  const sessionsByDayHour = useMemo(() => {
    const map = new Map<string, CalendarSessionItem[]>();
    for (const s of calendar?.sessions ?? []) {
      const dateKey = getLocalDateKeyInZone(s.start_at, timezone);
      const { hour } = getLocalHourMinuteInZone(s.start_at, timezone);
      const clampedHour = Math.min(Math.max(hour, GRID_START_HOUR), GRID_END_HOUR - 1);
      const key = `${dateKey}:${clampedHour}`;
      const list = map.get(key) ?? [];
      list.push(s);
      map.set(key, list);
    }
    return map;
  }, [calendar, timezone]);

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
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onCreateAtSlot(`${activeDay.isoDate}T09:00`)}
            >
              <PlusIcon size={14} />
              <span>Tambah di Hari Ini</span>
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
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => onCreateAtSlot(`${activeDay.isoDate}T09:00`)}
                >
                  <PlusIcon size={14} />
                  <span>Tambah Kegiatan</span>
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
                            {s.task_title}
                          </p>
                          {s.title.trim().toLowerCase() !== s.task_title.trim().toLowerCase() && (
                            <p className="text-xs font-medium text-ink-teal break-words">
                              Langkah: {s.title}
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
            {/* Day Header Row + Deadline Markers */}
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
                const dayDeadlines = deadlinesByDay.get(day.isoDate) ?? [];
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

                    {dayDeadlines.length > 0 && (
                      <div className="space-y-1">
                        {dayDeadlines.map((dl) => (
                          <button
                            key={dl.task_id}
                            type="button"
                            onClick={() => setSelectedItem({ kind: "deadline", item: dl })}
                            className="flex w-full items-center gap-1 rounded-full border border-coral bg-coral-soft px-2 py-0.5 text-left text-[11px] font-semibold text-ink-coral hover:opacity-90 cursor-pointer"
                          >
                            <FlagIcon size={11} className="shrink-0" />
                            <span className="truncate">{dl.title}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Hourly Time Grid */}
            <div className="divide-y divide-border">
              {HOURS.map((hour) => (
                <div
                  key={hour}
                  className="grid"
                  style={{
                    gridTemplateColumns: `64px repeat(${days.length}, minmax(0, 1fr))`
                  }}
                >
                  <div className="tabular-time border-r border-border px-2 py-2 text-[11px] font-medium text-muted">
                    {pad(hour)}:00
                  </div>
                  {days.map((day) => {
                    const key = `${day.isoDate}:${hour}`;
                    const slotCommitments = commitmentsByDayHour.get(key) ?? [];
                    const slotSessions = sessionsByDayHour.get(key) ?? [];
                    const slotValue = `${day.isoDate}T${pad(hour)}:00`;
                    const hasItems = slotCommitments.length > 0 || slotSessions.length > 0;

                    return (
                      <div
                        key={key}
                        className="group relative min-h-[52px] border-r border-border last:border-r-0 p-1 space-y-1 hover:bg-canvas/70"
                      >
                        {slotCommitments.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setSelectedItem({ kind: "commitment", item: c })}
                            className="block w-full rounded-lg border border-border bg-sand px-2 py-1.5 text-left text-xs text-ink hover:border-muted cursor-pointer"
                          >
                            <div className="flex items-center gap-1 text-[10px] font-semibold text-muted">
                              <CalendarClockIcon size={11} className="shrink-0" />
                              <span className="tabular-time">
                                {formatTimeInZone(c.start_at, timezone)}–
                                {formatTimeInZone(c.end_at, timezone)}
                              </span>
                            </div>
                            <p className="truncate font-semibold">{c.title}</p>
                          </button>
                        ))}

                        {slotSessions.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setSelectedItem({ kind: "session", item: s })}
                            className="block w-full rounded-lg border border-primary bg-primary-soft px-2 py-1.5 text-left text-xs text-ink-teal hover:opacity-90 cursor-pointer"
                          >
                            <div className="flex items-center gap-1 text-[10px] font-semibold text-ink-teal">
                              <CheckCircleIcon size={11} className="shrink-0" />
                              <span className="tabular-time">
                                {formatTimeInZone(s.start_at, timezone)}–
                                {formatTimeInZone(s.end_at, timezone)}
                              </span>
                            </div>
                            <p className="truncate font-semibold">{s.task_title}</p>
                            {s.title.trim().toLowerCase() !== s.task_title.trim().toLowerCase() && (
                              <p className="truncate text-[11px] opacity-85">{s.title}</p>
                            )}
                          </button>
                        ))}

                        {!hasItems && (
                          <button
                            type="button"
                            onClick={() => onCreateAtSlot(slotValue)}
                            aria-label={`Tambah kegiatan pada ${day.isoDate} jam ${pad(hour)}:00`}
                            className="flex h-full min-h-[40px] w-full items-center justify-center rounded-md text-[11px] font-semibold text-transparent group-hover:text-primary focus-visible:text-primary focus-visible:bg-primary-soft/50 cursor-pointer"
                          >
                            <PlusIcon size={13} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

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
                  {selectedItem.kind === "session"
                    ? selectedItem.item.task_title
                    : selectedItem.item.title}
                </h3>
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
                  {onOpenRoutineSettings && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setSelectedItem(null);
                        onOpenRoutineSettings();
                      }}
                    >
                      <SlidersIcon size={14} />
                      <span>Ubah di Pengaturan</span>
                    </Button>
                  )}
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

            {selectedItem.kind === "session" && (
              <div className="space-y-3">
                <p className="text-sm text-primary font-medium break-words">
                  Langkah: {selectedItem.item.title}
                </p>
                <p className="tabular-time text-xs text-muted">
                  {formatDateTimeInZone(selectedItem.item.start_at, timezone)} –{" "}
                  {formatTimeInZone(selectedItem.item.end_at, timezone)} ·{" "}
                  {selectedItem.item.duration_minutes} menit
                  {selectedItem.item.chunk_count > 1
                    ? ` (Bagian ${selectedItem.item.chunk_index}/${selectedItem.item.chunk_count})`
                    : ""}
                </p>
                <TagChips tags={selectedItem.item.tags} />
                <p className="rounded-lg bg-sand p-3 text-xs leading-5 text-ink">
                  {selectedItem.item.reason}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {(() => {
                    const task = tasks.find((t) => t.id === selectedItem.item.task_id);
                    return task ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setSelectedItem(null);
                          onOpenPlanPreview(task);
                        }}
                      >
                        <LayersIcon size={14} />
                        <span>Susun Ulang Rencana</span>
                      </Button>
                    ) : null;
                  })()}
                  {onAskAssistant && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        const s = selectedItem.item;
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
            )}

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
