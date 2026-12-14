import { useEffect, useState, type FormEvent } from "react";
import type { SessionResponse } from "@malamin/core";
import { api, ApiError } from "../api/client";
import { AlertIcon, BrandMarkIcon } from "../components/Icons";
import { Button, ErrorBanner, INPUT_CLASSES, LABEL_CLASSES } from "../components/ui";

export interface AuthScreenProps {
  sessionExpiredNotice: ApiError | null;
  onAuthenticated: (session: SessionResponse) => void;
  /**
   * Called when the server reports no account yet (!account_exists).
   * The coordinator wires this to mount the onboarding wizard's register
   * step; AuthScreen itself never registers an account.
   */
  onFirstRun?: () => void;
}

export function AuthScreen({ sessionExpiredNotice, onAuthenticated, onFirstRun }: AuthScreenProps) {
  const [checking, setChecking] = useState(true);
  const [needsFirstRun, setNeedsFirstRun] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [pin, setPin] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const status = await api.getAuthStatus(controller.signal);
        if (controller.signal.aborted) return;
        setNeedsFirstRun(!status.account_exists);
      } catch {
        if (controller.signal.aborted) return;
        setError("Gagal memeriksa akun lokal. Pastikan server aktif lalu muat ulang halaman.");
      } finally {
        if (!controller.signal.aborted) setChecking(false);
      }
    })();
    return () => controller.abort();
  }, []);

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

    setSubmitting(true);
    try {
      const session = await api.login({
        display_name: trimmedName,
        pin
      });
      // Clear secret fields immediately after submission.
      setPin("");
      onAuthenticated(session);
    } catch (err) {
      setPin("");
      setError(
        err instanceof ApiError
          ? err
          : "Gagal memproses autentikasi. Pastikan server lokal aktif lalu coba lagi."
      );
    } finally {
      setSubmitting(false);
    }
  };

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

        {!needsFirstRun && sessionExpiredNotice && (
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
              </div>
            </div>
          </div>
        )}

        <section
          aria-label="Autentikasi akun lokal"
          className="rounded-2xl border border-border bg-surface p-6"
        >
          {checking ? (
            <div role="status" aria-live="polite" className="space-y-1">
              <h2 className="text-lg font-semibold text-ink">Memeriksa akun lokal</h2>
              <p className="text-sm leading-5 text-muted">
                Menentukan langkah pertama di server perangkat ini.
              </p>
            </div>
          ) : needsFirstRun ? (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-ink">Belum Ada Akun Lokal</h2>
                <p className="mt-1 text-sm leading-5 text-muted">
                  Akun pertama di server ini dibuat lewat Pengaturan Awal: nama tampilan, zona
                  waktu, dan PIN. Data tetap lokal dan tidak memerlukan akun cloud.
                </p>
              </div>
              <ErrorBanner error={error} onDismiss={() => setError(null)} />
              {onFirstRun && (
                <Button variant="primary" className="w-full" onClick={onFirstRun}>
                  Mulai Pengaturan Awal
                </Button>
              )}
            </div>
          ) : (
            <>
              <h2 className="text-lg font-semibold text-ink">Masuk ke Akun Lokal</h2>
              <p className="mt-1 text-sm leading-5 text-muted">
                Gunakan nama tampilan dan PIN lokal yang tersimpan di server perangkat ini.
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
                    autoComplete="current-password"
                    required
                    disabled={submitting}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
                    placeholder="Masukkan 6–12 angka"
                    className={`${INPUT_CLASSES} tabular-time`}
                  />
                </div>

                <ErrorBanner error={error} onDismiss={() => setError(null)} />

                <Button
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  className="w-full"
                >
                  {submitting ? "Memeriksa sesi..." : "Masuk"}
                </Button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
