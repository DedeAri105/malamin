import { useState, type FormEvent } from "react";
import type { Account, Availability } from "@malamin/core";
import { api, ApiError } from "../api/client";
import {
  BrandMarkIcon,
  CalendarClockIcon,
  CheckCircleIcon,
  PlusIcon,
  ShieldIcon,
  TrashIcon
} from "../components/Icons";
import {
  Button,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  SuccessBanner
} from "../components/ui";
import { COMMON_TIMEZONES, DAY_LABELS } from "../utils/time";

export type OnboardingStep = 0 | 1 | 2 | 3 | 4;

export interface OnboardingProgressState {
  step: OnboardingStep;
  routineSkipped: boolean;
  mobileSkipped: boolean;
}

export interface OnboardingWizardProps {
  account: Account;
  availability: Availability | null;
  progress: OnboardingProgressState;
  onProgressChange: (next: OnboardingProgressState) => void;
  onAvailabilitySaved: (availability: Availability) => void;
  onCompleted: (updatedAccount: Account) => void;
  onLogout: () => void;
  logoutError: ApiError | string | null;
  loggingOut: boolean;
  onRetryLogout: () => void;
  onDismissLogoutError: () => void;
}

const DEFAULT_ROUTINE = {
  sleep_start: "22:30",
  sleep_end: "06:00",
  quiet_hours_start: "22:00",
  quiet_hours_end: "06:00",
  weekly_windows: [
    { day: 1, start: "19:00", end: "21:30" },
    { day: 3, start: "19:00", end: "21:30" }
  ]
};

const STEPS: ReadonlyArray<{ index: OnboardingStep; label: string }> = [
  { index: 0, label: "1. Mulai" },
  { index: 1, label: "2. Akun Lokal" },
  { index: 2, label: "3. Rutinitas" },
  { index: 3, label: "4. Mobile" },
  { index: 4, label: "5. Selesai" }
];

