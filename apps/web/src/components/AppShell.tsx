import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Account, Area } from "@malamin/core";
import { formatTimeInZone, getTodayHeaderDate } from "../utils/time";
import {
  BrandMarkIcon,
  CalendarClockIcon,
  CalendarGridIcon,
  CheckCircleIcon,
  CloseIcon,
  DraftsIcon,
  FolderIcon,
  LogOutIcon,
  MenuIcon,
  PlusIcon,
  RefreshIcon,
  SlidersIcon,
  SunIcon
} from "./Icons";
import { Button, StatusPill, trapFocusKeyDown } from "./ui";

export type NavSection = "today" | "calendar" | "tasks" | "areas" | "routine" | "settings";

interface NavItem {
  id: NavSection;
  label: string;
  shortLabel: string;
  icon: ReactNode;
}

const NAV_ITEMS: NavItem[] = [
  { id: "today", label: "Hari Ini", shortLabel: "Hari Ini", icon: <SunIcon size={18} /> },
  { id: "calendar", label: "Kalender", shortLabel: "Kalender", icon: <CalendarGridIcon size={18} /> },
  { id: "tasks", label: "Tugas", shortLabel: "Tugas", icon: <DraftsIcon size={18} /> },
  { id: "areas", label: "Area", shortLabel: "Area", icon: <FolderIcon size={18} /> },
  {
    id: "routine",
    label: "Rutinitas & Komitmen",
    shortLabel: "Rutin",
    icon: <CalendarClockIcon size={18} />
  },
  { id: "settings", label: "Pengaturan", shortLabel: "Atur", icon: <SlidersIcon size={18} /> }
];

const MOBILE_BOTTOM_NAV_IDS: NavSection[] = ["today", "calendar", "tasks", "areas", "settings"];

const PAGE_TITLES: Record<NavSection, string> = {
  today: "Hari Ini",
  calendar: "Kalender",
  tasks: "Tugas",
  areas: "Area",
  routine: "Rutinitas & Komitmen",
  settings: "Pengaturan"
};

export interface AppShellProps {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  onQuickCreateActivity: () => void;
  account: Account;
  activeTimezone: string;
  defaultArea: Area | null;
  syncing: boolean;
  onRefresh: () => void;
  onRestartOnboarding: () => void;
  restartingOnboarding: boolean;
  onLogout: () => void;
  loggingOut: boolean;
  children: ReactNode;
}

