import { useState, type FormEvent } from "react";
import type { Account, Area, AreaType, Availability } from "@malamin/core";
import { api, ApiError } from "../api/client";
import {
  BrandMarkIcon,
  CalendarClockIcon,
  CheckCircleIcon,
  FolderIcon,
  PlusIcon,
  ShieldIcon,
  TrashIcon
} from "../components/Icons";
import {
  Button,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  StatusPill,
  SuccessBanner
} from "../components/ui";
import { AREA_TYPE_OPTIONS, getAreaTypeLabel } from "../utils/labels";
import { COMMON_TIMEZONES, DAY_LABELS } from "../utils/time";

export interface OnboardingProgressState {
  step: 0 | 1 | 2;
  routineSkipped: boolean;
  areaSkipped: boolean;
}

export interface OnboardingWizardProps {
  account: Account;
  areas: Area[];
  availability: Availability | null;
  progress: OnboardingProgressState;
  onProgressChange: (next: OnboardingProgressState) => void;
  onAreaCreated: (area: Area) => void;
  onAvailabilitySaved: (availability: Availability) => void;
  onCompleted: (updatedAccount: Account) => void;
  onLogout: () => void;
}

const AREA_PRESETS: ReadonlyArray<{ type: AreaType; display_name: string }> = [
  { type: "academic", display_name: "Semester 5" },
  { type: "work", display_name: "Pekerjaan" },
  { type: "project", display_name: "Proyek Pribadi" },
  { type: "health", display_name: "Kesehatan" },
  { type: "social", display_name: "Komunitas" }
];

const STEPS = [
  { index: 0 as const, label: "1. Akun & Waktu" },
  { index: 1 as const, label: "2. Area Kegiatan" },
  { index: 2 as const, label: "3. Rutinitas Opsional" }
];

