import { useEffect, useMemo, useState } from "react";
import { renderSVG } from "uqr";
import { ApiError, createPairingToken } from "../api/client";
import { Button, ErrorBanner, LABEL_CLASSES, StatusPill } from "./ui";

export interface PairingTokenView {
  token: string;
  expires_at: string;
  pairing_url_hint?: string;
}

const PAIRING_QR_DIMENSION = 184;

function parseHttpOrigin(value?: string): URL | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed;
  } catch {
    return null;
  }
}

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "[::1]"
  );
}

/**
 * The browser origin is authoritative in production (including HTTPS behind a
 * reverse proxy); LAN hints stay useful when the web app runs on localhost.
 */
export function pairingServerOrigin(
  hint?: string,
  currentOrigin?: string
): string | null {
  const hinted = parseHttpOrigin(hint);
  const browserOrigin = parseHttpOrigin(
    currentOrigin ?? (typeof window !== "undefined" ? window.location.origin : undefined)
  );
  if (!browserOrigin) return hinted?.origin ?? null;
  if (!hinted) return browserOrigin.origin;
  if (browserOrigin.origin === hinted.origin) return browserOrigin.origin;
  if (browserOrigin.protocol === "https:" && hinted.protocol === "http:") {
    return browserOrigin.origin;
  }
  if (
    hinted.protocol === "https:" &&
    browserOrigin.protocol === "http:" &&
    !isLoopbackHost(browserOrigin.hostname)
  ) {
    return hinted.origin;
  }
  if (isLoopbackHost(browserOrigin.hostname) && !isLoopbackHost(hinted.hostname)) {
    return hinted.origin;
  }
  if (!isLoopbackHost(browserOrigin.hostname) && isLoopbackHost(hinted.hostname)) {
    return browserOrigin.origin;
  }
  return browserOrigin.origin;
}

/** The QR carries the server origin plus the one-time token, never a session token. */
export function buildPairingPayload(input: PairingTokenView, currentOrigin?: string): string {
  const serverUrl = pairingServerOrigin(input.pairing_url_hint, currentOrigin);
  if (!serverUrl) return input.token;
  return `malamin://pair?server=${encodeURIComponent(serverUrl)}&token=${encodeURIComponent(input.token)}`;
}

export function renderPairingQrSvg(payload: string): string {
  const svg = renderSVG(payload, { ecc: "M", border: 4, pixelSize: 5 });
  return svg.replace(
    "<svg ",
    `<svg width="${PAIRING_QR_DIMENSION}" height="${PAIRING_QR_DIMENSION}" role="img" aria-label="Kode QR pairing MalamIn" focusable="false" `
  );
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
  const serverOrigin = pairing ? pairingServerOrigin(pairing.pairing_url_hint) : null;
  const qrSvg = useMemo(
    () => (pairing && !expired ? renderPairingQrSvg(buildPairingPayload(pairing)) : null),
    [pairing, expired]
  );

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
                className="inline-flex h-52 w-52 items-center justify-center overflow-hidden rounded-xl border border-border bg-white p-3 [&>svg]:block [&>svg]:h-full [&>svg]:w-full"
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