export function AppShell({
  activeSection,
  onNavigate,
  onQuickCreateActivity,
  account,
  activeTimezone,
  defaultArea,
  syncing,
  onRefresh,
  onRestartOnboarding,
  restartingOnboarding,
  onLogout,
  loggingOut,
  children
}: AppShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const closeDrawerButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!drawerOpen) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    closeDrawerButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDrawerOpen(false);
        return;
      }
      trapFocusKeyDown(drawerRef.current, event);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [drawerOpen]);

  const handleSelectNav = (id: NavSection) => {
    onNavigate(id);
    setDrawerOpen(false);
  };

  const todayLabel = getTodayHeaderDate(activeTimezone);
  const nowTimeLabel = formatTimeInZone(new Date().toISOString(), activeTimezone);

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between gap-6">
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-surface">
              <BrandMarkIcon size={18} />
            </span>
            <span className="text-base font-bold text-ink">MalamIn</span>
          </div>
          <button
            ref={closeDrawerButtonRef}
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="Tutup menu navigasi"
            className="rounded-lg p-2 text-muted hover:bg-surface lg:hidden cursor-pointer"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <Button
          variant="primary"
          className="w-full"
          onClick={() => {
            setDrawerOpen(false);
            onQuickCreateActivity();
          }}
        >
          <PlusIcon size={16} />
          <span>Tambah Kegiatan</span>
        </Button>

        <nav aria-label="Navigasi utama" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const isActive = item.id === activeSection;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? "page" : undefined}
                onClick={() => handleSelectNav(item.id)}
                className={`flex w-full min-h-10 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors cursor-pointer ${
                  isActive
                    ? "border border-border bg-surface font-semibold text-primary"
                    : "border border-transparent text-ink hover:bg-surface/60"
                }`}
              >
                <span className={`shrink-0 ${isActive ? "text-primary" : "text-muted"}`}>
                  {item.icon}
                </span>
                <span className="leading-snug break-words">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 border-t border-border pt-4">
        <div className="rounded-xl border border-border bg-surface p-3">
          <p className="truncate text-sm font-semibold text-ink">{account.display_name}</p>
          <p className="mt-0.5 truncate text-xs text-muted">
            Area default: {defaultArea?.display_name ?? "Belum ada"}
          </p>
          <p className="mt-1 font-mono text-[11px] text-muted truncate">{activeTimezone}</p>
        </div>

        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              setDrawerOpen(false);
              onRestartOnboarding();
            }}
            disabled={restartingOnboarding}
            className="flex w-full min-h-9 items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs font-semibold text-muted hover:bg-surface/70 hover:text-ink cursor-pointer disabled:opacity-50"
          >
            <SlidersIcon size={15} />
            <span>
              {restartingOnboarding ? "Membuka pengaturan awal..." : "Ulangi Pengaturan Awal"}
            </span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            disabled={loggingOut}
            className="flex w-full min-h-9 items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs font-semibold text-danger hover:bg-danger-soft cursor-pointer disabled:opacity-50"
          >
            <LogOutIcon size={15} />
            <span>{loggingOut ? "Keluar..." : "Keluar Sesi"}</span>
          </button>
        </div>
      </div>
    </div>
  );

  const mobileNavItems = MOBILE_BOTTOM_NAV_IDS.map(
    (id) => NAV_ITEMS.find((item) => item.id === id)!
  );

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-surface"
      >
        Lompat ke konten utama
      </a>

      {/* Desktop fixed 232px sidebar */}
      <aside
        aria-label="Sidebar MalamIn"
        className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:w-[232px] lg:flex-col lg:border-r lg:border-border lg:bg-sand lg:px-4 lg:py-5"
      >
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <div className="fixed inset-0 bg-ink/35" aria-hidden="true" />
          <div
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Menu navigasi MalamIn"
            className="overlay-lift relative z-10 flex w-[264px] max-w-[85vw] flex-col border-r border-border bg-sand px-4 py-5"
          >
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main area */}
      <div className="flex min-h-screen flex-col lg:pl-[232px]">
        <header className="sticky top-0 z-20 border-b border-border bg-canvas/95 px-4 py-3 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-6xl items-start justify-between gap-2.5 sm:items-center sm:gap-3">
            <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Buka menu navigasi"
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface text-ink hover:bg-sand lg:hidden cursor-pointer shrink-0"
              >
                <MenuIcon size={18} />
              </button>
              <div className="min-w-0 flex-1">
                <h1 className="text-lg font-bold leading-6 text-ink break-words sm:text-2xl sm:leading-8">
                  {PAGE_TITLES[activeSection]}
                </h1>
                <p className="tabular-time mt-0.5 text-xs leading-4 text-muted break-words sm:text-sm sm:leading-5">
                  {todayLabel} · {nowTimeLabel} · {activeTimezone}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <StatusPill
                tone={syncing ? "warning" : "sage"}
                icon={syncing ? <RefreshIcon size={13} /> : <CheckCircleIcon size={13} />}
                className="hidden sm:inline-flex"
              >
                {syncing ? "Menyinkronkan..." : "Tersinkron"}
              </StatusPill>
              <Button
                variant="secondary"
                size="sm"
                onClick={onRefresh}
                disabled={syncing}
                aria-label="Muat ulang data dari server lokal"
                className="min-h-10 sm:min-h-9"
              >
                <RefreshIcon size={14} />
                <span className="hidden sm:inline">Muat Ulang</span>
              </Button>
            </div>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 sm:px-6 lg:px-8 lg:pb-10 focus:outline-none"
        >
          {children}
        </main>
      </div>

      {/* Mobile bottom navigation bar */}
      <nav
        aria-label="Navigasi bawah"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-sand px-1 py-1.5 lg:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5 gap-0.5">
          {mobileNavItems.map((item) => {
            const isActive = item.id === activeSection;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                aria-current={isActive ? "page" : undefined}
                onClick={() => handleSelectNav(item.id)}
                className={`flex min-h-12 flex-col items-center justify-center gap-1 rounded-lg px-0.5 py-1.5 text-[11px] leading-tight font-semibold cursor-pointer ${
                  isActive
                    ? "bg-primary-soft text-ink-teal"
                    : "text-muted hover:bg-surface/60 hover:text-ink"
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="whitespace-nowrap">{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
