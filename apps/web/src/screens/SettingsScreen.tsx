import type { Account, Availability, Commitment, PlanRevision } from "@malamin/core";
import { AiSettingsSection } from "../components/AiSettingsSection";
import { CheckCircleIcon, ClockIcon, LogOutIcon, SlidersIcon } from "../components/Icons";
import { Button, StatusPill } from "../components/ui";
import { formatDateTimeInZone } from "../utils/time";
import { TimeResolutionScreen } from "./TimeResolutionScreen";

export interface SettingsScreenProps {
  account: Account;
  availability: Availability | null;
  commitments: Commitment[];
  activeRevision: PlanRevision | null;
  onRestartOnboarding: () => void;
  restartingOnboarding: boolean;
  onLogout: () => void;
  loggingOut: boolean;
}

export function SettingsScreen({
  account,
  availability,
  commitments,
  activeRevision,
  onRestartOnboarding,
  restartingOnboarding,
  onLogout,
  loggingOut
}: SettingsScreenProps) {
  const activeTimezone = availability?.timezone ?? account.timezone;

  return (
    <div className="space-y-6">
      {/* Account & Active Revision Summary */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-border bg-surface p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-ink">Akun Lokal & Sesi</h2>
            <StatusPill tone="sage" icon={<CheckCircleIcon size={12} />}>
              Tersambung
            </StatusPill>
          </div>
          <div className="rounded-xl bg-sand p-3.5 space-y-1 text-xs">
            <p className="text-sm font-semibold text-ink">{account.display_name}</p>
            <p className="font-mono text-muted">Timezone aktif: {activeTimezone}</p>
            <p className="font-mono text-muted">Account ID: {account.id}</p>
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
            <StatusPill tone={activeRevision ? "primary" : "neutral"} icon={<ClockIcon size={12} />}>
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
              Belum ada revisi rencana yang diterapkan. Buka halaman Tugas atau Kalender lalu pilih
              Susun Rencana untuk membuat dan menyetujui pratinjau.
            </div>
          )}
        </div>
      </section>

      {/* AI & BYOK Settings */}
      <AiSettingsSection />

      {/* Preserved M1 Deterministic Time Resolution Tool */}
      <section className="space-y-3">
        <div>
          <h2 className="text-base font-semibold text-ink">Alat Uji Resolusi Waktu Deterministik</h2>
          <p className="mt-0.5 text-xs text-muted">
            Uji bagaimana server menyelesaikan frasa waktu relatif (misalnya “malam ini”) berdasarkan
            ketersediaan dan komitmen aktifmu.
          </p>
        </div>
        <TimeResolutionScreen
          accountTimezone={account.timezone}
          availability={availability}
          commitments={commitments}
        />
      </section>
    </div>
  );
}
