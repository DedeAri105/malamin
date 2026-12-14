import { useState, type FormEvent } from "react";
import type { Account, Availability } from "@malamin/core";
import { api, ApiError } from "../api/client";
import { AiSettingsSection } from "../components/AiSettingsSection";
import { MobilePairingSection } from "../components/MobilePairingSection";
import { CheckCircleIcon, LogOutIcon, SlidersIcon } from "../components/Icons";
import {
  Button,
  ErrorBanner,
  INPUT_CLASSES,
  LABEL_CLASSES,
  StatusPill,
  SuccessBanner
} from "../components/ui";
import { RoutineCommitmentsScreen } from "./RoutineCommitmentsScreen";

export type SettingsTab = "routine" | "ai" | "account";

export interface SettingsScreenProps {
  account: Account;
  availability: Availability | null;
  activeTab?: SettingsTab;
  onTabChange?: (tab: SettingsTab) => void;
  onAvailabilitySaved: (availability: Availability) => void;
  onCommitmentsChanged: () => Promise<void>;
  onRestartOnboarding: () => void;
  restartingOnboarding: boolean;
  onLogout: () => void;
  loggingOut: boolean;
  onAccountReset?: () => void;
}

const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTab; label: string }> = [
  { id: "routine", label: "Rutinitas & Jam Sibuk" },
  { id: "ai", label: "AI" },
  { id: "account", label: "Akun & Data" }
];

const RESET_CONFIRMATION_TEXT = "HAPUS SEMUA DATA";

