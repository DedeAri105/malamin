import { useState } from "react";
import type { Account, Availability, Commitment, PlanRevision } from "@malamin/core";
import { AiSettingsSection } from "../components/AiSettingsSection";
import { MobilePairingSection } from "../components/MobilePairingSection";
import { CheckCircleIcon, ClockIcon, LogOutIcon, SlidersIcon } from "../components/Icons";
import { Button, StatusPill } from "../components/ui";
import { formatDateTimeInZone } from "../utils/time";
import { RoutineCommitmentsScreen } from "./RoutineCommitmentsScreen";
import { TimeResolutionScreen } from "./TimeResolutionScreen";

export type SettingsTab = "routine" | "ai" | "account";

export interface SettingsScreenProps {
  account: Account;
  availability: Availability | null;
  commitments: Commitment[];
  commitmentsLoading?: boolean;
  activeRevision: PlanRevision | null;
  activeTab?: SettingsTab;
  onTabChange?: (tab: SettingsTab) => void;
  onAvailabilitySaved: (availability: Availability) => void;
  onCommitmentsChanged: () => Promise<void>;
  onRestartOnboarding: () => void;
  restartingOnboarding: boolean;
  onLogout: () => void;
  loggingOut: boolean;
}

const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTab; label: string }> = [
  { id: "routine", label: "Rutinitas & Jam Sibuk" },
  { id: "ai", label: "AI" },
  { id: "account", label: "Akun & Data" }
];

export function SettingsScreen({
  account,
  availability,
  commitments,
  activeRevision,
  activeTab: controlledTab,
  onTabChange,
  onAvailabilitySaved,
  onCommitmentsChanged,
  onRestartOnboarding,
  restartingOnboarding,
  onLogout,
  loggingOut
}: SettingsScreenProps) {
  const [internalTab, setInternalTab] = useState<SettingsTab>("routine");
  const currentTab = controlledTab ?? internalTab;
  const selectTab = (tab: SettingsTab) => {
    setInternalTab(tab);
    onTabChange?.(tab);
  };

  const activeTimezone = availability?.timezone ?? account.timezone;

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
          <section className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-border bg-surface p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-ink">Akun Lokal & Sesi</h2>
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
            </div>

            <div className="rounded-xl border border-border bg-surface p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-ink">Revisi Rencana Aktif</h2>
                <StatusPill
                  tone={activeRevision ? "primary" : "neutral"}
                  icon={<ClockIcon size={12} />}
                >
                  {activeRevision ? `Rev #${activeRevision.revision_number}` : "Belum Ada"}
                </StatusPill>
              </div>
              {activeRevision ? (
                <div className="rounded-xl bg-sand p-3.5 space-y-1.5 text-xs">
                  <p className="tabular-time text-ink">
                    <strong>{activeRevision.sessions.length} sesi</strong> aktif pada revisi ini.
                  </p>
                  <p className="tabular-time text-muted">
                    Diterapkan: {formatDateTimeInZone(activeRevision.created_at, activeTimezone)}
                  </p>
                  <p className="font-mono text-[11px] text-muted break-all">
                    planHash: {activeRevision.plan_hash}
                  </p>
                  <p className="font-mono text-[11px] text-muted">
                    contextVersion: v{activeRevision.context_version}
                  </p>
                </div>
              ) : (
                <div className="rounded-xl bg-sand p-3.5 text-xs leading-5 text-muted">
                  Belum ada revisi rencana yang diterapkan. Buka halaman Tugas atau Kalender lalu
                  pilih Planning Plan untuk membuat dan menyetujui pratinjau.
                </div>
              )}
            </div>
          </section>

          <MobilePairingSection />

          <details className="rounded-xl border border-border bg-surface p-5">
            <summary className="cursor-pointer select-none text-sm font-semibold text-ink">
              Alat diagnostik & uji resolusi waktu
            </summary>
            <div className="mt-4 space-y-3">
              <p className="text-xs text-muted">
                Uji bagaimana server menyelesaikan frasa waktu relatif (misalnya “malam ini”)
                berdasarkan ketersediaan dan komitmen aktifmu.
              </p>
              <TimeResolutionScreen
                accountTimezone={account.timezone}
                availability={availability}
                commitments={commitments}
              />
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
