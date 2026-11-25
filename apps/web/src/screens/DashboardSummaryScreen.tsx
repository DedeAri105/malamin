import type { Account, Area, Availability, Commitment, Task, TaskDraft } from "@malamin/core";
import type { NavSection } from "../components/AppShell";
import {
  CalendarClockIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  ClockIcon,
  DraftsIcon,
  FolderIcon,
  PlusIcon
} from "../components/Icons";
import { Button, EmptyState, LoadingSkeleton, StatusPill } from "../components/ui";
import { getAreaTypeLabel } from "../utils/labels";
import { formatDateTimeInZone } from "../utils/time";

export interface DashboardSummaryScreenProps {
  account: Account;
  areas: Area[];
  availability: Availability | null;
  commitments: Commitment[];
  drafts: TaskDraft[];
  tasks: Task[];
  tasksLoading: boolean;
  onNavigate: (section: NavSection) => void;
  onQuickCreateDraft: () => void;
}

export function DashboardSummaryScreen({
  account,
  areas,
  availability,
  commitments,
  drafts,
  tasks,
  tasksLoading,
  onNavigate,
  onQuickCreateDraft
}: DashboardSummaryScreenProps) {
  const activeAreas = areas.filter((a) => a.status === "active");
  const defaultArea = activeAreas.find((a) => a.is_default) ?? activeAreas[0] ?? null;

  const activeDrafts = drafts.filter(
    (d) => d.status !== "staged" && d.status !== "discarded"
  );

  const nowMs = Date.now();
  const upcomingCommitments = commitments
    .filter((c) => c.status === "active" && new Date(c.end_at).getTime() > nowMs)
    .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());

  const nextCommitment = upcomingCommitments[0] ?? null;
  const displayTimezone = availability?.timezone ?? account.timezone;

  return (
    <div className="space-y-6">
      {/* Top summary grid */}
      <section aria-label="Ringkasan akun dan data M1" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">Akun Lokal</span>
            <StatusPill tone="sage" icon={<CheckCircleIcon size={12} />}>
              Aktif
            </StatusPill>
          </div>
          <p className="mt-2 truncate text-base font-semibold text-ink">{account.display_name}</p>
          <p className="mt-1 font-mono text-xs text-muted truncate">{account.timezone}</p>
        </div>

        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">Area Default</span>
            <FolderIcon size={16} className="text-primary" />
          </div>
          <p className="mt-2 truncate text-base font-semibold text-ink">
            {defaultArea ? defaultArea.display_name : "Belum ada"}
          </p>
          <p className="tabular-time mt-1 text-xs text-muted">
            {defaultArea ? `${getAreaTypeLabel(defaultArea.type)} · ` : ""}
            {activeAreas.length} Area aktif
          </p>
        </div>

        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">Draft & Kegiatan</span>
            <DraftsIcon size={16} className="text-primary" />
          </div>
          <p className="tabular-time mt-2 text-2xl font-bold text-ink">
            {tasksLoading ? "—" : tasks.length}
          </p>
          <p className="tabular-time mt-1 text-xs text-muted">
            Kegiatan terdaftar · {activeDrafts.length} draft aktif
          </p>
        </div>

        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted">Rutinitas</span>
            <CalendarClockIcon size={16} className="text-primary" />
          </div>
          <p className="mt-2 text-base font-semibold text-ink">
            {availability ? "Terkonfigurasi" : "Belum diisi"}
          </p>
          <p className="tabular-time mt-1 text-xs text-muted">
            {availability
              ? `Tidur ${availability.sleep_start}–${availability.sleep_end} · Tenang ${availability.quiet_hours_start}–${availability.quiet_hours_end}`
              : "Tidak dianggap bebas komitmen"}
          </p>
        </div>
      </section>

      {/* Two-column main content */}
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        {/* Left: Direct actions & recent tasks */}
        <div className="space-y-6">
          <section className="rounded-xl border border-border bg-surface p-5">
            <h2 className="text-base font-semibold text-ink">Aksi Cepat M1</h2>
            <p className="mt-1 text-sm text-muted">
              Catat draft kegiatan terstruktur, atur Area, lengkapi rutinitas/komitmen, atau uji
              resolusi waktu deterministik ke server lokal.
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={onQuickCreateDraft}
                className="flex items-center justify-between gap-3 rounded-xl border border-primary bg-primary-soft p-4 text-left hover:bg-primary-soft/80 cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink-teal">Buat Draft Kegiatan</p>
                  <p className="mt-0.5 text-xs text-ink-teal/80">
                    Simpan sebagai draft dulu, lalu jadikan kegiatan aktif.
                  </p>
                </div>
                <PlusIcon size={18} className="shrink-0 text-ink-teal" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate("areas")}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-canvas p-4 text-left hover:bg-sand cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">Kelola Area</p>
                  <p className="mt-0.5 text-xs text-muted">
                    Buat, ubah, atau arsipkan Area kegiatanmu.
                  </p>
                </div>
                <ChevronRightIcon size={18} className="shrink-0 text-muted" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate("routine")}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-canvas p-4 text-left hover:bg-sand cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">Rutinitas & Komitmen</p>
                  <p className="mt-0.5 text-xs text-muted">
                    Atur jam tidur, ketersediaan mingguan, dan jadwal tetap.
                  </p>
                </div>
                <ChevronRightIcon size={18} className="shrink-0 text-muted" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate("time")}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-canvas p-4 text-left hover:bg-sand cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">Kartu Resolusi Waktu</p>
                  <p className="mt-0.5 text-xs text-muted">
                    Ubah frasa waktu atau rentang eksplisit lewat server.
                  </p>
                </div>
                <ClockIcon size={18} className="shrink-0 text-muted" />
              </button>
            </div>
          </section>

          <section className="rounded-xl border border-border bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Kegiatan Terdaftar Terbaru</h2>
              <Button variant="ghost" size="sm" onClick={() => onNavigate("drafts")}>
                Lihat semua
              </Button>
            </div>

            <div className="mt-4">
              {tasksLoading ? (
                <LoadingSkeleton rows={2} embedded />
              ) : tasks.length === 0 ? (
                <EmptyState
                  embedded
                  icon={<DraftsIcon size={20} />}
                  title="Belum ada kegiatan terdaftar"
                  description="Mulai dengan membuat draft kegiatan manual, lalu jadikan kegiatan aktif ketika informasinya sudah siap."
                  action={
                    <Button variant="primary" size="sm" onClick={onQuickCreateDraft}>
                      <PlusIcon size={15} />
                      <span>Buat Draft Pertama</span>
                    </Button>
                  }
                />
              ) : (
                <ul className="divide-y divide-border">
                  {tasks.slice(0, 5).map((task) => {
                    const area = areas.find((a) => a.id === task.area_id);
                    return (
                      <li key={task.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-ink break-words">
                              {task.title}
                            </p>
                            <p className="mt-0.5 text-xs text-muted">
                              {area?.display_name ?? "Area"}
                              {task.deadline
                                ? ` · Target: ${formatDateTimeInZone(task.deadline, displayTimezone)}`
                                : " · Tanpa target waktu"}
                            </p>
                          </div>
                          <StatusPill tone="neutral">Belum Dijadwalkan</StatusPill>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>

        {/* Right rail: Next commitment & honest M1 scope tray */}
        <aside className="space-y-4">
          <section className="rounded-xl border border-border bg-surface p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Komitmen Terdekat</h2>
              <Button variant="ghost" size="sm" onClick={() => onNavigate("routine")}>
                Kelola
              </Button>
            </div>

            {nextCommitment ? (
              <div className="mt-3 rounded-xl bg-sand p-4 space-y-1.5">
                <p className="text-sm font-semibold text-ink break-words">
                  {nextCommitment.title}
                </p>
                <p className="tabular-time text-xs text-muted">
                  Mulai: {formatDateTimeInZone(nextCommitment.start_at, displayTimezone)}
                </p>
                <p className="tabular-time text-xs text-muted">
                  Selesai: {formatDateTimeInZone(nextCommitment.end_at, displayTimezone)}
                </p>
                <p className="pt-1 text-xs text-muted">
                  Total {upcomingCommitments.length} komitmen aktif mendatang.
                </p>
              </div>
            ) : (
              <div className="mt-3 rounded-xl bg-sand p-4">
                <p className="text-sm font-semibold text-ink">Belum ada komitmen mendatang</p>
                <p className="mt-1 text-xs leading-5 text-muted">
                  Tambahkan jadwal tetap seperti kuliah, rapat, atau janji rutin agar resolusi waktu
                  memperhitungkannya.
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-3"
                  onClick={() => onNavigate("routine")}
                >
                  Tambah Komitmen
                </Button>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-border bg-sand p-4 space-y-1.5">
            <h2 className="text-sm font-semibold text-ink">Cakupan Ringkasan M1</h2>
            <p className="text-xs leading-5 text-muted">
              Halaman ini adalah ringkasan fondasi M1 (akun lokal, Area, draft & kegiatan
              terstruktur, rutinitas/komitmen, serta resolusi waktu deterministik). Penjadwalan
              otomatis, pratinjau approval rencana, kalender mingguan, dan sesi fokus hadir pada
              tahap berikutnya.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
