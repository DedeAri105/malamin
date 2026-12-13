import { useEffect, useState } from "react";
import { renderSVG } from "uqr";
import { ApiError, createPairingToken } from "../api/client";
import { Button, ErrorBanner, LABEL_CLASSES, StatusPill } from "./ui";

export interface PairingTokenView {
  token: string;
  expires_at: string;
  pairing_url_hint?: string;
}

/** The QR carries the server origin plus the one-time token, never a session token. */
export function buildPairingPayload(input: PairingTokenView): string {
  const origin = pairingServerOrigin(input.pairing_url_hint);
  if (!origin) return input.token;
  return `malamin://pair?v=1&base=${encodeURIComponent(origin)}&token=${encodeURIComponent(input.token)}`;
}

export function pairingServerOrigin(hint?: string): string | null {
  if (!hint) return null;
  try {
    return new URL(hint).origin;
  } catch {
    return null;
  }
}

export function renderPairingQrSvg(payload: string): string {
  return renderSVG(payload, { ecc: "M", border: 2 });
}

export function formatPairingCountdown(
  expiresAt: string | null | undefined,
  nowMs: number
): string {
  if (!expiresAt) return "";
  const expiresMs = Date.parse(expiresAt);
  if (Number.isNaN(expiresMs)) return "";
  const remainingMs = expiresMs - nowMs;
  if (remainingMs <= 0) return "Kedaluwarsa";
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function MobilePairingSection() {
  const [pairing, setPairing] = useState<PairingTokenView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pairing]);

  const handleGenerate = async () => {
    if (loading) return;
    setLoading(true);
    setError(null);
    setCopied(false);
    try {
      const created = await createPairingToken();
      setPairing(created);
      setNowMs(Date.now());
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal membuat kode QR pairing.");
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!pairing) return;
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard) {
        throw new Error("Clipboard API tidak tersedia.");
      }
      await navigator.clipboard.writeText(pairing.token);
      setCopied(true);
    } catch {
      setError("Browser tidak mengizinkan salin otomatis. Salin kode secara manual.");
    }
  };

  const countdown = pairing ? formatPairingCountdown(pairing.expires_at, nowMs) : "";
  const expired = countdown === "Kedaluwarsa";
  const qrSvg = pairing && !expired ? renderPairingQrSvg(buildPairingPayload(pairing)) : null;
  const serverOrigin = pairingServerOrigin(pairing?.pairing_url_hint);

  return (
    <section
      aria-label="Hubungkan Perangkat HP"
      className="rounded-xl border border-border bg-surface p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-ink">
            Hubungkan Perangkat HP (QR Pairing)
          </h2>
          <p className="mt-0.5 text-xs leading-5 text-muted">
            Pindai kode QR dari aplikasi MalamIn di HP untuk membuat sesi perangkat. Token sekali
            pakai dan berlaku 5 menit.
          </p>
        </div>
        {pairing && (
          <StatusPill tone={expired ? "warning" : "sage"}>
            {expired ? "Kedaluwarsa" : "Siap dipindai"}
          </StatusPill>
        )}
      </div>

      <ErrorBanner
        error={error}
        onRetry={() => handleGenerate()}
        onDismiss={() => setError(null)}
      />

      {!pairing ? (
        <Button
          variant="primary"
          onClick={() => handleGenerate()}
          loading={loading}
          disabled={loading}
        >
          Buat Kode QR Pairing
        </Button>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
          <div className="space-y-2">
            {qrSvg ? (
              <div
                role="img"
                aria-label="Kode QR pairing"
                className="w-fit rounded-xl bg-white p-3"
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
            ) : (
              <div className="rounded-xl bg-sand p-4 text-xs leading-5 text-muted">
                Kode QR sudah kedaluwarsa. Buat ulang agar bisa dipindai lagi.
              </div>
            )}
            <p className="text-center font-mono text-xs text-muted" aria-live="polite">
              {expired ? "Token kedaluwarsa" : `Berlaku ${countdown}`}
            </p>
          </div>

          <div className="min-w-0 space-y-3">
            <div>
              <p className={LABEL_CLASSES}>Kode teks (bisa disalin)</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 break-all rounded-lg bg-sand px-3 py-2 font-mono text-xs text-ink">
                  {pairing.token}
                </code>
                <Button variant="secondary" size="sm" onClick={() => handleCopy()}>
                  {copied ? "Tersalin" : "Salin"}
                </Button>
              </div>
            </div>

            {serverOrigin && (
              <p className="text-xs text-muted">
                Server pairing:{" "}
                <span className="font-mono break-all">{serverOrigin}</span>
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              {expired ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => handleGenerate()}
                  loading={loading}
                >
                  Buat Ulang Kode QR
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleGenerate()}
                  loading={loading}
                >
                  Buat Kode Baru
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
