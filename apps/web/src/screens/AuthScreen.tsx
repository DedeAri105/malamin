import { useState, type FormEvent } from "react";
import type { SessionResponse } from "@malamin/core";
import { api, ApiError } from "../api/client";
import { AlertIcon, BrandMarkIcon, ShieldIcon } from "../components/Icons";
import { Button, ErrorBanner, INPUT_CLASSES, LABEL_CLASSES } from "../components/ui";
import { COMMON_TIMEZONES, detectLocalTimezone, isValidTimezone } from "../utils/time";

type AuthMode = "login" | "register";

export interface AuthScreenProps {
  sessionExpiredNotice: ApiError | null;
  onAuthenticated: (session: SessionResponse) => void;
}

export function AuthScreen({ sessionExpiredNotice, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>("login");
  const [displayName, setDisplayName] = useState("");
  const [timezone, setTimezone] = useState(() => detectLocalTimezone());
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setPin("");
    setConfirmPin("");
    setError(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setError("Nama tampilan wajib diisi.");
      return;
    }
    if (trimmedName.length > 80) {
      setError("Nama tampilan maksimal 80 karakter.");
      return;
    }
    if (!/^\d{6,12}$/.test(pin)) {
      setError("PIN harus berupa 6 sampai 12 digit angka.");
      return;
    }

    if (mode === "register") {
      if (!isValidTimezone(timezone.trim())) {
        setError("Zona waktu IANA tidak valid. Contoh: Asia/Jakarta atau UTC.");
        return;
      }
      if (pin !== confirmPin) {
        setError("Konfirmasi PIN tidak cocok. Periksa kembali PIN yang kamu masukkan.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const session =
        mode === "register"
          ? await api.register({
              display_name: trimmedName,
              timezone: timezone.trim(),
              pin
            })
          : await api.login({
              display_name: trimmedName,
              pin
            });
      // Clear secret fields immediately after submission.
      setPin("");
      setConfirmPin("");
      onAuthenticated(session);
    } catch (err) {
      setPin("");
      setConfirmPin("");
      if (err instanceof ApiError) {
        setError(err);
      } else {
        setError("Gagal memproses autentikasi. Pastikan server lokal aktif lalu coba lagi.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const timezoneOptions = COMMON_TIMEZONES.includes(
    timezone as (typeof COMMON_TIMEZONES)[number]
  )
    ? COMMON_TIMEZONES
    : ([timezone, ...COMMON_TIMEZONES] as const);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-surface">
            <BrandMarkIcon size={20} />
          </span>
          <div>
            <h1 className="text-2xl font-bold leading-8 text-ink">MalamIn</h1>
            <p className="text-sm text-muted">
              Perencana kegiatan adaptif, lokal, dan tenang.
            </p>
          </div>
        </div>

        {sessionExpiredNotice && (
          <div
            role="alert"
            className="rounded-xl border border-warning bg-warning-soft p-4 text-ink-amber"
          >
            <div className="flex items-start gap-2.5">
              <AlertIcon size={18} className="mt-0.5 shrink-0 text-warning" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-ink">Sesi kamu telah berakhir</p>
                <p className="text-xs leading-5 text-ink-amber">
                  {sessionExpiredNotice.message ||
                    "Masuk kembali dengan akun lokal dan PIN untuk melanjutkan."}
                </p>
                <p className="font-mono text-xs text-ink-amber">
                  {sessionExpiredNotice.code} · req: {sessionExpiredNotice.requestId}
                </p>
              </div>
            </div>
          </div>
        )}

        <section
          aria-label="Autentikasi akun lokal"
          className="rounded-2xl border border-border bg-surface p-6"
        >
          <div
            role="tablist"
            aria-label="Pilih mode autentikasi"
            className="mb-5 grid grid-cols-2 gap-1.5 rounded-lg bg-sand p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              onClick={() => switchMode("login")}
              className={`min-h-9 rounded-md px-3 py-1.5 text-sm font-semibold transition-colors cursor-pointer ${
                mode === "login"
                  ? "bg-surface text-primary border border-border"
                  : "text-muted hover:text-ink border border-transparent"
              }`}
            >
              Masuk
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              onClick={() => switchMode("register")}
              className={`min-h-9 rounded-md px-3 py-1.5 text-sm font-semibold transition-colors cursor-pointer ${
                mode === "register"
                  ? "bg-surface text-primary border border-border"
                  : "text-muted hover:text-ink border border-transparent"
              }`}
            >
              Buat Akun Lokal
            </button>
          </div>

          <h2 className="text-lg font-semibold text-ink">
            {mode === "login" ? "Masuk ke Akun Lokal" : "Buat Akun Lokal Baru"}
          </h2>
          <p className="mt-1 text-sm leading-5 text-muted">
            {mode === "login"
              ? "Gunakan nama tampilan dan PIN lokal yang tersimpan di server perangkat ini."
              : "Akun disimpan di server lokal tanpa login cloud. Token sesi hanya disimpan di memori."}
          </p>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
            <div>
              <label htmlFor="auth-display-name" className={LABEL_CLASSES}>
                Nama tampilan
              </label>
              <input
                id="auth-display-name"
                type="text"
                autoComplete="username"
                maxLength={80}
                required
                disabled={submitting}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Contoh: Nadia Pratama"
                className={INPUT_CLASSES}
              />
            </div>

            {mode === "register" && (
              <div>
                <label htmlFor="auth-timezone" className={LABEL_CLASSES}>
                  Zona waktu (IANA)
                </label>
                <select
                  id="auth-timezone"
                  disabled={submitting}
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
                  Terdeteksi otomatis dari browser. Dipakai sebagai acuan waktu lokal yang eksplisit.
                </p>
              </div>
            )}

            <div>
              <label htmlFor="auth-pin" className={LABEL_CLASSES}>
                PIN lokal (6–12 digit)
              </label>
              <input
                id="auth-pin"
                type="password"
                inputMode="numeric"
                pattern="\d{6,12}"
                minLength={6}
                maxLength={12}
                autoComplete={mode === "register" ? "new-password" : "current-password"}
                required
                disabled={submitting}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
                placeholder="Masukkan 6–12 angka"
                className={`${INPUT_CLASSES} tabular-time`}
              />
            </div>

            {mode === "register" && (
              <div>
                <label htmlFor="auth-confirm-pin" className={LABEL_CLASSES}>
                  Konfirmasi PIN lokal
                </label>
                <input
                  id="auth-confirm-pin"
                  type="password"
                  inputMode="numeric"
                  minLength={6}
                  maxLength={12}
                  autoComplete="new-password"
                  required
                  disabled={submitting}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
                  placeholder="Ulangi PIN lokal"
                  className={`${INPUT_CLASSES} tabular-time`}
                />
              </div>
            )}

            <ErrorBanner error={error} onDismiss={() => setError(null)} />

            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              className="w-full"
            >
              {submitting
                ? mode === "register"
                  ? "Membuat akun lokal..."
                  : "Memeriksa sesi..."
                : mode === "register"
                  ? "Buat Akun & Masuk"
                  : "Masuk"}
            </Button>
          </form>

          <div className="mt-5 flex items-start gap-2.5 rounded-xl bg-sand p-3.5 text-xs leading-5 text-muted">
            <ShieldIcon size={16} className="mt-0.5 shrink-0 text-primary" />
            <p>
              MalamIn berjalan local-first. PIN tidak pernah ditampilkan ulang. Sesi disimpan
              sebagai cookie HttpOnly milik server lokal ini, sehingga halaman boleh dimuat ulang
              tanpa memasukkan PIN lagi; token tidak pernah ditulis ke localStorage maupun
              sessionStorage.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
