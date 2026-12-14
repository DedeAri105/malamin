import { useEffect, useRef, useState, type FormEvent } from "react";
import { validateRoutineWeeklyWindows, type Account, type Availability, type SessionResponse } from "@malamin/core";
import { api, ApiError } from "../api/client";
import {
  BrandMarkIcon,
  CheckCircleIcon,
  ShieldIcon
} from "../components/Icons";
import { MobilePairingSection } from "../components/MobilePairingSection";
import { WeeklyScheduleEditor } from "../components/WeeklyScheduleEditor";
import { TimePicker } from "../components/TimePicker";
import { ModelSelect } from "../components/ModelSelect";
import {
  Button,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  SuccessBanner
} from "../components/ui";
import { COMMON_TIMEZONES, detectLocalTimezone, isValidTimezone } from "../utils/time";

export type OnboardingStep = 0 | 1 | 2 | 3;

export interface OnboardingProgressState {
  step: OnboardingStep;
  routineSkipped: boolean;
  mobileSkipped: boolean;
  aiSkipped?: boolean;
}

export interface OnboardingWizardProps {
  /** Null only on an unauthenticated first run (no account/session yet). */
  account: Account | null;
  /**
   * Whether a local account already exists. Defaults to `account !== null`;
   * the coordinator passes `false` when mounting the wizard pre-auth so
   * Step 1 registers a new account instead of showing the existing summary.
   */
  accountExists?: boolean;
  availability: Availability | null;
  progress: OnboardingProgressState;
  onProgressChange: (next: OnboardingProgressState) => void;
  onAvailabilitySaved: (availability: Availability) => void;
  onCompleted: (updatedAccount: Account) => void;
  /** Fired after a successful first-run register; complete the session wiring here. */
  onRegistered?: (session: SessionResponse) => void;
  onLogout: () => void;
  logoutError: ApiError | string | null;
  loggingOut: boolean;
  onRetryLogout: () => void;
  onDismissLogoutError: () => void;
}

const DEFAULT_ROUTINE = {
  sleep_start: "22:30",
  sleep_end: "06:00",
  weekly_windows: [] as Array<{ day: number; start: string; end: string }>
};

/** Curated public BYOK providers; `custom-openai` needs a base URL, its API key is optional. */
const AI_PROVIDERS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "opencode-go", label: "OpenCode Go" },
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic" },
  { id: "google", label: "Google" },
  { id: "openrouter", label: "OpenRouter" },
  { id: "groq", label: "Groq" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "mistral", label: "Mistral AI" },
  { id: "xai", label: "xAI" },
  { id: "custom-openai", label: "Custom OpenAI-compatible" }
];

const AI_CATEGORY_LABELS: Record<string, string> = {
  auth: "Kredensial ditolak",
  model: "Model tidak tersedia",
  network: "Jaringan bermasalah",
  rate_limit: "Kuota dibatasi (rate limit)",
  app_error: "Kesalahan aplikasi"
};

interface AiTestDiagnostic {
  status: string;
  category?: string;
  latencyMs?: number;
  verified: boolean;
  message?: string;
}

function parseAiTestResult(raw: unknown): AiTestDiagnostic {
  const result = (raw ?? {}) as Record<string, unknown>;
  const latency = result.latency_ms ?? result.latencyMs;
  return {
    status: typeof result.status === "string" ? result.status : "",
    category: typeof result.category === "string" ? result.category : undefined,
    latencyMs: typeof latency === "number" ? latency : undefined,
    verified: result.verified === true || result.status === "connected",
    message: typeof result.message === "string" ? result.message : undefined
  };
}

const STEPS: ReadonlyArray<{ index: OnboardingStep; label: string }> = [
  { index: 0, label: "1. Akun" },
  { index: 1, label: "2. Rutinitas & Fokus" },
  { index: 2, label: "3. Asisten AI" },
  { index: 3, label: "4. HP & Selesai" }
];

// Step 3 inputs follow the ModelSelect/TimePicker focus pattern: strip
// `focus:border-primary` so the global `:focus-visible` outline is the only
// highlight (no double border/ring stack).
const STEP3_INPUT_CLASSES = INPUT_CLASSES.split(" ")
  .filter((cls) => cls !== "" && cls !== "focus:border-primary")
  .join(" ");