export function OnboardingWizard({
  account,
  availability,
  progress,
  onProgressChange,
  onAvailabilitySaved,
  onCompleted,
  onLogout,
  logoutError,
  loggingOut,
  onRetryLogout,
  onDismissLogoutError
}: OnboardingWizardProps) {
  const [language] = useState<"id">("id");
  const [timezone, setTimezone] = useState(availability?.timezone ?? account.timezone);
  const [sleepStart, setSleepStart] = useState(
    availability?.sleep_start ?? DEFAULT_ROUTINE.sleep_start
  );
  const [sleepEnd, setSleepEnd] = useState(availability?.sleep_end ?? DEFAULT_ROUTINE.sleep_end);
  const [quietHoursStart, setQuietHoursStart] = useState(
    availability?.quiet_hours_start ?? DEFAULT_ROUTINE.quiet_hours_start
  );
  const [quietHoursEnd, setQuietHoursEnd] = useState(
    availability?.quiet_hours_end ?? DEFAULT_ROUTINE.quiet_hours_end
  );
  const [windows, setWindows] = useState<Array<{ day: number; start: string; end: string }>>(
    availability?.weekly_windows ?? DEFAULT_ROUTINE.weekly_windows
  );
  const [savingRoutine, setSavingRoutine] = useState(false);

  const [completing, setCompleting] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const setStep = (step: OnboardingStep) => {
    setError(null);
    setFeedback(null);
    onProgressChange({ ...progress, step });
  };

  const persistTimezoneIfNeeded = async () => {
    if (timezone === (availability?.timezone ?? account.timezone)) return;
    const saved = await api.saveAvailability(
      {
        timezone,
        sleep_start: availability?.sleep_start ?? DEFAULT_ROUTINE.sleep_start,
        sleep_end: availability?.sleep_end ?? DEFAULT_ROUTINE.sleep_end,
        quiet_hours_start: availability?.quiet_hours_start ?? DEFAULT_ROUTINE.quiet_hours_start,
        quiet_hours_end: availability?.quiet_hours_end ?? DEFAULT_ROUTINE.quiet_hours_end,
        weekly_windows: availability?.weekly_windows ?? DEFAULT_ROUTINE.weekly_windows
      },
      availability?.version
    );
    onAvailabilitySaved(saved);
  };

  const handleSkipRoutine = async () => {
    setError(null);
    setFeedback(null);
    setSavingRoutine(true);
    try {
      await persistTimezoneIfNeeded();
      onProgressChange({ ...progress, routineSkipped: true, step: 3 });
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan zona waktu. Coba lagi.");
    } finally {
      setSavingRoutine(false);
    }
  };

  const handleSaveRoutineAndContinue = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setFeedback(null);

    for (const w of windows) {
      if (w.end <= w.start) {
        setError("Jam selesai pada jendela ketersediaan harus setelah jam mulai.");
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
      onProgressChange({ ...progress, routineSkipped: false, step: 3 });
      setFeedback("Rutinitas dan jam tenang tersimpan.");
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan rutinitas.");
    } finally {
      setSavingRoutine(false);
    }
  };

  const finishOnboarding = async () => {
    setError(null);
    setCompleting(true);
    try {
      await persistTimezoneIfNeeded();
      const updated = await api.completeOnboarding(account.version);
      onCompleted(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyelesaikan pengaturan awal.");
    } finally {
      setCompleting(false);
    }
  };

  const timezoneOptions = COMMON_TIMEZONES.includes(
    timezone as (typeof COMMON_TIMEZONES)[number]
  )
    ? COMMON_TIMEZONES
    : ([timezone, ...COMMON_TIMEZONES] as const);

  const localOrigin =
    typeof window !== "undefined" ? window.location.origin : "http://localhost:3040";

  return (
    <div className="min-h-screen bg-canvas px-4 py-8 text-ink">
      <div className="mx-auto max-w-2xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-surface">
              <BrandMarkIcon size={18} />
            </span>
            <div>
              <h1 className="text-xl font-bold text-ink">Pengaturan Awal MalamIn</h1>
              <p className="text-xs text-muted">
                Satu keputusan utama per langkah. Semua hasil dapat diubah nanti.
              </p>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={onLogout} loading={loggingOut}>
            Keluar
          </Button>
        </header>

        {/* Stepper */}
        <nav
          aria-label="Langkah pengaturan awal"
          className="grid grid-cols-2 gap-2 sm:grid-cols-5"
        >
          {STEPS.map((item) => {
            const active = progress.step === item.index;
            const completed = progress.step > item.index;
            return (
              <button
                key={item.index}
                type="button"
                aria-current={active ? "step" : undefined}
                onClick={() => setStep(item.index)}
                className={`min-h-10 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? "border-primary bg-primary-soft text-ink-teal"
                    : completed
                      ? "border-sage bg-sage-soft text-ink-sage"
                      : "border-border bg-surface text-muted hover:bg-sand"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <ErrorBanner error={error} onDismiss={() => setError(null)} />
        <ErrorBanner
          error={logoutError}
          onRetry={onRetryLogout}
          onDismiss={onDismissLogoutError}
          retryLabel="Coba Keluar Lagi"
        />
        <SuccessBanner message={feedback} onDismiss={() => setFeedback(null)} />

        {/* Step 0: Welcome + Bahasa + Timezone */}
        {progress.step === 0 && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Selamat Datang di MalamIn</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                MalamIn membantumu merencanakan kegiatan secara lokal dan tenang — tanpa mengambil
                alih pekerjaanmu.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="onb-welcome-lang" className={LABEL_CLASSES}>
                  Bahasa antarmuka
                </label>
                <select
                  id="onb-welcome-lang"
                  value={language}
                  disabled
                  className={INPUT_CLASSES}
                >
                  <option value="id">Bahasa Indonesia</option>
                </select>
              </div>
              <div>
                <label htmlFor="onb-welcome-tz" className={LABEL_CLASSES}>
                  Zona waktu utama (IANA)
                </label>
                <select
                  id="onb-welcome-tz"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className={INPUT_CLASSES}
                >
                  {timezoneOptions.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Button variant="ghost" onClick={finishOnboarding} loading={completing}>
                Lewati semua & masuk
              </Button>
              <Button variant="primary" onClick={() => setStep(1)}>
                Lanjut ke Akun Lokal
              </Button>
            </div>
          </section>
        )}

        {/* Step 1: Akun Lokal */}
        {progress.step === 1 && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Ringkasan Akun Lokal</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                Akunmu tersimpan di server lokal tanpa login cloud wajib.
              </p>
            </div>

            <div className="rounded-xl bg-sand p-4 space-y-2.5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted">Nama tampilan</span>
                <span className="font-semibold text-ink">{account.display_name}</span>
              </div>
              <div className="border-t border-border pt-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted">Zona waktu acuan</span>
                <span className="font-mono text-xs text-ink">{timezone}</span>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl bg-sand p-3.5 text-xs leading-5 text-muted">
              <ShieldIcon size={16} className="mt-0.5 shrink-0 text-primary" />
              <p>
                Kegiatan dapat dikelompokkan bebas dengan Tag saat kamu mencatat draft atau tugas.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Button variant="secondary" onClick={() => setStep(0)}>
                Kembali
              </Button>
              <Button variant="primary" onClick={() => setStep(2)}>
                Lanjut ke Rutinitas
              </Button>
            </div>
          </section>
        )}

        {/* Step 2: Optional Routine & Quiet Hours */}
        {progress.step === 2 && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">
                Rutinitas & Jam Tenang (Opsional)
              </h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                Jika dilewati, MalamIn tidak menganggap kamu bebas komitmen dan akan meminta jendela
                waktu satu kali saat menyusun rencana.
              </p>
            </div>

            <form onSubmit={handleSaveRoutineAndContinue} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="onb-tz" className={LABEL_CLASSES}>
                    Zona waktu
                  </label>
                  <select
                    id="onb-tz"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    disabled={savingRoutine || completing}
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
                  <label htmlFor="onb-sleep-start" className={LABEL_CLASSES}>
                    Mulai tidur
                  </label>
                  <input
                    id="onb-sleep-start"
                    type="time"
                    value={sleepStart}
                    onChange={(e) => setSleepStart(e.target.value)}
                    disabled={savingRoutine || completing}
                    className={`${INPUT_CLASSES} tabular-time`}
                  />
                </div>
                <div>
                  <label htmlFor="onb-sleep-end" className={LABEL_CLASSES}>
                    Bangun
                  </label>
                  <input
                    id="onb-sleep-end"
                    type="time"
                    value={sleepEnd}
                    onChange={(e) => setSleepEnd(e.target.value)}
                    disabled={savingRoutine || completing}
                    className={`${INPUT_CLASSES} tabular-time`}
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="onb-quiet-start" className={LABEL_CLASSES}>
                    Jam tenang mulai
                  </label>
                  <input
                    id="onb-quiet-start"
                    type="time"
                    value={quietHoursStart}
                    onChange={(e) => setQuietHoursStart(e.target.value)}
                    disabled={savingRoutine || completing}
                    className={`${INPUT_CLASSES} tabular-time`}
                  />
                </div>
                <div>
                  <label htmlFor="onb-quiet-end" className={LABEL_CLASSES}>
                    Jam tenang selesai
                  </label>
                  <input
                    id="onb-quiet-end"
                    type="time"
                    value={quietHoursEnd}
                    onChange={(e) => setQuietHoursEnd(e.target.value)}
                    disabled={savingRoutine || completing}
                    className={`${INPUT_CLASSES} tabular-time`}
                  />
                </div>
              </div>

              <div className="rounded-xl bg-sand p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CalendarClockIcon size={16} className="text-primary" />
                    <span className="text-xs font-semibold text-ink">
                      Jendela ketersediaan mingguan
                    </span>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={windows.length >= 21 || savingRoutine || completing}
                    onClick={() =>
                      setWindows((prev) => [...prev, { day: 2, start: "19:00", end: "21:00" }])
                    }
                  >
                    <PlusIcon size={14} />
                    <span>Tambah Slot</span>
                  </Button>
                </div>

                {windows.length === 0 ? (
                  <p className="text-xs text-muted">
                    Belum ada slot mingguan. Kamu tetap bisa menyimpannya atau menambah slot kapan
                    saja.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {windows.map((slot, index) => (
                      <div
                        key={index}
                        className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_110px_110px_auto] items-center"
                      >
                        <select
                          aria-label={`Hari untuk slot ${index + 1}`}
                          value={slot.day}
                          onChange={(e) => {
                            const day = Number(e.target.value);
                            setWindows((prev) =>
                              prev.map((item, i) => (i === index ? { ...item, day } : item))
                            );
                          }}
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
                          aria-label={`Jam mulai slot ${index + 1}`}
                          value={slot.start}
                          onChange={(e) => {
                            const start = e.target.value;
                            setWindows((prev) =>
                              prev.map((item, i) => (i === index ? { ...item, start } : item))
                            );
                          }}
                          className={`${INPUT_CLASSES} tabular-time`}
                        />
                        <input
                          type="time"
                          aria-label={`Jam selesai slot ${index + 1}`}
                          value={slot.end}
                          onChange={(e) => {
                            const end = e.target.value;
                            setWindows((prev) =>
                              prev.map((item, i) => (i === index ? { ...item, end } : item))
                            );
                          }}
                          className={`${INPUT_CLASSES} tabular-time`}
                        />
                        <button
                          type="button"
                          aria-label={`Hapus slot ${index + 1}`}
                          onClick={() =>
                            setWindows((prev) => prev.filter((_, i) => i !== index))
                          }
                          className="flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface text-muted hover:text-danger cursor-pointer"
                        >
                          <TrashIcon size={15} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <Button
                  variant="secondary"
                  onClick={() => setStep(1)}
                  disabled={savingRoutine || completing}
                >
                  Kembali
                </Button>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="ghost"
                    disabled={savingRoutine || completing}
                    onClick={handleSkipRoutine}
                  >
                    Lewati
                  </Button>
                  <Button type="submit" variant="primary" loading={savingRoutine}>
                    Simpan Rutinitas & Lanjut
                  </Button>
                </div>
              </div>
            </form>
          </section>
        )}

        {/* Step 3: Optional Mobile Connection */}
        {progress.step === 3 && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Koneksi Mobile (Opsional)</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                Aplikasi pendamping mobile akan terhubung memakai URL server lokal dan sesi
                terautentikasi yang bisa diatur kapan saja di Pengaturan.
              </p>
            </div>

            <div className="rounded-xl bg-sand p-4 space-y-1.5 text-xs">
              <p className="font-semibold text-ink">Alamat server lokal saat ini</p>
              <p className="font-mono text-muted break-all">{localOrigin}</p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Button variant="secondary" onClick={() => setStep(2)}>
                Kembali
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="ghost"
                  onClick={() => {
                    onProgressChange({ ...progress, mobileSkipped: true, step: 4 });
                  }}
                >
                  Lewati
                </Button>
                <Button variant="primary" onClick={() => setStep(4)}>
                  Lanjut
                </Button>
              </div>
            </div>
          </section>
        )}

        {/* Step 4: Done */}
        {progress.step === 4 && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Siap Memulai Hari Ini</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                Pengaturan awal selesai dan seluruh pilihan dapat kamu ubah kapan saja di
                Pengaturan.
              </p>
            </div>

            <ul className="rounded-xl bg-sand p-4 space-y-2 text-xs text-ink">
              <li>
                <span className="font-semibold">Akun lokal:</span> {account.display_name} siap
                digunakan di perangkat ini.
              </li>
              <li>
                <span className="font-semibold">Zona waktu:</span>{" "}
                <span className="font-mono">{availability?.timezone ?? timezone}</span> aktif
                sebagai acuan jadwal.
              </li>
              <li>
                <span className="font-semibold">Rutinitas:</span>{" "}
                {availability && !progress.routineSkipped
                  ? "Jam tidur, jam tenang, dan jendela mingguan tersimpan."
                  : "Dilewati — MalamIn akan menanyakan jendela waktu saat merencanakan."}
              </li>
              <li>
                <span className="font-semibold">Koneksi mobile:</span>{" "}
                {progress.mobileSkipped
                  ? "Dapat dihubungkan nanti melalui Pengaturan."
                  : "Siap diatur nanti melalui Pengaturan."}
              </li>
            </ul>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Button variant="secondary" onClick={() => setStep(3)} disabled={completing}>
                Kembali
              </Button>
              <Button variant="primary" onClick={finishOnboarding} loading={completing}>
                <CheckCircleIcon size={15} />
                <span>Masuk ke Hari Ini</span>
              </Button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