export function SettingsScreen({
  account,
  availability,
  activeTab: controlledTab,
  onTabChange,
  onAvailabilitySaved,
  onCommitmentsChanged,
  onRestartOnboarding,
  restartingOnboarding,
  onLogout,
  loggingOut,
  onAccountReset
}: SettingsScreenProps) {
  const [internalTab, setInternalTab] = useState<SettingsTab>("routine");
  const currentTab = controlledTab ?? internalTab;
  const selectTab = (tab: SettingsTab) => {
    setInternalTab(tab);
    onTabChange?.(tab);
  };

  const activeTimezone = availability?.timezone ?? account.timezone;

  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [pinSubmitting, setPinSubmitting] = useState(false);
  const [pinError, setPinError] = useState<ApiError | string | null>(null);
  const [pinSuccess, setPinSuccess] = useState<string | null>(null);

  const [resetPin, setResetPin] = useState("");
  const [resetConfirmation, setResetConfirmation] = useState("");
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<ApiError | string | null>(null);

  const canReset =
    resetPin.length > 0 && resetConfirmation === RESET_CONFIRMATION_TEXT && !resetting;

  const handleChangePin = async (event: FormEvent) => {
    event.preventDefault();
    setPinError(null);
    setPinSuccess(null);

    if (!currentPin || !newPin || !confirmPin) {
      setPinError("Isi PIN lama, PIN baru, dan konfirmasi PIN baru.");
      return;
    }
    if (newPin !== confirmPin) {
      setPinError("Konfirmasi PIN baru tidak sama dengan PIN baru.");
      return;
    }

    setPinSubmitting(true);
    try {
      await api.changePin(currentPin, newPin);
      setPinSuccess("PIN berhasil diubah. Gunakan PIN baru saat masuk sesi berikutnya.");
      setCurrentPin("");
      setNewPin("");
      setConfirmPin("");
    } catch (err) {
      setPinError(err instanceof ApiError ? err : "Gagal mengubah PIN.");
    } finally {
      setPinSubmitting(false);
    }
  };

  const handleResetAccount = async (event: FormEvent) => {
    event.preventDefault();
    if (!canReset) {
      return;
    }
    setResetError(null);
    setResetting(true);
    try {
      await api.resetAccount(resetPin, RESET_CONFIRMATION_TEXT);
      onAccountReset?.();
    } catch (err) {
      setResetError(err instanceof ApiError ? err : "Gagal mereset akun.");
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* In-Page Settings Tabs */}
      <div
        role="tablist"
        aria-label="Bagian Pengaturan"
        className="flex flex-wrap gap-1.5 rounded-xl border border-border bg-sand p-1.5"
      >
        {SETTINGS_TABS.map((tab) => {
          const isSelected = currentTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`settings-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`settings-panel-${tab.id}`}
              onClick={() => selectTab(tab.id)}
              className={`min-h-10 rounded-lg px-4 py-2 text-sm font-semibold transition-colors cursor-pointer ${
                isSelected
                  ? "border border-border bg-surface text-primary"
                  : "border border-transparent text-muted hover:text-ink"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab Panel 1: Rutinitas & Komitmen */}
      {currentTab === "routine" && (
        <div
          id="settings-panel-routine"
          role="tabpanel"
          aria-labelledby="settings-tab-routine"
        >
          <RoutineCommitmentsScreen
            accountTimezone={account.timezone}
            availability={availability}
            onAvailabilitySaved={onAvailabilitySaved}
            onCommitmentsChanged={onCommitmentsChanged}
          />
        </div>
      )}

      {/* Tab Panel 2: AI & BYOK */}
      {currentTab === "ai" && (
        <div id="settings-panel-ai" role="tabpanel" aria-labelledby="settings-tab-ai">
          <AiSettingsSection />
        </div>
      )}

      {/* Tab Panel 3: Akun & Data */}
      {currentTab === "account" && (
        <div
          id="settings-panel-account"
          role="tabpanel"
          aria-labelledby="settings-tab-account"
          className="space-y-6"
        >
          <section className="rounded-xl border border-border bg-surface p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Akun Lokal & Pengaturan Awal</h2>
              <StatusPill tone="sage" icon={<CheckCircleIcon size={12} />}>
                Tersambung
              </StatusPill>
            </div>
            <div className="rounded-xl bg-sand p-3.5 space-y-1.5 text-xs">
              <p className="text-sm font-semibold text-ink">{account.display_name}</p>
              <p className="font-mono text-muted">Timezone aktif: {activeTimezone}</p>
              <details className="pt-1 text-xs text-muted">
                <summary className="cursor-pointer select-none font-semibold hover:text-ink">
                  Detail teknis
                </summary>
                <p className="mt-1 font-mono text-[11px] break-all">
                  Account ID: {account.id}
                </p>
              </details>
            </div>
            <p className="text-xs leading-5 text-muted">
              Mengulangi Pengaturan Awal hanya membuka kembali panduan pengaturan awal — data
              tidak dihapus. Tugas, jadwal, dan pengaturanmu tetap seperti sekarang.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={onRestartOnboarding}
                loading={restartingOnboarding}
              >
                <SlidersIcon size={14} />
                <span>Ulangi Pengaturan Awal</span>
              </Button>
              <Button
                variant="danger-outline"
                size="sm"
                onClick={onLogout}
                loading={loggingOut}
              >
                <LogOutIcon size={14} />
                <span>Keluar Sesi</span>
              </Button>
            </div>
          </section>

          <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
            <h2 className="text-base font-semibold text-ink">Keamanan & Ubah PIN</h2>
            <ErrorBanner error={pinError} onDismiss={() => setPinError(null)} />
            <SuccessBanner message={pinSuccess} onDismiss={() => setPinSuccess(null)} />
            <form onSubmit={handleChangePin} className="space-y-4" noValidate>
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="settings-current-pin" className={LABEL_CLASSES}>
                    PIN Lama
                  </label>
                  <input
                    id="settings-current-pin"
                    type="password"
                    autoComplete="current-password"
                    required
                    disabled={pinSubmitting}
                    value={currentPin}
                    onChange={(e) => setCurrentPin(e.target.value)}
                    className={INPUT_CLASSES}
                  />
                </div>
                <div>
                  <label htmlFor="settings-new-pin" className={LABEL_CLASSES}>
                    PIN Baru
                  </label>
                  <input
                    id="settings-new-pin"
                    type="password"
                    autoComplete="new-password"
                    required
                    disabled={pinSubmitting}
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value)}
                    className={INPUT_CLASSES}
                  />
                </div>
                <div>
                  <label htmlFor="settings-confirm-pin" className={LABEL_CLASSES}>
                    Konfirmasi PIN Baru
                  </label>
                  <input
                    id="settings-confirm-pin"
                    type="password"
                    autoComplete="new-password"
                    required
                    disabled={pinSubmitting}
                    value={confirmPin}
                    onChange={(e) => setConfirmPin(e.target.value)}
                    className={INPUT_CLASSES}
                  />
                </div>
              </div>
              <Button type="submit" variant="primary" loading={pinSubmitting}>
                <span>Ubah PIN</span>
              </Button>
            </form>
            <p className="text-xs leading-5 text-muted">
              Catatan pemulihan darurat: jika kamu lupa PIN, jalankan{" "}
              <code className="font-mono">bun run reset-pin</code> di server untuk mengatur
              ulang PIN secara lokal.
            </p>
          </section>

          <MobilePairingSection />

          <section className="rounded-xl border-2 border-danger bg-danger-soft p-5 space-y-4">
            <h2 className="text-base font-semibold text-ink-danger">
              Zona Bahaya — Reset Akun & Hapus Semua Data
            </h2>
            <p className="text-xs leading-5 text-ink-danger">
              Tindakan ini menghapus permanen semua data akun lokal: tugas, jadwal, rutinitas,
              dan pengaturan AI. Tindakan ini tidak dapat dibatalkan. Setelah reset, aplikasi
              kembali ke Pengaturan Awal.
            </p>
            <ErrorBanner error={resetError} onDismiss={() => setResetError(null)} />
            <form onSubmit={handleResetAccount} className="space-y-4" noValidate>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="settings-reset-pin" className={LABEL_CLASSES}>
                    PIN Akun
                  </label>
                  <input
                    id="settings-reset-pin"
                    type="password"
                    autoComplete="current-password"
                    required
                    disabled={resetting}
                    value={resetPin}
                    onChange={(e) => setResetPin(e.target.value)}
                    className={INPUT_CLASSES}
                  />
                </div>
                <div>
                  <label htmlFor="settings-reset-confirmation" className={LABEL_CLASSES}>
                    Ketik &quot;HAPUS SEMUA DATA&quot; untuk mengonfirmasi
                  </label>
                  <input
                    id="settings-reset-confirmation"
                    type="text"
                    autoComplete="off"
                    required
                    disabled={resetting}
                    value={resetConfirmation}
                    onChange={(e) => setResetConfirmation(e.target.value)}
                    placeholder="HAPUS SEMUA DATA"
                    className={INPUT_CLASSES}
                  />
                </div>
              </div>
              <p className="text-xs leading-5 text-ink-danger">
                Konfirmasi menuntut PIN yang benar dan teks persis{" "}
                <strong>{RESET_CONFIRMATION_TEXT}</strong>.
              </p>
              <Button
                type="submit"
                variant="danger"
                loading={resetting}
                disabled={!canReset}
              >
                <span>Reset Akun & Hapus Semua Data</span>
              </Button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
