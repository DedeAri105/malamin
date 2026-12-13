import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { Availability, Commitment, TimeResolution } from "@malamin/core";
import { api, ApiError } from "../api/client";
import { AlertIcon, CheckCircleIcon, ClockIcon } from "../components/Icons";
import {
  Button,
  EmptyState,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  StatusPill
} from "../components/ui";
import { SOURCE_WINDOW_LABELS } from "../utils/labels";
import {
  COMMON_TIMEZONES,
  formatDateInZone,
  formatTimeInZone,
  isValidTimezone,
  localDateTimeToUtcIso
} from "../utils/time";

type ResolutionMode = "expression" | "explicit";

const EXAMPLE_EXPRESSIONS = [
  "malam ini",
  "besok pagi",
  "besok sore",
  "sore ini"
] as const;

export interface TimeResolutionScreenProps {
  accountTimezone: string;
  availability: Availability | null;
  commitments: Commitment[];
}

export function TimeResolutionScreen({
  accountTimezone,
  availability,
  commitments
}: TimeResolutionScreenProps) {
  const [mode, setMode] = useState<ResolutionMode>("expression");

  const expressionTabRef = useRef<HTMLButtonElement | null>(null);
  const explicitTabRef = useRef<HTMLButtonElement | null>(null);

  const selectTab = (next: ResolutionMode) => {
    setMode(next);
    (next === "expression" ? expressionTabRef : explicitTabRef).current?.focus();
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      selectTab(mode === "expression" ? "explicit" : "expression");
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      selectTab("expression");
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      selectTab("explicit");
    }
  };
  const [expression, setExpression] = useState("malam ini");
  const [startLocal, setStartLocal] = useState("");
  const [endLocal, setEndLocal] = useState("");
  const [timezone, setTimezone] = useState(availability?.timezone ?? accountTimezone);

  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<TimeResolution | null>(null);
  const [error, setError] = useState<ApiError | string | null>(null);

  const timezoneOptions = COMMON_TIMEZONES.includes(
    timezone as (typeof COMMON_TIMEZONES)[number]
  )
    ? COMMON_TIMEZONES
    : ([timezone, ...COMMON_TIMEZONES] as const);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    if (!isValidTimezone(timezone)) {
      setError("Zona waktu IANA tidak valid.");
      return;
    }

    if (mode === "expression") {
      const trimmed = expression.trim();
      if (!trimmed) {
        setError("Masukkan frasa waktu yang ingin diselesaikan, misalnya 'malam ini'.");
        return;
      }

      setSubmitting(true);
      try {
        const resolved = await api.resolveTime({
          expression: trimmed,
          timezone,
          now: new Date().toISOString()
        });
        setResult(resolved);
      } catch (err) {
        setError(err instanceof ApiError ? err : "Gagal menyelesaikan frasa waktu.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Explicit start/end mode
    const startUtc = localDateTimeToUtcIso(startLocal, timezone);
    const endUtc = localDateTimeToUtcIso(endLocal, timezone);
    if (!startUtc || !endUtc) {
      setError("Isi waktu mulai dan selesai yang valid.");
      return;
    }
    if (new Date(endUtc).getTime() <= new Date(startUtc).getTime()) {
      setError("Waktu selesai harus setelah waktu mulai.");
      return;
    }

    setSubmitting(true);
    try {
      const resolved = await api.resolveTime({
        start_at: startUtc,
        end_at: endUtc,
        timezone,
        now: new Date().toISOString()
      });
      setResult(resolved);
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal memvalidasi jendela waktu eksplisit.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="grid gap-6 lg:grid-cols-[420px_1fr]">
        {/* Input Card */}
        <section className="rounded-xl border border-border bg-surface p-5 h-fit space-y-4">
          <div>
            <h2 className="text-base font-semibold text-ink">Uji Resolusi Waktu Deterministik</h2>
            <p className="mt-1 text-xs leading-5 text-muted">
              Perhitungan jendela waktu selalu dilakukan oleh server lokal. Client tidak mengarang
              jam atau menghitung jadwal otoritatif.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Mode input resolusi waktu"
            className="grid grid-cols-2 gap-1 rounded-lg bg-sand p-1"
          >
            <button
              ref={expressionTabRef}
              type="button"
              id="time-tab-expression"
              role="tab"
              aria-selected={mode === "expression"}
              aria-controls="time-tabpanel"
              tabIndex={mode === "expression" ? 0 : -1}
              onKeyDown={handleTabKeyDown}
              onClick={() => setMode("expression")}
              className={`min-h-9 rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                mode === "expression"
                  ? "bg-surface text-primary border border-border"
                  : "text-muted hover:text-ink border border-transparent"
              }`}
            >
              Frasa Waktu
            </button>
            <button
              ref={explicitTabRef}
              type="button"
              id="time-tab-explicit"
              role="tab"
              aria-selected={mode === "explicit"}
              aria-controls="time-tabpanel"
              tabIndex={mode === "explicit" ? 0 : -1}
              onKeyDown={handleTabKeyDown}
              onClick={() => setMode("explicit")}
              className={`min-h-9 rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                mode === "explicit"
                  ? "bg-surface text-primary border border-border"
                  : "text-muted hover:text-ink border border-transparent"
              }`}
            >
              Mulai & Selesai Eksplisit
            </button>
          </div>

          <div
            role="tabpanel"
            id="time-tabpanel"
            aria-labelledby={`time-tab-${mode}`}
          >
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {mode === "expression" ? (
              <div className="space-y-2.5">
                <div>
                  <label htmlFor="time-expression" className={LABEL_CLASSES}>
                    Frasa waktu
                  </label>
                  <input
                    id="time-expression"
                    type="text"
                    maxLength={160}
                    required
                    disabled={submitting}
                    value={expression}
                    onChange={(e) => setExpression(e.target.value)}
                    placeholder="Contoh: malam ini"
                    className={INPUT_CLASSES}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {EXAMPLE_EXPRESSIONS.map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => setExpression(example)}
                      className="rounded-full border border-border bg-sand px-2.5 py-1 text-xs font-semibold text-ink hover:border-primary hover:text-primary cursor-pointer"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label htmlFor="time-explicit-start" className={LABEL_CLASSES}>
                    Waktu mulai ({timezone})
                  </label>
                  <input
                    id="time-explicit-start"
                    type="datetime-local"
                    required
                    disabled={submitting}
                    value={startLocal}
                    onChange={(e) => setStartLocal(e.target.value)}
                    className={`${INPUT_CLASSES} tabular-time`}
                  />
                </div>
                <div>
                  <label htmlFor="time-explicit-end" className={LABEL_CLASSES}>
                    Waktu selesai ({timezone})
                  </label>
                  <input
                    id="time-explicit-end"
                    type="datetime-local"
                    required
                    disabled={submitting}
                    value={endLocal}
                    onChange={(e) => setEndLocal(e.target.value)}
                    className={`${INPUT_CLASSES} tabular-time`}
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="time-tz" className={LABEL_CLASSES}>
                Zona waktu acuan (IANA)
              </label>
              <select
                id="time-tz"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                disabled={submitting}
                className={INPUT_CLASSES}
              >
                {timezoneOptions.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-lg bg-sand p-3 text-xs leading-5 text-muted">
              Server memuat rutinitas ({availability ? "tersimpan" : "belum diisi"}) dan{" "}
              {commitments.filter((c) => c.status === "active").length} komitmen aktif secara
              otomatis sebagai konteks otoritatif. Client tidak mengirim data rutinitas atau komitmen
              pada permintaan ini.
            </div>

            <Button type="submit" variant="primary" loading={submitting} className="w-full">
              <ClockIcon size={16} />
              <span>{submitting ? "Menyelesaikan waktu..." : "Selesaikan Jendela Waktu"}</span>
            </Button>
            </form>
          </div>
        </section>

        {/* Result Card */}
        <section aria-live="polite" className="space-y-4">
          {!result ? (
            <EmptyState
              icon={<ClockIcon size={20} />}
              title="Belum ada hasil resolusi waktu"
              description="Masukkan frasa seperti 'malam ini' atau rentang eksplisit untuk melihat bagaimana server menyelesaikan tanggal, jam, zona waktu, dan asumsinya."
            />
          ) : (
            <article className="rounded-xl border border-border bg-surface p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-ink">Hasil Resolusi Waktu</h2>
                <StatusPill
                  tone={
                    result.status === "resolved"
                      ? "sage"
                      : result.status === "needs_clarification"
                        ? "warning"
                        : "danger"
                  }
                  icon={
                    result.status === "resolved" ? (
                      <CheckCircleIcon size={13} />
                    ) : (
                      <AlertIcon size={13} />
                    )
                  }
                >
                  {result.status === "resolved"
                    ? "Terselesaikan"
                    : result.status === "needs_clarification"
                      ? "Perlu Klarifikasi"
                      : "Tidak Valid"}
                </StatusPill>
              </div>

              {result.requires_confirmation && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-xl border border-warning bg-warning-soft p-3.5 text-xs leading-5 text-ink-amber"
                >
                  <AlertIcon size={16} className="mt-0.5 shrink-0 text-warning" />
                  <div>
                    <p className="font-semibold text-ink">Perlu konfirmasi pengguna</p>
                    <p>
                      Rentang waktu ini melewati tengah malam, berubah tanggal, atau memakai asumsi
                      yang perlu kamu pastikan sebelum dipakai untuk perencanaan.
                    </p>
                  </div>
                </div>
              )}

              {result.status === "needs_clarification" ? (
                <div className="rounded-xl bg-sand p-4 space-y-3">
                  <p className="text-sm font-semibold text-ink">
                    Aku belum tahu jam kosongmu. Mau mulai jam berapa sampai jam berapa?
                  </p>
                  <p className="text-xs leading-5 text-muted">
                    Server tidak mengarang jam kosong saat rutinitas belum lengkap atau frasa masih
                    ambigu. Gunakan mode Mulai & Selesai Eksplisit untuk mengisi jendela satu kali.
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setMode("explicit")}
                  >
                    Isi Jam Mulai & Selesai Sendiri
                  </Button>
                </div>
              ) : result.start_at && result.end_at ? (
                <dl className="grid gap-3 rounded-xl bg-sand p-4 sm:grid-cols-2 text-sm">
                  <div>
                    <dt className="text-xs font-semibold text-muted">Tanggal Lokal Mulai</dt>
                    <dd className="tabular-time mt-0.5 font-semibold text-ink">
                      {formatDateInZone(result.start_at, result.timezone)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-muted">Tanggal Lokal Selesai</dt>
                    <dd className="tabular-time mt-0.5 font-semibold text-ink">
                      {formatDateInZone(result.end_at, result.timezone)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-muted">Rentang Jam</dt>
                    <dd className="tabular-time mt-0.5 text-base font-bold text-primary">
                      {formatTimeInZone(result.start_at, result.timezone)} –{" "}
                      {formatTimeInZone(result.end_at, result.timezone)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-muted">Zona Waktu & Sumber</dt>
                    <dd className="mt-0.5 text-xs text-ink">
                      <span className="font-mono">{result.timezone}</span>
                      {result.source_window
                        ? ` · ${SOURCE_WINDOW_LABELS[result.source_window]}`
                        : ""}
                    </dd>
                  </div>
                </dl>
              ) : null}

              <div className="rounded-xl bg-sand p-4 space-y-2">
                <h3 className="text-xs font-semibold text-ink">Asumsi Server</h3>
                {result.assumptions.length === 0 ? (
                  <p className="text-xs text-muted">Tidak ada asumsi tambahan.</p>
                ) : (
                  <ul className="list-disc space-y-1 pl-4 text-xs leading-5 text-ink">
                    {result.assumptions.map((assumption, idx) => (
                      <li key={idx} className="break-words">
                        {assumption}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="border-t border-border pt-3 font-mono text-[11px] text-muted space-y-1 break-all">
                <p>resolution_id: {result.resolution_id}</p>
                {result.start_at && result.end_at && (
                  <p>
                    utc: {result.start_at} → {result.end_at}
                  </p>
                )}
              </div>
            </article>
          )}
        </section>
      </div>
    </div>
  );
}