export function OnboardingWizard({
  account,
  areas,
  availability,
  progress,
  onProgressChange,
  onAreaCreated,
  onAvailabilitySaved,
  onCompleted,
  onLogout
}: OnboardingWizardProps) {
  // Step 2: Area form state
  const [areaName, setAreaName] = useState("");
  const [areaType, setAreaType] = useState<AreaType>("academic");
  const [creatingArea, setCreatingArea] = useState(false);

  // Step 3: Routine form state
  const [timezone, setTimezone] = useState(availability?.timezone ?? account.timezone);
  const [sleepStart, setSleepStart] = useState(availability?.sleep_start ?? "22:30");
  const [sleepEnd, setSleepEnd] = useState(availability?.sleep_end ?? "06:00");
  const [quietHoursStart, setQuietHoursStart] = useState(
    availability?.quiet_hours_start ?? "22:00"
  );
  const [quietHoursEnd, setQuietHoursEnd] = useState(availability?.quiet_hours_end ?? "06:00");
  const [windows, setWindows] = useState<Array<{ day: number; start: string; end: string }>>(
    availability?.weekly_windows ?? [
      { day: 1, start: "19:00", end: "21:30" },
      { day: 3, start: "19:00", end: "21:30" }
    ]
  );
  const [savingRoutine, setSavingRoutine] = useState(false);

  const [completing, setCompleting] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const activeAreas = areas.filter((a) => a.status === "active");
  const defaultArea = activeAreas.find((a) => a.is_default) ?? activeAreas[0] ?? null;

  const setStep = (step: 0 | 1 | 2) => {
    setError(null);
    setFeedback(null);
    onProgressChange({ ...progress, step });
  };

  const handleCreateArea = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setFeedback(null);

    const trimmed = areaName.trim();
    if (!trimmed) {
      setError("Nama Area wajib diisi.");
      return;
    }

    setCreatingArea(true);
    try {
      const created = await api.createArea({
        type: areaType,
        display_name: trimmed,
        planning_defaults: { default_session_minutes: 45, break_minutes: 10 }
      });
      onAreaCreated(created);
      setAreaName("");
      setFeedback(`Area "${created.display_name}" berhasil ditambahkan.`);
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal membuat Area. Coba lagi.");
    } finally {
      setCreatingArea(false);
    }
  };

  const handleSaveRoutineAndComplete = async (event: FormEvent) => {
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
      await finishOnboarding();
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
          <Button variant="ghost" size="sm" onClick={onLogout}>
            Keluar
          </Button>
        </header>

        {/* Stepper */}
        <nav aria-label="Langkah pengaturan awal" className="grid grid-cols-3 gap-2">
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
        <SuccessBanner message={feedback} onDismiss={() => setFeedback(null)} />

        {/* Step 0: Account summary */}
        {progress.step === 0 && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Ringkasan Akun Lokal</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                MalamIn membantu kamu menangkap kegiatan, mengatur Area, mencatat rutinitas, dan
                memastikan jendela waktu secara deterministik — tanpa mengambil alih pekerjaanmu.
              </p>
            </div>

            <div className="rounded-xl bg-sand p-4 space-y-2.5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted">Nama tampilan</span>
                <span className="font-semibold text-ink">{account.display_name}</span>
              </div>
              <div className="border-t border-border pt-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted">Zona waktu utama</span>
                <span className="font-mono text-xs text-ink">{account.timezone}</span>
              </div>
              <div className="border-t border-border pt-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted">Area default saat ini</span>
                <span className="font-semibold text-ink">
                  {defaultArea ? defaultArea.display_name : "Pribadi (dibuat otomatis)"}
                </span>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl bg-sand p-3.5 text-xs leading-5 text-muted">
              <ShieldIcon size={16} className="mt-0.5 shrink-0 text-primary" />
              <p>
                Seluruh data tersimpan di server lokal. Kamu bisa melewati langkah non-kritis dan
                langsung mulai mencatat draft kegiatan.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Button
                variant="ghost"
                onClick={finishOnboarding}
                loading={completing}
              >
                Lewati semua & masuk
              </Button>
              <Button variant="primary" onClick={() => setStep(1)}>
                Lanjut ke Area
              </Button>
            </div>
          </section>
        )}

        {/* Step 1: Area setup */}
        {progress.step === 1 && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Susun Area Kegiatan</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                Kelompokkan kegiatanmu ke dalam Area (akademik, pekerjaan, proyek, kesehatan, atau
                pribadi). Area default tetap aktif jika kamu melewati langkah ini.
              </p>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-muted">Area aktif saat ini ({activeAreas.length})</p>
              <div className="flex flex-wrap gap-2">
                {activeAreas.map((area) => (
                  <StatusPill
                    key={area.id}
                    tone={area.is_default ? "primary" : "neutral"}
                    icon={<FolderIcon size={13} />}
                  >
                    {area.display_name} · {getAreaTypeLabel(area.type)}
                    {area.is_default ? " (Default)" : ""}
                  </StatusPill>
                ))}
              </div>
            </div>

            <div className="rounded-xl bg-sand p-4 space-y-3">
              <p className="text-xs font-semibold text-ink">Pilihan cepat</p>
              <div className="flex flex-wrap gap-2">
                {AREA_PRESETS.map((preset) => (
                  <button
                    key={preset.display_name}
                    type="button"
                    onClick={() => {
                      setAreaType(preset.type);
                      setAreaName(preset.display_name);
                    }}
                    className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold text-ink hover:border-primary hover:text-primary cursor-pointer"
                  >
                    + {preset.display_name}
                  </button>
                ))}
              </div>

              <form onSubmit={handleCreateArea} className="grid gap-3 sm:grid-cols-2 pt-1">
                <div>
                  <label htmlFor="onb-area-name" className={LABEL_CLASSES}>
                    Nama Area
                  </label>
                  <input
                    id="onb-area-name"
                    type="text"
                    maxLength={80}
                    value={areaName}
                    onChange={(e) => setAreaName(e.target.value)}
                    placeholder="Contoh: Semester 5"
                    disabled={creatingArea}
                    className={INPUT_CLASSES}
                  />
                </div>
                <div>
                  <label htmlFor="onb-area-type" className={LABEL_CLASSES}>
                    Tipe Area
                  </label>
                  <select
                    id="onb-area-type"
                    value={areaType}
                    onChange={(e) => setAreaType(e.target.value as AreaType)}
                    disabled={creatingArea}
                    className={INPUT_CLASSES}
                  >
                    {AREA_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <Button type="submit" variant="secondary" loading={creatingArea}>
                    <PlusIcon size={15} />
                    <span>{creatingArea ? "Menyimpan Area..." : "Tambah Area"}</span>
                  </Button>
                </div>
              </form>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Button variant="secondary" onClick={() => setStep(0)}>
                Kembali
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="ghost"
                  onClick={() => {
                    onProgressChange({ ...progress, areaSkipped: true, step: 2 });
                  }}
                >
                  Lewati
                </Button>
                <Button variant="primary" onClick={() => setStep(2)}>
                  Lanjut ke Rutinitas
                </Button>
              </div>
            </div>
          </section>
        )}

        {/* Step 2: Optional routine & availability */}
        {progress.step === 2 && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Rutinitas & Ketersediaan (Opsional)</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                Bantu resolusi waktu memahami jam tidur dan jendela fokus mingguanmu. Jika dilewati,
                MalamIn tidak menganggap kamu bebas komitmen — sistem akan meminta jendela waktu satu
                kali saat dibutuhkan.
              </p>
            </div>

            <form onSubmit={handleSaveRoutineAndComplete} className="space-y-4">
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
                    Belum ada slot mingguan. Kamu tetap bisa menyimpannya atau menambah slot kapan saja.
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
                    loading={completing && !savingRoutine}
                    disabled={savingRoutine}
                    onClick={() => {
                      onProgressChange({ ...progress, routineSkipped: true });
                      void finishOnboarding();
                    }}
                  >
                    Lewati & Selesaikan
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    loading={savingRoutine || completing}
                  >
                    <CheckCircleIcon size={15} />
                    <span>Simpan Rutinitas & Selesai</span>
                  </Button>
                </div>
              </div>
            </form>
          </section>
        )}
      </div>
    </div>
  );
}