export function OnboardingWizard({
  account,
  accountExists,
  availability,
  progress,
  onProgressChange,
  onAvailabilitySaved,
  onCompleted,
  onRegistered,
  onLogout,
  logoutError,
  loggingOut,
  onRetryLogout,
  onDismissLogoutError
}: OnboardingWizardProps) {
  const [registeredAccount, setRegisteredAccount] = useState<Account | null>(null);
  const effectiveAccount = registeredAccount ?? account;
  const hasExistingAccount =
    registeredAccount !== null || (accountExists ?? effectiveAccount !== null);

  const [displayName, setDisplayName] = useState(account?.display_name ?? "");
  const [timezone, setTimezone] = useState(
    availability?.timezone ?? account?.timezone ?? detectLocalTimezone()
  );
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [registering, setRegistering] = useState(false);

  const [sleepStart, setSleepStart] = useState(
    availability?.sleep_start ?? DEFAULT_ROUTINE.sleep_start
  );
  const [sleepEnd, setSleepEnd] = useState(availability?.sleep_end ?? DEFAULT_ROUTINE.sleep_end);
  const [windows, setWindows] = useState<Array<{ day: number; start: string; end: string }>>(
    availability?.weekly_windows ?? DEFAULT_ROUTINE.weekly_windows
  );
  const [focusStart] = useState(availability?.focus_start ?? "");
  const [focusEnd] = useState(availability?.focus_end ?? "");
  const [preferredSessionMinutes, setPreferredSessionMinutes] = useState(
    availability?.preferred_session_minutes?.toString() ?? ""
  );
  const [preferredBreakMinutes, setPreferredBreakMinutes] = useState(
    availability?.preferred_break_minutes?.toString() ?? ""
  );
  const [savingRoutine, setSavingRoutine] = useState(false);

  const [aiProvider, setAiProvider] = useState("opencode-go");
  const [aiBaseUrl, setAiBaseUrl] = useState("");
  const [aiApiKey, setAiApiKey] = useState("");
  const [aiModels, setAiModels] = useState<string[]>([]);
  const [aiSelectedModel, setAiSelectedModel] = useState("");
  const [aiCustomModelId, setAiCustomModelId] = useState("");
  const [aiModelsLoading, setAiModelsLoading] = useState(false);
  const [aiModelsWarning, setAiModelsWarning] = useState<string | null>(null);
  const [savingAi, setSavingAi] = useState(false);
  const [aiCredentialSaved, setAiCredentialSaved] = useState(false);
  const [savingAiCredential, setSavingAiCredential] = useState(false);
  const [aiDiagnostic, setAiDiagnostic] = useState<AiTestDiagnostic | null>(null);
  const [aiSaved, setAiSaved] = useState(false);
  const aiModelsRequestIdRef = useRef(0);

  const [completing, setCompleting] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const setStep = (step: OnboardingStep) => {
    setError(null);
    setFeedback(null);
    if (!hasExistingAccount && step !== 0) return;
    onProgressChange({ ...progress, step });
  };

  const persistTimezoneIfNeeded = async () => {
    const currentTimezone = availability?.timezone ?? effectiveAccount?.timezone;
    if (!currentTimezone || timezone === currentTimezone) return;
    const saved = await api.saveAvailability(
      {
        timezone,
        sleep_start: availability?.sleep_start ?? sleepStart,
        sleep_end: availability?.sleep_end ?? sleepEnd,
        quiet_hours_start: availability?.quiet_hours_start ?? availability?.sleep_start ?? sleepStart,
        quiet_hours_end: availability?.quiet_hours_end ?? availability?.sleep_end ?? sleepEnd,
        weekly_windows: availability?.weekly_windows ?? windows
      },
      availability?.version
    );
    onAvailabilitySaved(saved);
  };

  const handleRegister = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setFeedback(null);

    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setError("Nama tampilan wajib diisi.");
      return;
    }
    if (trimmedName.length > 80) {
      setError("Nama tampilan maksimal 80 karakter.");
      return;
    }
    if (!isValidTimezone(timezone.trim())) {
      setError("Zona waktu IANA tidak valid. Contoh: Asia/Jakarta atau UTC.");
      return;
    }
    if (!/^\d{6,12}$/.test(pin)) {
      setError("PIN harus berupa 6 sampai 12 digit angka.");
      return;
    }
    if (pin !== confirmPin) {
      setError("Konfirmasi PIN tidak cocok. Periksa kembali PIN yang kamu masukkan.");
      return;
    }

    setRegistering(true);
    try {
      const session = await api.register({
        display_name: trimmedName,
        timezone: timezone.trim(),
        pin
      });
      setPin("");
      setConfirmPin("");
      setRegisteredAccount(session.account);
      onRegistered?.(session);
      onProgressChange({ ...progress, step: 1 });
    } catch (err) {
      setPin("");
      setConfirmPin("");
      setError(err instanceof ApiError ? err : "Gagal membuat akun lokal. Coba lagi.");
    } finally {
      setRegistering(false);
    }
  };

  const handleContinueExistingAccount = async () => {
    setError(null);
    setFeedback(null);
    setSavingRoutine(true);
    try {
      await persistTimezoneIfNeeded();
      onProgressChange({ ...progress, step: 1 });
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

    const routineIssuesNow = validateRoutineWeeklyWindows({
      sleepStart,
      sleepEnd,
      weeklyWindows: windows
    });
    if (routineIssuesNow.length > 0) {
      const firstIssue = routineIssuesNow[0];
      setError(firstIssue ? firstIssue.message : "Jendela mingguan tidak valid.");
      return;
    }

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
    const hasFocusValues =
      focusStart.trim() !== "" ||
      focusEnd.trim() !== "" ||
      sessionMinutes !== null ||
      breakMinutes !== null;

    setSavingRoutine(true);
    try {
      const saved = await api.saveAvailability(
        {
          timezone,
          sleep_start: sleepStart,
          sleep_end: sleepEnd,
          // Jam Tenang notifikasi mengikuti Jam Tidur di wizard; pisahkan di Pengaturan bila perlu.
          quiet_hours_start: sleepStart,
          quiet_hours_end: sleepEnd,
          weekly_windows: windows
        },
        availability?.version
      );
      onAvailabilitySaved(saved);

      if (hasFocusValues) {
        const withFocus = await api.updateAvailabilityProfile({
          focus_start: focusStart.trim() || null,
          focus_end: focusEnd.trim() || null,
          preferred_session_minutes: sessionMinutes,
          preferred_break_minutes: breakMinutes
        });
        onAvailabilitySaved(withFocus);
      }

      onProgressChange({ ...progress, routineSkipped: false, step: 2 });
      setFeedback("Rutinitas dan profil fokus tersimpan.");
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan rutinitas.");
    } finally {
      setSavingRoutine(false);
    }
  };

  const loadAiModels = async (provider: string, refresh = false) => {
    const requestId = ++aiModelsRequestIdRef.current;
    setAiModelsLoading(true);
    setAiModelsWarning(null);
    try {
      const listModels = api.listAiModels as unknown as (
        providerId: string,
        refreshFlag?: boolean
      ) => Promise<{ models?: Array<{ id: string } | string> }>;
      const res = await listModels(provider, refresh || undefined);
      if (requestId !== aiModelsRequestIdRef.current) return;
      const ids = (res.models ?? []).map((m) => (typeof m === "string" ? m : m.id));
      setAiModels(ids);
      setAiSelectedModel((prev) => (prev && ids.includes(prev) ? prev : ""));
      if (ids.length === 0) {
        setAiModelsWarning("Daftar model kosong dari live fetch; masukkan Custom Model ID.");
      }
    } catch {
      if (requestId !== aiModelsRequestIdRef.current) return;
      setAiModels([]);
      setAiModelsWarning(
        "Daftar model tidak tersedia saat ini; masukkan Custom Model ID atau coba lagi nanti."
      );
    } finally {
      if (requestId === aiModelsRequestIdRef.current) setAiModelsLoading(false);
    }
  };

  useEffect(() => {
    if (progress.step !== 2) return;
    void loadAiModels(aiProvider);
    // Provider changes reload the list; the step itself mounts this form once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progress.step, aiProvider]);

  const handleSaveAiKeyAndLoadModels = async () => {
    setError(null);
    setFeedback(null);
    setAiDiagnostic(null);

    const isCustom = aiProvider === "custom-openai";
    const trimmedBaseUrl = aiBaseUrl.trim();
    const trimmedKey = aiApiKey.trim();

    if (isCustom && !trimmedBaseUrl) {
      setError("Base URL wajib diisi untuk provider Custom OpenAI-compatible.");
      return;
    }

    const credentialPayload: { api_key?: string; base_url?: string } = {};
    if (trimmedKey) credentialPayload.api_key = trimmedKey;
    if (isCustom) credentialPayload.base_url = trimmedBaseUrl;
    if (Object.keys(credentialPayload).length === 0) {
      setError("Masukkan kunci API terlebih dahulu.");
      return;
    }

    setSavingAiCredential(true);
    try {
      const apiAny = api as unknown as Record<string, unknown>;
      const putCredential = (apiAny.putAiCredential ?? apiAny.saveAiCredential) as
        | ((providerId: string, payload: { api_key?: string; base_url?: string }) => Promise<unknown>)
        | undefined;
      if (!putCredential) throw new Error("Metode simpan kredensial AI tidak tersedia.");
      await putCredential(aiProvider, credentialPayload);
      setAiCredentialSaved(true);
      setAiApiKey("");
      await loadAiModels(aiProvider, true);
      setFeedback("Kunci API tersimpan. Pilih model, lalu Simpan & Uji Koneksi.");
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan kunci API.");
    } finally {
      setSavingAiCredential(false);
    }
  };

  const handleSaveAndTestAi = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setFeedback(null);
    setAiDiagnostic(null);

    const model = aiCustomModelId.trim() || aiSelectedModel;
    if (!aiCredentialSaved) {
      setError("Simpan kunci API terlebih dahulu dengan tombol Simpan Kunci & Muat Model.");
      return;
    }
    if (!model) {
      setError("Pilih model dari daftar atau isi Custom Model ID terlebih dahulu.");
      return;
    }

    setSavingAi(true);
    try {
      const apiAny = api as unknown as Record<string, unknown>;
      const putSelection = (apiAny.putAiSelection ?? apiAny.saveAiSelection) as
        | ((payload: { provider: string; model: string }) => Promise<unknown>)
        | undefined;
      if (!putSelection) throw new Error("Metode simpan pilihan model AI tidak tersedia.");
      await putSelection({ provider: aiProvider, model });

      const testConnection = (apiAny.testAiConnection ?? apiAny.testConnection) as
        | ((payload: { provider: string; model: string }) => Promise<unknown>)
        | undefined;
      if (testConnection) {
        const raw = await testConnection({ provider: aiProvider, model });
        setAiDiagnostic(parseAiTestResult(raw));
      }
      setAiSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menyimpan atau menguji koneksi AI.");
    } finally {
      setSavingAi(false);
    }
  };

  const finishOnboarding = async (patch: Partial<OnboardingProgressState> = {}) => {
    if (!effectiveAccount) {
      setError("Akun belum tersedia. Selesaikan Langkah 1 terlebih dahulu.");
      return;
    }
    setError(null);
    setCompleting(true);
    try {
      await persistTimezoneIfNeeded();
      const updated = await api.completeOnboarding(effectiveAccount.version);
      if (Object.keys(patch).length > 0) onProgressChange({ ...progress, ...patch });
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

  const aiProviderLabel = AI_PROVIDERS.find((p) => p.id === aiProvider)?.label ?? aiProvider;
  const effectiveModel = aiCustomModelId.trim() || aiSelectedModel;
  const routineIssues = validateRoutineWeeklyWindows({
    sleepStart,
    sleepEnd,
    weeklyWindows: windows
  });
  const firstRoutineIssue = routineIssues[0];
  const aiBusy = savingAi || savingAiCredential;
  const canTestAi = aiCredentialSaved && effectiveModel !== "";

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
                Empat langkah singkat. Semua hasil dapat diubah nanti di Pengaturan.
              </p>
            </div>
          </div>
          {hasExistingAccount && (
            <Button variant="ghost" size="sm" onClick={onLogout} loading={loggingOut}>
              Keluar
            </Button>
          )}
        </header>

        {/* Stepper */}
        <nav
          aria-label="Langkah pengaturan awal"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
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

        {/* Step 1: Akun */}
        {progress.step === 0 && !hasExistingAccount && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Buat Akun Lokal</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                Langkah pertama di server perangkat ini. Data tetap lokal dan tidak memerlukan
                akun cloud.
              </p>
            </div>

            <form onSubmit={handleRegister} className="space-y-4" noValidate>
              <div>
                <label htmlFor="onb-display-name" className={LABEL_CLASSES}>
                  Nama tampilan
                </label>
                <input
                  id="onb-display-name"
                  type="text"
                  autoComplete="username"
                  maxLength={80}
                  required
                  disabled={registering}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Contoh: Nadia Pratama"
                  className={INPUT_CLASSES}
                />
              </div>

              <div>
                <label htmlFor="onb-register-tz" className={LABEL_CLASSES}>
                  Zona Waktu (IANA)
                </label>
                <select
                  id="onb-register-tz"
                  disabled={registering}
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
                <p className="mt-1 text-xs text-muted">
                  Terdeteksi otomatis dari browser dan hanya diatur di sini. Dipakai sebagai acuan
                  waktu lokal yang eksplisit.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="onb-pin" className={LABEL_CLASSES}>
                    PIN lokal (6–12 digit)
                  </label>
                  <input
                    id="onb-pin"
                    type="password"
                    inputMode="numeric"
                    minLength={6}
                    maxLength={12}
                    autoComplete="new-password"
                    required
                    disabled={registering}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
                    placeholder="Masukkan 6–12 angka"
                    className={`${INPUT_CLASSES} tabular-time`}
                  />
                </div>
                <div>
                  <label htmlFor="onb-confirm-pin" className={LABEL_CLASSES}>
                    Konfirmasi PIN lokal
                  </label>
                  <input
                    id="onb-confirm-pin"
                    type="password"
                    inputMode="numeric"
                    minLength={6}
                    maxLength={12}
                    autoComplete="new-password"
                    required
                    disabled={registering}
                    value={confirmPin}
                    onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
                    placeholder="Ulangi PIN lokal"
                    className={`${INPUT_CLASSES} tabular-time`}
                  />
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl bg-sand p-3.5 text-xs leading-5 text-muted">
                <ShieldIcon size={16} className="mt-0.5 shrink-0 text-primary" />
                <p>PIN menjaga sesi lokal di server perangkat ini dan tidak dikirim ke cloud.</p>
              </div>

              <div className="flex justify-end pt-2">
                <Button type="submit" variant="primary" loading={registering}>
                  Buat Akun & Lanjut
                </Button>
              </div>
            </form>
          </section>
        )}

        {progress.step === 0 && hasExistingAccount && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Akun Lokal Kamu</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                Akun ini sudah ada di server lokal. Periksa nama dan zona waktu yang berlaku
                sekarang, lalu lanjutkan.
              </p>
            </div>

            <div className="rounded-xl bg-sand p-4 space-y-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted">Nama tampilan</span>
                <span className="font-semibold text-ink">
                  {effectiveAccount?.display_name ?? displayName}
                </span>
              </div>
              <div className="border-t border-border pt-3">
                <label htmlFor="onb-existing-tz" className={LABEL_CLASSES}>
                  Zona Waktu (IANA)
                </label>
                <select
                  id="onb-existing-tz"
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
                <p className="mt-1 text-xs text-muted">
                  Zona waktu yang diubah di sini tersimpan sebagai acuan jadwal. Nama tampilan
                  tetap seperti akun saat ini.
                </p>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <Button
                variant="primary"
                onClick={() => void handleContinueExistingAccount()}
                loading={savingRoutine}
              >
                Lanjut
              </Button>
            </div>
          </section>
        )}

        {/* Step 2: Rutinitas & Fokus */}
        {progress.step === 1 && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Rutinitas & Fokus</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                Jam Tenang notifikasi mengikuti Jam Tidur dan dapat dipisahkan nanti di
                Pengaturan.
              </p>
            </div>

            <form onSubmit={handleSaveRoutineAndContinue} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="onb-sleep-start" className={LABEL_CLASSES}>
                    Mulai tidur
                  </label>
                  <TimePicker
                    id="onb-sleep-start"
                    value={sleepStart}
                    onChange={(v) => setSleepStart(v)}
                    disabled={savingRoutine || completing}
                    className="w-full min-w-0"
                  />
                </div>
                <div>
                  <label htmlFor="onb-sleep-end" className={LABEL_CLASSES}>
                    Bangun
                  </label>
                  <TimePicker
                    id="onb-sleep-end"
                    value={sleepEnd}
                    onChange={(v) => setSleepEnd(v)}
                    disabled={savingRoutine || completing}
                    className="w-full min-w-0"
                  />
                </div>
              </div>

              <div className="rounded-xl bg-sand p-4 space-y-3">
                <WeeklyScheduleEditor
                  value={windows}
                  onChange={setWindows}
                  disabled={savingRoutine || completing}
                  sleepStart={sleepStart}
                  sleepEnd={sleepEnd}
                />
              </div>

              <div className="space-y-3">
                <p className="text-xs font-semibold text-ink">Profil Fokus (Opsional)</p>
                <p className="text-xs leading-5 text-muted">
                  Ritme kerja &amp; jeda agar AI memecah tugas panjang menjadi blok yang nyaman.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="onb-focus-session" className={LABEL_CLASSES}>
                      Durasi sesi fokus (menit)
                    </label>
                    <input
                      id="onb-focus-session"
                      type="number"
                      min={5}
                      max={240}
                      value={preferredSessionMinutes}
                      onChange={(e) => setPreferredSessionMinutes(e.target.value)}
                      disabled={savingRoutine || completing}
                      placeholder="Contoh: 45"
                      className={INPUT_CLASSES}
                    />
                  </div>
                  <div>
                    <label htmlFor="onb-focus-break" className={LABEL_CLASSES}>
                      Durasi istirahat (menit)
                    </label>
                    <input
                      id="onb-focus-break"
                      type="number"
                      min={1}
                      max={120}
                      value={preferredBreakMinutes}
                      onChange={(e) => setPreferredBreakMinutes(e.target.value)}
                      disabled={savingRoutine || completing}
                      placeholder="Contoh: 10"
                      className={INPUT_CLASSES}
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <Button
                  variant="secondary"
                  onClick={() => setStep(0)}
                  disabled={savingRoutine || completing}
                >
                  Kembali
                </Button>
                <div className="flex flex-col items-end gap-2">
                  {firstRoutineIssue && (
                    <p role="alert" className="max-w-sm text-right text-xs leading-5 text-danger">
                      {firstRoutineIssue.message}
                      {routineIssues.length > 1
                        ? ` (+${routineIssues.length - 1} masalah lain)`
                        : ""}
                    </p>
                  )}
                  <Button
                    type="submit"
                    variant="primary"
                    loading={savingRoutine}
                    disabled={routineIssues.length > 0}
                  >
                    Simpan Rutinitas & Lanjut
                  </Button>
                </div>
              </div>
            </form>
          </section>
        )}

        {/* Step 3: Asisten AI / BYOK (opsional) */}
        {progress.step === 2 && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Asisten AI / BYOK (Opsional)</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                Bawa kunci API provider pilihanmu sendiri. Kunci disimpan di server lokal dan
                tidak pernah dikirim ulang ke browser. Kamu bisa mengatur ini nanti di
                Pengaturan.
              </p>
            </div>

            <form onSubmit={handleSaveAndTestAi} className="space-y-4" noValidate>
              <div>
                <label htmlFor="onb-ai-provider" className={LABEL_CLASSES}>
                  Provider
                </label>
                <select
                  id="onb-ai-provider"
                  value={aiProvider}
                  disabled={aiBusy}
                  onChange={(e) => {
                    setAiProvider(e.target.value);
                    setAiSelectedModel("");
                    setAiCustomModelId("");
                    setAiCredentialSaved(false);
                    setAiDiagnostic(null);
                    setAiSaved(false);
                  }}
                  className={STEP3_INPUT_CLASSES}
                >
                  {AI_PROVIDERS.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.label}
                    </option>
                  ))}
                </select>
              </div>

              {aiProvider === "custom-openai" && (
                <div>
                  <label htmlFor="onb-ai-base-url" className={LABEL_CLASSES}>
                    Base URL
                  </label>
                  <input
                    id="onb-ai-base-url"
                    type="url"
                    value={aiBaseUrl}
                    disabled={aiBusy}
                    onChange={(e) => {
                      setAiBaseUrl(e.target.value);
                      setAiCredentialSaved(false);
                    }}
                    placeholder="Contoh: https://api.example.com/v1"
                    className={STEP3_INPUT_CLASSES}
                  />
                  <p className="mt-1 text-xs text-muted">
                    Wajib untuk Custom OpenAI-compatible; kunci API boleh kosong bila servermu
                    tidak memerlukannya.
                  </p>
                </div>
              )}

              <div>
                <label htmlFor="onb-ai-key" className={LABEL_CLASSES}>
                  {aiProvider === "custom-openai" ? "Kunci API (opsional)" : "Kunci API"}
                </label>
                <input
                  id="onb-ai-key"
                  type="password"
                  autoComplete="off"
                  value={aiApiKey}
                  disabled={aiBusy}
                  onChange={(e) => {
                    setAiApiKey(e.target.value);
                    setAiCredentialSaved(false);
                  }}
                  placeholder={
                    aiProvider === "custom-openai"
                      ? "Kosongkan bila tidak diperlukan"
                      : "Tempel kunci API provider"
                  }
                  className={STEP3_INPUT_CLASSES}
                />
              </div>

              <div>
                <Button
                  variant="secondary"
                  onClick={() => void handleSaveAiKeyAndLoadModels()}
                  loading={savingAiCredential}
                  disabled={aiBusy}
                >
                  Simpan Kunci & Muat Model
                </Button>
                {aiCredentialSaved && (
                  <p className="mt-1.5 text-xs leading-5 text-muted">
                    Kunci tersimpan untuk {aiProviderLabel}.
                  </p>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] items-end">
                <div>
                  <label htmlFor="onb-ai-model" className={LABEL_CLASSES}>
                    Model
                  </label>
                  <ModelSelect
                    id="onb-ai-model"
                    ariaLabel="Model"
                    value={aiSelectedModel}
                    options={aiModels.map((modelId) => ({ id: modelId }))}
                    onChange={(modelId) => {
                      setAiSelectedModel(modelId);
                      setAiCustomModelId("");
                    }}
                    disabled={aiBusy}
                    loading={aiModelsLoading}
                    emptyMessage="Belum ada model terambil"
                  />
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={aiBusy}
                  loading={aiModelsLoading}
                  onClick={() => void loadAiModels(aiProvider, true)}
                >
                  Muat ulang model
                </Button>
              </div>
              {aiModelsWarning && (
                <p className="text-xs leading-5 text-muted" role="status">
                  {aiModelsWarning}
                </p>
              )}

              <div>
                <label htmlFor="onb-ai-custom-model" className={LABEL_CLASSES}>
                  Custom Model ID
                </label>
                <input
                  id="onb-ai-custom-model"
                  type="text"
                  value={aiCustomModelId}
                  disabled={aiBusy}
                  onChange={(e) => setAiCustomModelId(e.target.value)}
                  placeholder="Atau ketik ID model sendiri (mis. gpt-4o-mini)"
                  className={STEP3_INPUT_CLASSES}
                />
                <p className="mt-1 text-xs text-muted">
                  Bila diisi, Custom Model ID dipakai sebagai model aktif ({aiProviderLabel}
                  {effectiveModel ? ` / ${effectiveModel}` : ""}).
                </p>
              </div>

              {aiDiagnostic && (
                <div
                  role="status"
                  aria-live="polite"
                  className={`rounded-xl p-4 text-xs leading-5 ${
                    aiDiagnostic.verified
                      ? "bg-sage-soft text-ink-sage"
                      : "bg-warning-soft text-ink-amber"
                  }`}
                >
                  <p className="font-semibold">
                    {aiDiagnostic.verified
                      ? "Koneksi terverifikasi"
                      : aiDiagnostic.category
                        ? (AI_CATEGORY_LABELS[aiDiagnostic.category] ??
                          `Diagnostik: ${aiDiagnostic.category}`)
                        : `Hasil uji: ${aiDiagnostic.status || "tidak terverifikasi"}`}
                    {aiDiagnostic.latencyMs !== undefined &&
                      ` · latensi ${aiDiagnostic.latencyMs} ms`}
                  </p>
                  {aiDiagnostic.message && <p className="mt-1">{aiDiagnostic.message}</p>}
                  {!aiDiagnostic.verified && (
                    <p className="mt-1">
                      Provider dan model tetap tersimpan; perbaiki kunci/model lalu uji lagi,
                      atau lanjutkan dan atur nanti di Pengaturan.
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <Button
                  variant="secondary"
                  onClick={() => setStep(1)}
                  disabled={aiBusy || completing}
                >
                  Kembali
                </Button>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="ghost"
                    disabled={aiBusy || completing}
                    onClick={() =>
                      onProgressChange({ ...progress, aiSkipped: true, step: 3 })
                    }
                  >
                    Atur Nanti
                  </Button>
                  {aiSaved && (
                    <Button
                      variant="secondary"
                      disabled={aiBusy || completing}
                      onClick={() =>
                        onProgressChange({ ...progress, aiSkipped: false, step: 3 })
                      }
                    >
                      Lanjut
                    </Button>
                  )}
                  <Button
                    type="submit"
                    variant="primary"
                    loading={savingAi}
                    disabled={!canTestAi || savingAiCredential}
                  >
                    Simpan & Uji Koneksi
                  </Button>
                </div>
              </div>
            </form>
          </section>
        )}

        {/* Step 4: Sambungkan HP & Selesai (opsional) */}
        {progress.step === 3 && (
          <section className="rounded-2xl border border-border bg-surface p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Sambungkan HP & Selesai</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                Aplikasi pendamping mobile terhubung memakai URL server lokal dan kode QR sekali
                pakai. Boleh dilewati dan diatur kapan saja di Pengaturan.
              </p>
            </div>

            <MobilePairingSection />

            <ul className="rounded-xl bg-sand p-4 space-y-2 text-xs text-ink">
              <li>
                <span className="font-semibold">Akun lokal:</span>{" "}
                {effectiveAccount?.display_name ?? "—"} siap digunakan di perangkat ini.
              </li>
              <li>
                <span className="font-semibold">Zona waktu:</span>{" "}
                <span className="font-mono">{availability?.timezone ?? timezone}</span> aktif
                sebagai acuan jadwal.
              </li>
              <li>
                <span className="font-semibold">Rutinitas:</span>{" "}
                {availability && !progress.routineSkipped
                  ? "Jam tidur, jam tenang mengikuti jam tidur, dan jendela mingguan tersimpan."
                  : "Dilewati — MalamIn akan menanyakan jendela waktu saat merencanakan."}
              </li>
              <li>
                <span className="font-semibold">Asisten AI:</span>{" "}
                {progress.aiSkipped
                  ? "Diatur nanti melalui Pengaturan."
                  : aiSaved
                    ? "Provider dan model tersimpan."
                    : "Siap diatur nanti melalui Pengaturan."}
              </li>
            </ul>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Button variant="secondary" onClick={() => setStep(2)} disabled={completing}>
                Kembali
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="ghost"
                  onClick={() => void finishOnboarding({ mobileSkipped: true })}
                  loading={completing}
                >
                  Lewati
                </Button>
                <Button
                  variant="primary"
                  onClick={() => void finishOnboarding({ mobileSkipped: false })}
                  loading={completing}
                >
                  <CheckCircleIcon size={15} />
                  <span>Mulai Gunakan MalamIn</span>
                </Button>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
