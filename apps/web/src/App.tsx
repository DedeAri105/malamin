import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  Account,
  ApplyPlanResponse,
  Area,
  Availability,
  CalendarResponse,
  CalendarView,
  CaptureResponse,
  Commitment,
  PlanRevision,
  SessionResponse,
  Task,
  TaskDraft,
  TaskDraftStatus,
  TaskStatus,
  TodayResponse
} from "@malamin/core";
import { api, ApiError, clearAuthToken, onSessionExpired } from "./api/client";
import { AppShell, type NavSection } from "./components/AppShell";
import { DraftComposerModal } from "./components/DraftComposerModal";
import { PlanPreviewModal } from "./components/PlanPreviewModal";
import { ErrorBanner, LoadingSkeleton, SuccessBanner } from "./components/ui";
import { AreasScreen } from "./screens/AreasScreen";
import { AuthScreen } from "./screens/AuthScreen";
import { CalendarScreen } from "./screens/CalendarScreen";
import {
  OnboardingWizard,
  type OnboardingProgressState
} from "./screens/OnboardingWizard";
import { RoutineCommitmentsScreen } from "./screens/RoutineCommitmentsScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { TasksScreen, type CaptureConfirmation } from "./screens/TasksScreen";
import { TodayScreen } from "./screens/TodayScreen";
import {
  buildCalendarRange,
  getLocalDateKeyInZone,
  getMondayIsoDateInZone,
  shiftIsoDate
} from "./utils/time";

