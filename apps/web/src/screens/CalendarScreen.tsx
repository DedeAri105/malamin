import { useMemo, useState } from "react";
import type {
  Area,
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
  FlagIcon,
  LayersIcon,
  PlusIcon
} from "../components/Icons";
import {
  Button,
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  StatusPill
} from "../components/ui";
import { TASK_STATUS_LABELS } from "../utils/labels";
import {
  formatDateTimeInZone,
  formatTimeInZone,
  getLocalDateKeyInZone,
  getLocalHourMinuteInZone,
  type CalendarDayColumn
} from "../utils/time";

export interface CalendarScreenProps {
  calendar: CalendarResponse | null;
  days: CalendarDayColumn[];
  view: CalendarView;
  timezone: string;
  loading: boolean;
  error: ApiError | string | null;
  areas: Area[];
  tasks: Task[];
  onViewChange: (view: CalendarView) => void;
  onShiftRange: (deltaDays: number) => void;
  onJumpToday: () => void;
  onRetry: () => void;
  onCreateAtSlot: (localDateTime: string) => void;
  onOpenPlanPreview: (task: Task) => void;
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

export function CalendarScreen({
  calendar,
  days,
  view,
  timezone,
  loading,
  error,
  areas,
  tasks,
  onViewChange,
  onShiftRange,
  onJumpToday,
  onRetry,
  onCreateAtSlot,
  onOpenPlanPreview
}: CalendarScreenProps) {
  const [selectedItem, setSelectedItem] = useState<SelectedCalendarItem | null>(null);

  const getAreaName = (areaId: string) =>
    areas.find((a) => a.id === areaId)?.display_name ?? "Area";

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
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4">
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
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <StatusPill tone="neutral" icon={<CalendarClockIcon size={12} />}>
            Komitmen Tetap
          </StatusPill>
          <StatusPill tone="primary" icon={<CheckCircleIcon size={12} />}>
            Rencana Aktif
          </StatusPill>
          <StatusPill tone="coral" icon={<FlagIcon size={12} />}>
            Target / Deadline
          </StatusPill>
        </div>
      </section>

      {/* Main Calendar Grid */}
      {loading && !calendar ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <section
          aria-label={view === "week" ? "Grid Kalender Mingguan" : "Grid Kalender Harian"}
          className="rounded-xl border border-border bg-surface overflow-x-auto"
        >
          <div className={view === "week" ? "min-w-[780px]" : "min-w-0"}>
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
                            <p className="truncate text-[11px] opacity-85">{s.title}</p>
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

      {/* Selected Calendar Item Detail */}
      {selectedItem && (
        <section
          aria-label="Detail item kalender"
          className="rounded-xl border border-border bg-surface p-5 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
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
            <Button variant="ghost" size="sm" onClick={() => setSelectedItem(null)}>
              Tutup
            </Button>
          </div>

          {selectedItem.kind === "commitment" && (
            <p className="tabular-time text-sm text-muted">
              {formatDateTimeInZone(selectedItem.item.start_at, timezone)} –{" "}
              {formatTimeInZone(selectedItem.item.end_at, timezone)}
            </p>
          )}

          {selectedItem.kind === "session" && (
            <div className="space-y-2">
              <p className="text-sm text-primary font-medium">
                Langkah: {selectedItem.item.title}
              </p>
              <p className="tabular-time text-xs text-muted">
                {formatDateTimeInZone(selectedItem.item.start_at, timezone)} –{" "}
                {formatTimeInZone(selectedItem.item.end_at, timezone)} ·{" "}
                {selectedItem.item.duration_minutes} menit
              </p>
              <p className="rounded-lg bg-sand p-3 text-xs text-ink">
                {selectedItem.item.reason}
              </p>
            </div>
          )}

          {selectedItem.kind === "deadline" && (
            <div className="space-y-2">
              <p className="tabular-time text-xs text-ink-coral">
                Target: {formatDateTimeInZone(selectedItem.item.deadline, timezone)} ·{" "}
                {getAreaName(selectedItem.item.area_id)} ·{" "}
                {TASK_STATUS_LABELS[selectedItem.item.status]}
              </p>
              {(() => {
                const task = tasks.find((t) => t.id === selectedItem.item.task_id);
                return task ? (
                  <Button variant="primary" size="sm" onClick={() => onOpenPlanPreview(task)}>
                    <LayersIcon size={14} />
                    <span>Susun Rencana & Pratinjau</span>
                  </Button>
                ) : null;
              })()}
            </div>
          )}
        </section>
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
                    {getAreaName(task.area_id)}
                    {task.estimate_minutes ? ` · ${task.estimate_minutes}m` : ""}
                  </p>
                  {task.deadline && (
                    <p className="tabular-time inline-flex items-center gap-1 text-xs text-ink-coral">
                      <FlagIcon size={11} />
                      <span>{formatDateTimeInZone(task.deadline, timezone)}</span>
                    </p>
                  )}
                </div>

                <Button variant="secondary" size="sm" onClick={() => onOpenPlanPreview(task)}>
                  <LayersIcon size={13} />
                  <span>Susun Rencana</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
