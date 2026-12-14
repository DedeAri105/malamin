import { findNextAvailableWeeklySlot, validateRoutineWeeklyWindows } from "@malamin/core";
import { TimePicker } from "./TimePicker";
import { TrashIcon } from "./Icons";

export interface WeeklyWindow {
  day: number;
  start: string;
  end: string;
}

/**
 * UI order Senin..Minggu mapped to core day numbers.
 * Verified against packages/core/src/planner.ts: Luxon weekday is
 * Senin=1 .. Sabtu=6, Minggu=7, and the planner uses `weekday % 7`,
 * so Minggu is stored as 0.
 */
export const UI_DAYS: ReadonlyArray<{ label: string; coreDay: number }> = [
  { label: "Senin", coreDay: 1 },
  { label: "Selasa", coreDay: 2 },
  { label: "Rabu", coreDay: 3 },
  { label: "Kamis", coreDay: 4 },
  { label: "Jumat", coreDay: 5 },
  { label: "Sabtu", coreDay: 6 },
  { label: "Minggu", coreDay: 0 }
];

/** UI index 0=Senin..6=Minggu -> core day number (Minggu=0). */
export function coreDayForUiIndex(uiIndex: number): number {
  return UI_DAYS[uiIndex]?.coreDay ?? uiIndex;
}

/** Core day number -> UI index 0=Senin..6=Minggu. */
export function uiIndexForCoreDay(coreDay: number): number {
  const index = UI_DAYS.findIndex((day) => day.coreDay === coreDay);
  return index === -1 ? 0 : index;
}

export const MAX_SLOTS_PER_DAY = 3;
export const DEFAULT_SLOT = { start: "08:00", end: "21:00" } as const;

function parseTimeToMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function formatMinutes(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** Slot lanjutan: mulai tepat saat slot terakhir selesai, dengan durasi yang sama. */
function nextSlotAfter(last: WeeklyWindow): { start: string; end: string } | null {
  const lastStart = parseTimeToMinutes(last.start);
  const lastEnd = parseTimeToMinutes(last.end);
  if (lastStart === null || lastEnd === null) return { ...DEFAULT_SLOT };
  const endMinutes = Math.min(lastEnd + (lastEnd - lastStart), 23 * 60 + 59);
  if (endMinutes <= lastEnd) return null;
  return { start: last.end, end: formatMinutes(endMinutes) };
}

function lastSlotOfDay(slots: WeeklyWindow[]): WeeklyWindow | undefined {
  return [...slots].sort(
    (a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end)
  )[slots.length - 1];
}

/** True bila masih ada rentang valid sesudah slot terakhir hari itu. */
function hasValidNextSlot(slots: WeeklyWindow[]): boolean {
  const last = lastSlotOfDay(slots);
  return last ? nextSlotAfter(last) !== null : true;
}

function sortWindows(windows: WeeklyWindow[]): WeeklyWindow[] {
  return [...windows].sort((a, b) => {
    const byDay = uiIndexForCoreDay(a.day) - uiIndexForCoreDay(b.day);
    return byDay !== 0 ? byDay : a.start.localeCompare(b.start);
  });
}

export interface WeeklyScheduleEditorProps {
  value: WeeklyWindow[];
  onChange: (next: WeeklyWindow[]) => void;
  disabled?: boolean;
  sleepStart?: string;
  sleepEnd?: string;
}

export function WeeklyScheduleEditor({ value, onChange, disabled = false, sleepStart, sleepEnd }: WeeklyScheduleEditorProps) {
  const validationIssues =
    sleepStart !== undefined && sleepEnd !== undefined
      ? validateRoutineWeeklyWindows({ sleepStart, sleepEnd, weeklyWindows: value })
      : [];
  const emit = (next: WeeklyWindow[]) => onChange(sortWindows(next));

  const slotsForDay = (coreDay: number) => value.filter((w) => w.day === coreDay);

  const setDayEnabled = (coreDay: number, enabled: boolean) => {
    if (!enabled) {
      emit(value.filter((w) => w.day !== coreDay));
      return;
    }
    if (slotsForDay(coreDay).length === 0) {
      emit([...value, { day: coreDay, ...DEFAULT_SLOT }]);
    }
  };

  const updateSlot = (target: WeeklyWindow, patch: Partial<WeeklyWindow>) => {
    emit(value.map((w) => (w === target ? { ...w, ...patch } : w)));
  };

  const addSlot = (coreDay: number) => {
    const slots = slotsForDay(coreDay);
    if (slots.length >= MAX_SLOTS_PER_DAY) return;
    if (sleepStart !== undefined && sleepEnd !== undefined) {
      const next = findNextAvailableWeeklySlot({
        sleepStart,
        sleepEnd,
        dayWindows: slots
      });
      if (!next) return;
      emit([...value, { day: coreDay, ...next }]);
      return;
    }
    const last = lastSlotOfDay(slots);
    const next = last ? nextSlotAfter(last) : { ...DEFAULT_SLOT };
    if (!next) return;
    emit([...value, { day: coreDay, ...next }]);
  };

  const removeSlot = (target: WeeklyWindow) => {
    emit(value.filter((w) => w !== target));
  };

  const applyPreset = (coreDays: number[]) => {
    emit(coreDays.map((day) => ({ day, ...DEFAULT_SLOT })));
  };

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold text-ink">Jam Aktif Berkegiatan</h3>
      <div className="flex flex-wrap items-center gap-2">
        <ButtonPreset
          label="Samakan hari kerja"
          disabled={disabled}
          onClick={() => applyPreset([1, 2, 3, 4, 5])}
        />
        <ButtonPreset
          label="Setiap hari"
          disabled={disabled}
          onClick={() => applyPreset(UI_DAYS.map((d) => d.coreDay))}
        />
      </div>
      <p className="text-xs leading-5 text-muted">
        Atur rentang jam kamu siap berkegiatan setiap hari. Hari yang Off dihindari asisten AI untuk blok otomatis kecuali diminta eksplisit.
      </p>

      <div className="space-y-2">
        {UI_DAYS.map((day) => {
          const slots = slotsForDay(day.coreDay);
          const enabled = slots.length > 0;
          const hasSleepScheduleForDay = sleepStart !== undefined && sleepEnd !== undefined;
          const nextSafeSlot =
            hasSleepScheduleForDay && sleepStart !== undefined && sleepEnd !== undefined
              ? findNextAvailableWeeklySlot({ sleepStart, sleepEnd, dayWindows: slots })
              : null;
          const canAddSlot =
            slots.length < MAX_SLOTS_PER_DAY &&
            (hasSleepScheduleForDay ? nextSafeSlot !== null : hasValidNextSlot(slots));
          const showNoSafeSlotHint =
            hasSleepScheduleForDay && enabled && slots.length < MAX_SLOTS_PER_DAY && nextSafeSlot === null;
          return (
            <section
              key={day.coreDay}
              aria-label={`Jadwal ${day.label}`}
              className="rounded-lg bg-surface/60 p-3 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <input
                    type="checkbox"
                    aria-label={`Aktif ${day.label}`}
                    checked={enabled}
                    disabled={disabled}
                    onChange={(e) => setDayEnabled(day.coreDay, e.target.checked)}
                    className="h-4 w-4 shrink-0 cursor-pointer disabled:cursor-not-allowed"
                  />
                  <span>{day.label}</span>
                  <span className="text-xs font-medium text-muted">{enabled ? "On" : "Off"}</span>
                </label>
                {enabled && (
                  <button
                    type="button"
                    aria-label={`Tambah slot ${day.label}`}
                    title={showNoSafeSlotHint ? "Tidak ada ruang aman tersisa pada hari ini tanpa menabrak jam tidur." : undefined}
                    disabled={disabled || !canAddSlot}
                    onClick={() => addSlot(day.coreDay)}
                    className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-sand cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    + Tambah jam
                  </button>
                )}
              </div>
              {showNoSafeSlotHint && (
                <p className="text-[11px] text-muted">
                  Tidak ada ruang aman tersisa — slot berhenti sebelum jam tidur.
                </p>
              )}

              {enabled ? (
                <div className="space-y-2">
                  {slots.map((slot, slotIndex) => {
                    const slotIssues = validationIssues.filter(
                      (issue) => issue.day === day.coreDay && issue.slotIndex === slotIndex
                    );
                    return (
                      <div
                        key={`${slot.day}-${slotIndex}-${slot.start}`}
                        className="space-y-1"
                      >
                        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
                      <div className="min-w-0">
                        <label
                          htmlFor={`weekly-${day.coreDay}-${slotIndex}-start`}
                          className="block text-[11px] font-semibold text-muted mb-1"
                        >
                          Mulai
                        </label>
                        <TimePicker
                          id={`weekly-${day.coreDay}-${slotIndex}-start`}
                          ariaLabel={`Mulai ${day.label} slot ${slotIndex + 1}`}
                          value={slot.start}
                          disabled={disabled}
                          onChange={(v) => updateSlot(slot, { start: v })}
                          className="w-full min-w-0"
                        />
                      </div>
                      <div className="min-w-0">
                        <label
                          htmlFor={`weekly-${day.coreDay}-${slotIndex}-end`}
                          className="block text-[11px] font-semibold text-muted mb-1"
                        >
                          Selesai
                        </label>
                        <TimePicker
                          id={`weekly-${day.coreDay}-${slotIndex}-end`}
                          ariaLabel={`Selesai ${day.label} slot ${slotIndex + 1}`}
                          value={slot.end}
                          disabled={disabled}
                          onChange={(v) => updateSlot(slot, { end: v })}
                          className="w-full min-w-0"
                        />
                      </div>
                      <button
                        type="button"
                        aria-label={`Hapus slot ${day.label} ${slotIndex + 1}`}
                        disabled={disabled}
                        onClick={() => removeSlot(slot)}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-muted hover:text-danger cursor-pointer disabled:opacity-50"
                      >
                        <TrashIcon size={15} />
                      </button>
                        </div>
                        {slotIssues.map((issue, issueIndex) => (
                          <p
                            key={`${issue.code}-${issueIndex}`}
                            className="text-[11px] leading-4 text-ink-danger"
                          >
                            {issue.message}
                          </p>
                        ))}
                      </div>
                    );
                  })}
                  {slots.length >= MAX_SLOTS_PER_DAY && (
                    <p className="text-[11px] text-muted">Maksimal 3 slot per hari.</p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted">Off — tidak ada jendela untuk hari ini.</p>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function ButtonPreset({
  label,
  disabled,
  onClick
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-sand cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
    >
      {label}
    </button>
  );
}
