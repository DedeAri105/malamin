import { useEffect, useState, type FormEvent } from "react";
import { validateRoutineWeeklyWindows, type Availability } from "@malamin/core";
import { api, ApiError, updateAvailabilityProfile } from "../api/client";
import { AlertIcon, CheckCircleIcon } from "../components/Icons";
import {
  Button,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  StatusPill,
  SuccessBanner
} from "../components/ui";
import { WeeklyScheduleEditor } from "../components/WeeklyScheduleEditor";
import { TimePicker } from "../components/TimePicker";
import {
  COMMON_TIMEZONES,
  isValidTimezone
} from "../utils/time";

function isAvailabilityRecord(value: unknown): value is Availability {
  return (
    typeof value === "object" &&
    value !== null &&
    "version" in value &&
    "timezone" in value
  );
}

export interface RoutineCommitmentsScreenProps {
  accountTimezone: string;
  availability: Availability | null;
  onAvailabilitySaved: (availability: Availability) => void;
  onCommitmentsChanged: () => Promise<void>;
}

export function RoutineCommitmentsScreen({
  accountTimezone,
  availability,
  onAvailabilitySaved,
  onCommitmentsChanged
}: RoutineCommitmentsScreenProps) {
  // Availability state
  const [timezone, setTimezone] = useState(availability?.timezone ?? accountTimezone);
  const [sleepStart, setSleepStart] = useState(availability?.sleep_start ?? "22:30");
  const [sleepEnd, setSleepEnd] = useState(availability?.sleep_end ?? "06:00");
  const [quietHoursStart, setQuietHoursStart] = useState(
    availability?.quiet_hours_start ?? "22:00"
  );
  const [quietHoursEnd, setQuietHoursEnd] = useState(availability?.quiet_hours_end ?? "06:00");
  const [separateQuietHours, setSeparateQuietHours] = useState(
    () =>
      (availability?.quiet_hours_start ?? null) !== (availability?.sleep_start ?? null) ||
      (availability?.quiet_hours_end ?? null) !== (availability?.sleep_end ?? null)
  );
  const [windows, setWindows] = useState<Array<{ day: number; start: string; end: string }>>(
    availability?.weekly_windows ?? []
  );
  const [savingRoutine, setSavingRoutine] = useState(false);
  const [focusStart, setFocusStart] = useState(availability?.focus_start ?? "");
  const [focusEnd, setFocusEnd] = useState(availability?.focus_end ?? "");
  const [preferredSessionMinutes, setPreferredSessionMinutes] = useState(
    availability?.preferred_session_minutes?.toString() ?? ""
  );
  const [preferredBreakMinutes, setPreferredBreakMinutes] = useState(
    availability?.preferred_break_minutes?.toString() ?? ""
  );
  const [savingFocusProfile, setSavingFocusProfile] = useState(false);

  // Sync form when server availability updates externally
  useEffect(() => {
    if (!availability) return;
    setTimezone(availability.timezone);
    setSleepStart(availability.sleep_start);
    setSleepEnd(availability.sleep_end);
    setQuietHoursStart(availability.quiet_hours_start);
    setQuietHoursEnd(availability.quiet_hours_end);
    setSeparateQuietHours(
      availability.quiet_hours_start !== availability.sleep_start ||
        availability.quiet_hours_end !== availability.sleep_end
    );
    setWindows(availability.weekly_windows);
    setFocusStart(availability.focus_start ?? "");
    setFocusEnd(availability.focus_end ?? "");
    setPreferredSessionMinutes(availability.preferred_session_minutes?.toString() ?? "");
    setPreferredBreakMinutes(availability.preferred_break_minutes?.toString() ?? "");
  }, [availability]);

  const [error, setError] = useState<ApiError | string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const activeTz = isValidTimezone(timezone) ? timezone : accountTimezone;

  const timezoneOptions = COMMON_TIMEZONES.includes(
    timezone as (typeof COMMON_TIMEZONES)[number]
  )
    ? COMMON_TIMEZONES
    : ([timezone, ...COMMON_TIMEZONES] as const);

  const routineIssues = validateRoutineWeeklyWindows({
    sleepStart,
    sleepEnd,
    weeklyWindows: windows
  });

  const handleSaveAvailability = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    if (!isValidTimezone(timezone)) {
      setError("Zona waktu IANA tidak valid.");
      return;
    }

    const currentIssues = validateRoutineWeeklyWindows({
      sleepStart,
      sleepEnd,
      weeklyWindows: windows
    });
    if (currentIssues.length > 0) {
      setError(currentIssues[0]?.message ?? "Jam aktif tidak valid.");
      return;
    }
    const effectiveQuietStart = separateQuietHours ? quietHoursStart : sleepStart;
    const effectiveQuietEnd = separateQuietHours ? quietHoursEnd : sleepEnd;

    setSavingRoutine(true);
    try {
      const saved = await api.saveAvailability(
        {
          timezone,
          sleep_start: sleepStart,
          sleep_end: sleepEnd,
          quiet_hours_start: effectiveQuietStart,
          quiet_hours_end: effectiveQuietEnd,
          weekly_windows: windows
        },
        availability?.version
      );
      onAvailabilitySaved(saved);
      setSuccess("Rutinitas, jam tenang, dan ketersediaan mingguan berhasil disimpan.");
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan rutinitas.");
    } finally {
      setSavingRoutine(false);
    }
  };

  const handleSaveFocusProfile = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    const sessionMinutes =
      preferredSessionMinutes.trim() === "" ? null : Number(preferredSessionMinutes);
    const breakMinutes =
      preferredBreakMinutes.trim() === "" ? null : Number(preferredBreakMinutes);
    if (
      sessionMinutes !== null &&
      (!Number.isInteger(sessionMinutes) || sessionMinutes < 5 || sessionMinutes > 240)
    ) {
      setError("Durasi sesi fokus harus bilangan bulat 5-240 menit.");
      return;
    }
    if (
      breakMinutes !== null &&
      (!Number.isInteger(breakMinutes) || breakMinutes < 1 || breakMinutes > 120)
    ) {
      setError("Durasi istirahat harus bilangan bulat 1-120 menit.");
      return;
    }

    setSavingFocusProfile(true);
    try {
      const saved = await updateAvailabilityProfile({
        focus_start: focusStart || null,
        focus_end: focusEnd || null,
        preferred_session_minutes: sessionMinutes,
        preferred_break_minutes: breakMinutes
      });
      setSuccess("Profil fokus dan ritme kerja berhasil disimpan.");
      if (isAvailabilityRecord(saved)) onAvailabilitySaved(saved);
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan profil fokus.");
    } finally {
      setSavingFocusProfile(false);
    }
  };

  return (
    <div className="space-y-6">
      <ErrorBanner
        error={error}
        onRetry={() => void onCommitmentsChanged()}
        onDismiss={() => setError(null)}
      />
      <SuccessBanner message={success} onDismiss={() => setSuccess(null)} />

      {/* Section 1: Routine & Weekly Availability */}
      <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">Rutinitas & Ketersediaan Mingguan</h2>
            <p className="mt-1 text-xs leading-5 text-muted">
              Jam tidur dan jendela ketersediaan dipakai server untuk resolusi waktu eksplisit.
              Semua waktu disimpan bersama zona waktu IANA.
            </p>
          </div>
          {availability ? (
            <StatusPill tone="sage" icon={<CheckCircleIcon size={12} />}>
              Tersimpan · v{availability.version}
            </StatusPill>
          ) : (
            <StatusPill tone="warning" icon={<AlertIcon size={12} />}>
              Belum Diisi
            </StatusPill>
          )}
        </div>

        {!availability && (
          <div className="rounded-xl bg-sand p-3.5 text-xs leading-5 text-ink">
            Rutinitas belum diisi. MalamIn tidak menganggap kamu bebas komitmen — saat resolusi
            waktu atau perencanaan, sistem akan meminta jendela waktu satu kali secara eksplisit.
          </div>
        )}

        <form onSubmit={handleSaveAvailability} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="routine-tz" className={LABEL_CLASSES}>
                Zona waktu (IANA)
              </label>
              <select
                id="routine-tz"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                disabled={savingRoutine}
                className={INPUT_CLASSES}
              >
                {timezoneOptions.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="routine-sleep-start" className={LABEL_CLASSES}>
                Jam mulai tidur
              </label>
              <TimePicker
                id="routine-sleep-start"
                value={sleepStart}
                onChange={(v) => setSleepStart(v)}
                disabled={savingRoutine}
              />
            </div>
            <div>
              <label htmlFor="routine-sleep-end" className={LABEL_CLASSES}>
                Jam bangun
              </label>
              <TimePicker
                id="routine-sleep-end"
                value={sleepEnd}
                onChange={(v) => setSleepEnd(v)}
                disabled={savingRoutine}
              />
            </div>
          </div>

          <div className="space-y-3">
            <label className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink">
              <input
                type="checkbox"
                aria-label="Bedakan Jam Tenang notifikasi dari Jam Tidur"
                checked={separateQuietHours}
                disabled={savingRoutine}
                onChange={(e) => {
                  const separate = e.target.checked;
                  setSeparateQuietHours(separate);
                  if (separate) {
                    setQuietHoursStart((prev) => prev || sleepStart);
                    setQuietHoursEnd((prev) => prev || sleepEnd);
                  }
                }}
                className="h-4 w-4 shrink-0 cursor-pointer disabled:cursor-not-allowed"
              />
              <span>Bedakan Jam Tenang notifikasi dari Jam Tidur</span>
            </label>
            <p className="text-xs leading-5 text-muted">
              Defaultnya Jam Tenang mengikuti Jam Tidur. Aktifkan hanya bila notifikasi ingin
              dijeda pada jam yang berbeda dari waktu tidurmu.
            </p>

            {separateQuietHours && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="routine-quiet-start" className={LABEL_CLASSES}>
                    Jam tenang mulai
                  </label>
                  <TimePicker
                    id="routine-quiet-start"
                    value={quietHoursStart}
                    onChange={(v) => setQuietHoursStart(v)}
                    disabled={savingRoutine}
                    className="w-full min-w-0"
                  />
                </div>
                <div>
                  <label htmlFor="routine-quiet-end" className={LABEL_CLASSES}>
                    Jam tenang selesai
                  </label>
                  <TimePicker
                    id="routine-quiet-end"
                    value={quietHoursEnd}
                    onChange={(v) => setQuietHoursEnd(v)}
                    disabled={savingRoutine}
                    className="w-full min-w-0"
                  />
                </div>
              </div>
            )}

            <div className="tabular-time rounded-lg bg-sand px-3 py-2 text-xs font-semibold text-muted">
              {separateQuietHours ? quietHoursStart : sleepStart} ({activeTz}) · Jam tenang
              dimulai — pengingat dijeda hingga{" "}
              {separateQuietHours ? quietHoursEnd : sleepEnd}
            </div>
          </div>

          <div className="rounded-xl bg-sand p-4 space-y-3">
            <div>
              <p className="text-xs text-muted">
                Tentukan jam kosong rutinmu untuk tiap hari yang ingin dipakai fokus.
              </p>
            </div>
            <WeeklyScheduleEditor
              value={windows}
              onChange={setWindows}
              disabled={savingRoutine}
              sleepStart={sleepStart}
              sleepEnd={sleepEnd}
            />
          </div>

          {routineIssues.length > 0 && (
            <div
              role="alert"
              className="rounded-lg border border-danger bg-danger-soft px-3 py-2 space-y-1"
            >
              <p className="text-xs font-semibold text-ink-danger">
                Perbaiki jam aktif berikut sebelum menyimpan:
              </p>
              <ul className="space-y-0.5">
                {routineIssues.map((issue, index) => (
                  <li
                    key={`${issue.day}-${issue.slotIndex}-${issue.code}-${index}`}
                    className="text-xs text-ink-danger"
                  >
                    {issue.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex justify-end">
            <Button
              type="submit"
              variant="primary"
              loading={savingRoutine}
              disabled={routineIssues.length > 0}
            >
              {savingRoutine ? "Menyimpan rutinitas..." : "Simpan Rutinitas"}
            </Button>
          </div>
        </form>
      </section>

      {/* Section 2: Focus profile & work rhythm */}
      <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-ink">Profil Fokus &amp; Ritme Kerja</h2>
          <p className="mt-1 text-xs leading-5 text-muted">
            Jendela fokus dan durasi sesi dipakai perencana untuk menyusun blok kerja yang
            realistis. Kosongkan field untuk memakai default server.
          </p>
        </div>

        <form
          onSubmit={handleSaveFocusProfile}
          aria-label="Profil fokus dan ritme kerja"
          className="space-y-4"
        >
          <div>
            <p className="text-xs font-semibold text-ink">Jam Paling Produktif (Opsional)</p>
            <p className="mt-1 text-xs leading-5 text-muted">
              Rentang waktu favorit di dalam jam aktifmu agar AI memprioritaskan tugas berat di
              jam ini.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="focus-start" className={LABEL_CLASSES}>
                Mulai fokus
              </label>
              <TimePicker
                id="focus-start"
                value={focusStart}
                onChange={(v) => setFocusStart(v)}
                disabled={savingFocusProfile}
              />
            </div>
            <div>
              <label htmlFor="focus-end" className={LABEL_CLASSES}>
                Selesai fokus
              </label>
              <TimePicker
                id="focus-end"
                value={focusEnd}
                onChange={(v) => setFocusEnd(v)}
                disabled={savingFocusProfile}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="focus-session-minutes" className={LABEL_CLASSES}>
                Durasi sesi fokus (menit)
              </label>
              <input
                id="focus-session-minutes"
                type="number"
                min={5}
                max={240}
                value={preferredSessionMinutes}
                onChange={(e) => setPreferredSessionMinutes(e.target.value)}
                disabled={savingFocusProfile}
                className={INPUT_CLASSES}
              />
            </div>
            <div>
              <label htmlFor="focus-break-minutes" className={LABEL_CLASSES}>
                Durasi istirahat (menit)
              </label>
              <input
                id="focus-break-minutes"
                type="number"
                min={1}
                max={120}
                value={preferredBreakMinutes}
                onChange={(e) => setPreferredBreakMinutes(e.target.value)}
                disabled={savingFocusProfile}
                className={INPUT_CLASSES}
              />
            </div>
          </div>

          <div className="flex justify-end">
            <Button
              type="submit"
              variant="primary"
              loading={savingFocusProfile}
              disabled={savingFocusProfile}
            >
              Simpan Profil Fokus
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