export function App() {
  const [authenticated, setAuthenticated] = useState(false);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<ApiError | null>(null);
  const sessionProbeDone = useRef(false);
  const [sessionProbePending, setSessionProbePending] = useState(true);

  const [bootstrapping, setBootstrapping] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [globalError, setGlobalError] = useState<ApiError | string | null>(null);
  const [globalSuccess, setGlobalSuccess] = useState<string | null>(null);

  const [account, setAccount] = useState<Account | null>(null);
  const [areas, setAreas] = useState<Area[]>([]);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [activeRevision, setActiveRevision] = useState<PlanRevision | null>(null);

  // Today view state
  const [todayData, setTodayData] = useState<TodayResponse | null>(null);
  const [todayLoading, setTodayLoading] = useState(false);
  const [todayError, setTodayError] = useState<ApiError | string | null>(null);

  // Calendar view state
  const [calendarView, setCalendarView] = useState<CalendarView>("week");
  const [calendarAnchorDate, setCalendarAnchorDate] = useState<string>(() =>
    getMondayIsoDateInZone(new Date(), "Asia/Jakarta")
  );
  const [calendarData, setCalendarData] = useState<CalendarResponse | null>(null);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarError, setCalendarError] = useState<ApiError | string | null>(null);

  // Drafts & Tasks state
  const [drafts, setDrafts] = useState<TaskDraft[]>([]);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [draftStatusFilter, setDraftStatusFilter] = useState<TaskDraftStatus | "all">("all");
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [captureConfirmation, setCaptureConfirmation] = useState<CaptureConfirmation | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tasksCursor, setTasksCursor] = useState<string | null>(null);
  const [tasksHasMore, setTasksHasMore] = useState(false);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [loadingMoreTasks, setLoadingMoreTasks] = useState(false);
  const [taskAreaFilter, setTaskAreaFilter] = useState<string>("all");
  const [taskStatusFilter, setTaskStatusFilter] = useState<TaskStatus | "all">("all");

  // Navigation & Modals
  const [activeSection, setActiveSection] = useState<NavSection>("today");
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerInitialDeadline, setComposerInitialDeadline] = useState("");
  const [planPreviewTask, setPlanPreviewTask] = useState<Task | null>(null);

  const [onboardingProgress, setOnboardingProgress] = useState<OnboardingProgressState>({
    step: 0,
    routineSkipped: false,
    areaSkipped: false
  });
  const [restartingOnboarding, setRestartingOnboarding] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const activeTimezone = availability?.timezone ?? account?.timezone ?? "Asia/Jakarta";

  const calendarRange = useMemo(
    () => buildCalendarRange(calendarAnchorDate, calendarView, activeTimezone),
    [calendarAnchorDate, calendarView, activeTimezone]
  );

  const resetClientState = useCallback(() => {
    setAuthenticated(false);
    setAccount(null);
    setAreas([]);
    setAvailability(null);
    setCommitments([]);
    setActiveRevision(null);
    setTodayData(null);
    setTodayError(null);
    setCalendarData(null);
    setCalendarError(null);
    setDrafts([]);
    setDraftStatusFilter("all");
    setSelectedDraftId(null);
    setCaptureConfirmation(null);
    setTasks([]);
    setTasksCursor(null);
    setTasksHasMore(false);
    setTaskAreaFilter("all");
    setTaskStatusFilter("all");
    setGlobalError(null);
    setGlobalSuccess(null);
    setActiveSection("today");
    setComposerOpen(false);
    setPlanPreviewTask(null);
    setOnboardingProgress({ step: 0, routineSkipped: false, areaSkipped: false });
  }, []);

  useEffect(() => {
    onSessionExpired((err) => {
      resetClientState();
      setSessionExpiredNotice(err);
    });
    return () => onSessionExpired(null);
  }, [resetClientState]);

  const loadToday = useCallback(async (tz: string) => {
    setTodayLoading(true);
    setTodayError(null);
    try {
      const data = await api.getToday(tz);
      setTodayData(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setTodayError(err instanceof ApiError ? err : "Gagal memuat ringkasan Hari Ini.");
    } finally {
      setTodayLoading(false);
    }
  }, []);

  const loadCalendar = useCallback(
    async (range: { startAtUtc: string; endAtUtc: string }, view: CalendarView, tz: string) => {
      setCalendarLoading(true);
      setCalendarError(null);
      try {
        const data = await api.getCalendar({
          start_at: range.startAtUtc,
          end_at: range.endAtUtc,
          timezone: tz,
          view
        });
        setCalendarData(data);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        setCalendarError(err instanceof ApiError ? err : "Gagal memuat data Kalender.");
      } finally {
        setCalendarLoading(false);
      }
    },
    []
  );

  const loadDrafts = useCallback(
    async (statusOverride?: TaskDraftStatus | "all") => {
      const activeStatus = statusOverride ?? draftStatusFilter;
      setDraftsLoading(true);
      try {
        const page = await api.listTaskDrafts({
          status: activeStatus === "all" ? undefined : activeStatus,
          limit: 50
        });
        setDrafts(page.items);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        setGlobalError(err instanceof ApiError ? err : "Gagal memuat daftar draft kegiatan.");
      } finally {
        setDraftsLoading(false);
      }
    },
    [draftStatusFilter]
  );

  const loadTasks = useCallback(
    async (overrides?: { areaId?: string; status?: TaskStatus | "all" }) => {
      const activeArea = overrides?.areaId ?? taskAreaFilter;
      const activeStatus = overrides?.status ?? taskStatusFilter;
      setTasksLoading(true);
      try {
        const page = await api.listTasks({
          area_id: activeArea === "all" ? undefined : activeArea,
          status: activeStatus === "all" ? undefined : activeStatus,
          limit: 50
        });
        setTasks(page.items);
        setTasksCursor(page.next_cursor);
        setTasksHasMore(page.has_more);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        setGlobalError(err instanceof ApiError ? err : "Gagal memuat daftar kegiatan.");
      } finally {
        setTasksLoading(false);
      }
    },
    [taskAreaFilter, taskStatusFilter]
  );

  const refreshThreeCanvases = useCallback(
    async (
      tzOverride?: string,
      options?: { draftStatus?: TaskDraftStatus | "all" }
    ) => {
      const tz = tzOverride ?? activeTimezone;
      const effectiveDraftStatus = options?.draftStatus ?? draftStatusFilter;
      const range = buildCalendarRange(calendarAnchorDate, calendarView, tz);
      setSyncing(true);
      try {
        const [todayRes, calendarRes, tasksPage, draftsPage, revisionsPage] = await Promise.all([
          api.getToday(tz),
          api.getCalendar({
            start_at: range.startAtUtc,
            end_at: range.endAtUtc,
            timezone: tz,
            view: calendarView
          }),
          api.listTasks({
            area_id: taskAreaFilter === "all" ? undefined : taskAreaFilter,
            status: taskStatusFilter === "all" ? undefined : taskStatusFilter,
            limit: 50
          }),
          api.listTaskDrafts({
            status: effectiveDraftStatus === "all" ? undefined : effectiveDraftStatus,
            limit: 50
          }),
          api.listPlanRevisions({ status: "active", limit: 1 })
        ]);
        setTodayData(todayRes);
        setTodayError(null);
        setCalendarData(calendarRes);
        setCalendarError(null);
        setTasks(tasksPage.items);
        setTasksCursor(tasksPage.next_cursor);
        setTasksHasMore(tasksPage.has_more);
        setDrafts(draftsPage.items);
        setActiveRevision(revisionsPage.items[0] ?? null);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        setGlobalError(
          err instanceof ApiError ? err : "Gagal menyinkronkan data dari server lokal."
        );
      } finally {
        setSyncing(false);
      }
    },
    [
      activeTimezone,
      calendarAnchorDate,
      calendarView,
      taskAreaFilter,
      taskStatusFilter,
      draftStatusFilter
    ]
  );

  const loadAllData = useCallback(
    async (isInitial: boolean) => {
      if (isInitial) {
        setBootstrapping(true);
      } else {
        setSyncing(true);
      }
      setGlobalError(null);

      try {
        const [bootstrap, areasPage, commitmentsPage, draftsPage, tasksPage, revisionsPage] =
          await Promise.all([
            api.getBootstrap(),
            api.listAreas({ limit: 100 }),
            api.listCommitments({ limit: 100 }),
            api.listTaskDrafts({
              status: draftStatusFilter === "all" ? undefined : draftStatusFilter,
              limit: 50
            }),
            api.listTasks({
              area_id: taskAreaFilter === "all" ? undefined : taskAreaFilter,
              status: taskStatusFilter === "all" ? undefined : taskStatusFilter,
              limit: 50
            }),
            api.listPlanRevisions({ status: "active", limit: 1 })
          ]);

        const resolvedTz = bootstrap.availability?.timezone ?? bootstrap.account.timezone;
        const initialAnchor = getMondayIsoDateInZone(new Date(), resolvedTz);
        const range = buildCalendarRange(
          isInitial ? initialAnchor : calendarAnchorDate,
          calendarView,
          resolvedTz
        );

        const [todayRes, calendarRes] = await Promise.all([
          api.getToday(resolvedTz),
          api.getCalendar({
            start_at: range.startAtUtc,
            end_at: range.endAtUtc,
            timezone: resolvedTz,
            view: calendarView
          })
        ]);

        if (isInitial) {
          setCalendarAnchorDate(initialAnchor);
        }
        setAccount(bootstrap.account);
        setAreas(areasPage.items.length > 0 ? areasPage.items : bootstrap.areas);
        setAvailability(bootstrap.availability);
        setCommitments(
          commitmentsPage.items.length > 0 ? commitmentsPage.items : bootstrap.commitments
        );
        setDrafts(draftsPage.items);
        setTasks(tasksPage.items);
        setTasksCursor(tasksPage.next_cursor);
        setTasksHasMore(tasksPage.has_more);
        setActiveRevision(revisionsPage.items[0] ?? null);
        setTodayData(todayRes);
        setTodayError(null);
        setCalendarData(calendarRes);
        setCalendarError(null);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        setGlobalError(
          err instanceof ApiError ? err : "Gagal memuat data awal dari server lokal."
        );
      } finally {
        setBootstrapping(false);
        setSyncing(false);
      }
    },
    [draftStatusFilter, taskAreaFilter, taskStatusFilter, calendarAnchorDate, calendarView]
  );

  // Restore the HttpOnly-cookie session after a reload instead of forcing the PIN again.
  useEffect(() => {
    if (sessionProbeDone.current) return;
    sessionProbeDone.current = true;
    void (async () => {
      try {
        const bootstrap = await api.getBootstrap(undefined, { silentAuth: true });
        setSessionExpiredNotice(null);
        setAuthenticated(true);
        setAccount(bootstrap.account);
        void loadAllData(true);
      } catch {
        // No usable session cookie: the auth screen handles sign-in.
      } finally {
        // Must always run: under StrictMode the second mount returns early on the ref,
        // so a cancelled guard here would leave the app stuck on the loading skeleton.
        setSessionProbePending(false);
      }
    })();
  }, [loadAllData]);

  // Reload calendar when range or view changes while authenticated
  useEffect(() => {
    if (!authenticated || !account || !account.onboarding_completed || bootstrapping) return;
    void loadCalendar(calendarRange, calendarView, activeTimezone);
  }, [authenticated, account, bootstrapping, calendarRange, calendarView, activeTimezone, loadCalendar]);

  const handleAuthenticated = useCallback(
    (session: SessionResponse) => {
      setSessionExpiredNotice(null);
      setAuthenticated(true);
      setAccount(session.account);
      void loadAllData(true);
    },
    [loadAllData]
  );

  const handleLogout = useCallback(async () => {
    setLoggingOut(true);
    try {
      await api.logout();
    } catch {
      clearAuthToken();
    } finally {
      setLoggingOut(false);
      resetClientState();
      setSessionExpiredNotice(null);
    }
  }, [resetClientState]);

  const handleRestartOnboarding = useCallback(async () => {
    if (!account) return;
    setRestartingOnboarding(true);
    setGlobalError(null);
    try {
      const updated = await api.restartOnboarding(account.version);
      setAccount(updated);
      setOnboardingProgress({ step: 0, routineSkipped: false, areaSkipped: false });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setGlobalError(
        err instanceof ApiError ? err : "Gagal membuka ulang pengaturan awal."
      );
    } finally {
      setRestartingOnboarding(false);
    }
  }, [account]);

  const handleRefreshAreas = useCallback(async () => {
    setSyncing(true);
    try {
      const page = await api.listAreas({ limit: 100 });
      setAreas(page.items);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setGlobalError(err instanceof ApiError ? err : "Gagal menyegarkan daftar Area.");
    } finally {
      setSyncing(false);
    }
  }, []);

  const handleRefreshCommitments = useCallback(async () => {
    setSyncing(true);
    try {
      const page = await api.listCommitments({ limit: 100 });
      setCommitments(page.items);
      await refreshThreeCanvases();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setGlobalError(err instanceof ApiError ? err : "Gagal menyegarkan daftar komitmen.");
    } finally {
      setSyncing(false);
    }
  }, [refreshThreeCanvases]);

  const handleLoadMoreTasks = useCallback(async () => {
    if (!tasksHasMore || !tasksCursor) return;
    setLoadingMoreTasks(true);
    try {
      const page = await api.listTasks({
        area_id: taskAreaFilter === "all" ? undefined : taskAreaFilter,
        status: taskStatusFilter === "all" ? undefined : taskStatusFilter,
        limit: 50,
        cursor: tasksCursor
      });
      setTasks((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setTasksCursor(page.next_cursor);
      setTasksHasMore(page.has_more);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setGlobalError(err instanceof ApiError ? err : "Gagal memuat halaman kegiatan berikutnya.");
    } finally {
      setLoadingMoreTasks(false);
    }
  }, [tasksHasMore, tasksCursor, taskAreaFilter, taskStatusFilter]);

  const handleCaptureDraftCreated = useCallback(
    async (response: CaptureResponse) => {
      if (!response.draft) return;
      const createdDraft = response.draft;
      setDraftStatusFilter("all");
      setDrafts((prev) => {
        const filtered = prev.filter((d) => d.id !== createdDraft.id);
        return [createdDraft, ...filtered];
      });
      setSelectedDraftId(createdDraft.id);
      setCaptureConfirmation({
        draft: createdDraft,
        assumptions: response.assumptions,
        providerStatus: response.provider_status,
        providerErrorCode: response.provider_error?.code ?? null,
        providerErrorMessage: response.provider_error?.message ?? null
      });
      setActiveSection("tasks");
      await refreshThreeCanvases(undefined, { draftStatus: "all" });
    },
    [refreshThreeCanvases]
  );

  const handleNavigate = useCallback((nextSection: NavSection) => {
    if (nextSection !== "tasks") {
      setCaptureConfirmation(null);
    }
    setActiveSection(nextSection);
  }, []);

  const handleOpenComposer = useCallback((initialDeadline = "") => {
    setComposerInitialDeadline(initialDeadline);
    setComposerOpen(true);
  }, []);

  const handlePlanApplied = useCallback(
    async (result: ApplyPlanResponse) => {
      setActiveRevision(result.revision);
      setGlobalSuccess(
        `Rencana Rev #${result.revision.revision_number} disetujui dan diterapkan (${result.revision.sessions.length} sesi).`
      );
      await refreshThreeCanvases();
    },
    [refreshThreeCanvases]
  );

  const handleCalendarViewChange = useCallback(
    (nextView: CalendarView) => {
      setCalendarView(nextView);
      if (nextView === "week") {
        setCalendarAnchorDate(getMondayIsoDateInZone(new Date(), activeTimezone));
      } else {
        setCalendarAnchorDate(getLocalDateKeyInZone(new Date().toISOString(), activeTimezone));
      }
    },
    [activeTimezone]
  );

  const handleCalendarJumpToday = useCallback(() => {
    if (calendarView === "week") {
      setCalendarAnchorDate(getMondayIsoDateInZone(new Date(), activeTimezone));
    } else {
      setCalendarAnchorDate(getLocalDateKeyInZone(new Date().toISOString(), activeTimezone));
    }
  }, [calendarView, activeTimezone]);

  // 1. Unauthenticated -> Auth screen (after the cookie-session probe settles)
  if (!authenticated || !account) {
    if (sessionProbePending) {
      return (
        <div className="min-h-screen bg-canvas px-4 py-12">
          <div className="mx-auto max-w-md">
            <LoadingSkeleton rows={2} />
          </div>
        </div>
      );
    }
    return (
      <AuthScreen
        sessionExpiredNotice={sessionExpiredNotice}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  // 2. Initial bootstrap loading
  if (bootstrapping) {
    return (
      <div className="min-h-screen bg-canvas px-4 py-12">
        <div className="mx-auto max-w-2xl space-y-4">
          <h1 className="text-xl font-bold text-ink">Menyiapkan ruang kerja MalamIn...</h1>
          <p className="text-sm text-muted">
            Memuat akun lokal, Area, rutinitas, jadwal aktif, dan daftar kegiatan dari server.
          </p>
          <LoadingSkeleton rows={4} />
        </div>
      </div>
    );
  }

  // 3. First-run / Onboarding Wizard
  if (!account.onboarding_completed) {
    return (
      <OnboardingWizard
        account={account}
        areas={areas}
        availability={availability}
        progress={onboardingProgress}
        onProgressChange={setOnboardingProgress}
        onAreaCreated={(area) => setAreas((prev) => [...prev, area])}
        onAvailabilitySaved={(saved) => setAvailability(saved)}
        onCompleted={(updatedAccount) => {
          setAccount(updatedAccount);
          setActiveSection("today");
          void loadAllData(false);
        }}
        onLogout={() => void handleLogout()}
      />
    );
  }

  const activeAreas = areas.filter((a) => a.status === "active");
  const defaultArea = activeAreas.find((a) => a.is_default) ?? activeAreas[0] ?? null;

  // 4. Main Three-View App Shell
  return (
    <>
      <AppShell
        activeSection={activeSection}
        onNavigate={handleNavigate}
        onQuickCreateActivity={() => handleOpenComposer("")}
        account={account}
        activeTimezone={activeTimezone}
        defaultArea={defaultArea}
        syncing={syncing}
        onRefresh={() => void loadAllData(false)}
        onRestartOnboarding={() => void handleRestartOnboarding()}
        restartingOnboarding={restartingOnboarding}
        onLogout={() => void handleLogout()}
        loggingOut={loggingOut}
      >
        <div className="space-y-5">
          <ErrorBanner
            error={globalError}
            onRetry={() => void loadAllData(false)}
            onDismiss={() => setGlobalError(null)}
          />
          <SuccessBanner message={globalSuccess} onDismiss={() => setGlobalSuccess(null)} />

          {activeSection === "today" && (
            <TodayScreen
              today={todayData}
              loading={todayLoading}
              error={todayError}
              areas={areas}
              tasks={tasks}
              onRetry={() => void loadToday(activeTimezone)}
              onNavigate={handleNavigate}
              onQuickCreateActivity={() => handleOpenComposer("")}
              onCaptureDraftCreated={(res) => void handleCaptureDraftCreated(res)}
              onOpenPlanPreview={(task) => setPlanPreviewTask(task)}
            />
          )}

          {activeSection === "calendar" && (
            <CalendarScreen
              calendar={calendarData}
              days={calendarRange.days}
              view={calendarView}
              timezone={activeTimezone}
              loading={calendarLoading}
              error={calendarError}
              areas={areas}
              tasks={tasks}
              onViewChange={handleCalendarViewChange}
              onShiftRange={(delta) =>
                setCalendarAnchorDate((prev) => shiftIsoDate(prev, delta))
              }
              onJumpToday={handleCalendarJumpToday}
              onRetry={() => void loadCalendar(calendarRange, calendarView, activeTimezone)}
              onCreateAtSlot={(slot) => handleOpenComposer(slot)}
              onOpenPlanPreview={(task) => setPlanPreviewTask(task)}
            />
          )}

          {activeSection === "tasks" && (
            <TasksScreen
              timezone={activeTimezone}
              areas={areas}
              tasks={tasks}
              tasksLoading={tasksLoading}
              tasksHasMore={tasksHasMore}
              loadingMoreTasks={loadingMoreTasks}
              taskAreaFilter={taskAreaFilter}
              taskStatusFilter={taskStatusFilter}
              onTaskAreaFilterChange={(nextArea) => {
                setTaskAreaFilter(nextArea);
                void loadTasks({ areaId: nextArea });
              }}
              onTaskStatusFilterChange={(nextStatus) => {
                setTaskStatusFilter(nextStatus);
                void loadTasks({ status: nextStatus });
              }}
              onLoadMoreTasks={handleLoadMoreTasks}
              onRefreshTasks={() => refreshThreeCanvases()}
              drafts={drafts}
              draftsLoading={draftsLoading}
              draftStatusFilter={draftStatusFilter}
              onDraftStatusFilterChange={(nextStatus) => {
                setDraftStatusFilter(nextStatus);
                void loadDrafts(nextStatus);
              }}
              selectedDraftId={selectedDraftId}
              onSelectDraft={setSelectedDraftId}
              captureConfirmation={captureConfirmation}
              onDismissCaptureConfirmation={() => setCaptureConfirmation(null)}
              onDraftMutated={() => refreshThreeCanvases()}
              onTaskStaged={async () => {
                await refreshThreeCanvases();
              }}
              activeRevision={activeRevision}
              onOpenComposer={() => handleOpenComposer("")}
              onOpenPlanPreview={(task) => setPlanPreviewTask(task)}
            />
          )}

          {activeSection === "areas" && (
            <AreasScreen
              areas={areas}
              loading={syncing && areas.length === 0}
              onAreasChanged={handleRefreshAreas}
            />
          )}

          {activeSection === "routine" && (
            <RoutineCommitmentsScreen
              accountTimezone={account.timezone}
              availability={availability}
              commitments={commitments}
              loading={syncing && commitments.length === 0}
              onAvailabilitySaved={(saved) => {
                setAvailability(saved);
                void refreshThreeCanvases(saved.timezone);
              }}
              onCommitmentsChanged={handleRefreshCommitments}
            />
          )}

          {activeSection === "settings" && (
            <SettingsScreen
              account={account}
              availability={availability}
              commitments={commitments}
              activeRevision={activeRevision}
              onRestartOnboarding={() => void handleRestartOnboarding()}
              restartingOnboarding={restartingOnboarding}
              onLogout={() => void handleLogout()}
              loggingOut={loggingOut}
            />
          )}
        </div>
      </AppShell>

      <DraftComposerModal
        open={composerOpen}
        timezone={activeTimezone}
        areas={areas}
        initialDeadlineLocal={composerInitialDeadline}
        onClose={() => setComposerOpen(false)}
        onDraftCreated={async (draft) => {
          setGlobalSuccess(`Draft "${draft.title}" tersimpan sebagai draft.`);
          await refreshThreeCanvases();
        }}
        onTaskStaged={async (task) => {
          setGlobalSuccess(
            `Kegiatan "${task.title}" tersimpan (status: Belum Dijadwalkan) dan tampil di Hari Ini, Kalender, dan Tugas.`
          );
          await refreshThreeCanvases();
        }}
      />

      <PlanPreviewModal
        open={planPreviewTask !== null}
        task={planPreviewTask}
        timezone={activeTimezone}
        currentContextVersion={todayData?.context_version ?? 1}
        onClose={() => setPlanPreviewTask(null)}
        onPlanApplied={handlePlanApplied}
      />
    </>
  );
}
