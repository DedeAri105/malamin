import { useEffect, useState, type FormEvent } from "react";
import type { Availability } from "@malamin/core";
import { api, ApiError, updateAvailabilityProfile } from "../api/client";
import { AlertIcon, CheckCircleIcon, PlusIcon, TrashIcon } from "../components/Icons";
import {
  Button,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  StatusPill,
  SuccessBanner
} from "../components/ui";
import {
  COMMON_TIMEZONES,
  DAY_LABELS,
  getDayLabel,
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

  const handleSaveAvailability = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    if (!isValidTimezone(timezone)) {
      setError("Zona waktu IANA tidak valid.");
      return;
    }

    for (const slot of windows) {
      if (slot.end <= slot.start) {
        setError(
          `Slot pada hari ${getDayLabel(slot.day)} memiliki jam selesai lebih awal atau sama dengan jam mulai.`
        );
        return;
      }
    }

    setSavingRoutine(true);
    try {
      const saved = await api.saveAvailability(
        {
          timezone,
          sleep_start: sleepStart,
          sleep_end: sleepEnd,
          quiet_hours_start: quietHoursStart,
          quiet_hours_end: quietHoursEnd,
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
              <input
                id="routine-sleep-start"
                type="time"
                required
                value={sleepStart}
                onChange={(e) => setSleepStart(e.target.value)}
                disabled={savingRoutine}
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>
            <div>
              <label htmlFor="routine-sleep-end" className={LABEL_CLASSES}>
                Jam bangun
              </label>
              <input
                id="routine-sleep-end"
                type="time"
                required
                value={sleepEnd}
                onChange={(e) => setSleepEnd(e.target.value)}
                disabled={savingRoutine}
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="routine-quiet-start" className={LABEL_CLASSES}>
                Jam tenang mulai
              </label>
              <input
                id="routine-quiet-start"
                type="time"
                required
                value={quietHoursStart}
                onChange={(e) => setQuietHoursStart(e.target.value)}
                disabled={savingRoutine}
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>
            <div>
              <label htmlFor="routine-quiet-end" className={LABEL_CLASSES}>
                Jam tenang selesai
              </label>
              <input
                id="routine-quiet-end"
                type="time"
                required
                value={quietHoursEnd}
                onChange={(e) => setQuietHoursEnd(e.target.value)}
                disabled={savingRoutine}
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>
          </div>

          <div className="tabular-time rounded-lg bg-sand px-3 py-2 text-xs font-semibold text-muted">
            {quietHoursStart} ({activeTz}) · Jam tenang dimulai — pengingat dijeda hingga{" "}
            {quietHoursEnd}
          </div>

          <div className="rounded-xl bg-sand p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-ink">
                  Jendela ketersediaan mingguan ({windows.length}/21)
                </p>
                <p className="text-xs text-muted">
                  Tentukan jam kosong rutinmu untuk tiap hari yang ingin dipakai fokus.
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={windows.length >= 21 || savingRoutine}
                onClick={() =>
                  setWindows((prev) => [...prev, { day: 1, start: "19:00", end: "21:30" }])
                }
              >
                <PlusIcon size={14} />
                <span>Tambah Slot</span>
              </Button>
            </div>

            {windows.length === 0 ? (
              <p className="text-xs text-muted">
                Belum ada slot ketersediaan mingguan. Klik &ldquo;Tambah Slot&rdquo; untuk menambahkan.
              </p>
            ) : (
              <div className="space-y-2">
                {windows.map((slot, index) => (
                  <div
                    key={index}
                    className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_120px_120px_auto] items-center"
                  >
                    <select
                      aria-label={`Hari slot ${index + 1}`}
                      value={slot.day}
                      onChange={(e) => {
                        const day = Number(e.target.value);
                        setWindows((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, day } : item))
                        );
                      }}
                      disabled={savingRoutine}
                      className={INPUT_CLASSES}
                    >
                      {DAY_LABELS.map((d) => (
                        <option key={d.day} value={d.day}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="time"
                      aria-label={`Mulai slot ${index + 1}`}
                      value={slot.start}
                      onChange={(e) => {
                        const start = e.target.value;
                        setWindows((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, start } : item))
                        );
                      }}
                      disabled={savingRoutine}
                      className={`${INPUT_CLASSES} tabular-time`}
                    />
                    <input
                      type="time"
                      aria-label={`Selesai slot ${index + 1}`}
                      value={slot.end}
                      onChange={(e) => {
                        const end = e.target.value;
                        setWindows((prev) =>
                          prev.map((item, i) => (i === index ? { ...item, end } : item))
                        );
                      }}
                      disabled={savingRoutine}
                      className={`${INPUT_CLASSES} tabular-time`}
                    />
                    <button
                      type="button"
                      aria-label={`Hapus slot ${index + 1}`}
                      disabled={savingRoutine}
                      onClick={() => setWindows((prev) => prev.filter((_, i) => i !== index))}
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface text-muted hover:text-danger cursor-pointer"
                    >
                      <TrashIcon size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={savingRoutine}>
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
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="focus-start" className={LABEL_CLASSES}>
                Mulai fokus
              </label>
              <input
                id="focus-start"
                type="time"
                value={focusStart}
                onChange={(e) => setFocusStart(e.target.value)}
                disabled={savingFocusProfile}
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>
            <div>
              <label htmlFor="focus-end" className={LABEL_CLASSES}>
                Selesai fokus
              </label>
              <input
                id="focus-end"
                type="time"
                value={focusEnd}
                onChange={(e) => setFocusEnd(e.target.value)}
                disabled={savingFocusProfile}
                className={`${INPUT_CLASSES} tabular-time`}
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
