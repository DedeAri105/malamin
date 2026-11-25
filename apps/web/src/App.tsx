import { useCallback, useEffect, useState } from "react";
import type {
  Account,
  Area,
  Availability,
  Commitment,
  SessionResponse,
  Task,
  TaskDraft,
  TaskDraftStatus,
  TaskStatus
} from "@malamin/core";
import { api, ApiError, clearAuthToken, onSessionExpired } from "./api/client";
import { AppShell, type NavSection } from "./components/AppShell";
import { ErrorBanner, LoadingSkeleton } from "./components/ui";
import { AreasScreen } from "./screens/AreasScreen";
import { AuthScreen } from "./screens/AuthScreen";
import { DashboardSummaryScreen } from "./screens/DashboardSummaryScreen";
import { DraftsTasksScreen } from "./screens/DraftsTasksScreen";
import {
  OnboardingWizard,
  type OnboardingProgressState
} from "./screens/OnboardingWizard";
import { RoutineCommitmentsScreen } from "./screens/RoutineCommitmentsScreen";
import { TimeResolutionScreen } from "./screens/TimeResolutionScreen";

export function App() {
  const [authenticated, setAuthenticated] = useState(false);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<ApiError | null>(null);

  const [bootstrapping, setBootstrapping] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [globalError, setGlobalError] = useState<ApiError | string | null>(null);

  const [account, setAccount] = useState<Account | null>(null);
  const [areas, setAreas] = useState<Area[]>([]);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [drafts, setDrafts] = useState<TaskDraft[]>([]);
  const [draftsCursor, setDraftsCursor] = useState<string | null>(null);
  const [draftsHasMore, setDraftsHasMore] = useState(false);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [loadingMoreDrafts, setLoadingMoreDrafts] = useState(false);
  const [draftStatusFilter, setDraftStatusFilter] = useState<TaskDraftStatus | "all">("all");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tasksCursor, setTasksCursor] = useState<string | null>(null);
  const [tasksHasMore, setTasksHasMore] = useState(false);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [loadingMoreTasks, setLoadingMoreTasks] = useState(false);
  const [taskAreaFilter, setTaskAreaFilter] = useState<string>("all");
  const [taskStatusFilter, setTaskStatusFilter] = useState<TaskStatus | "all">("all");

  const [activeSection, setActiveSection] = useState<NavSection>("summary");
  const [onboardingProgress, setOnboardingProgress] = useState<OnboardingProgressState>({
    step: 0,
    routineSkipped: false,
    areaSkipped: false
  });
  const [restartingOnboarding, setRestartingOnboarding] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const resetClientState = useCallback(() => {
    setAuthenticated(false);
    setAccount(null);
    setAreas([]);
    setAvailability(null);
    setCommitments([]);
    setDrafts([]);
    setDraftsCursor(null);
    setDraftsHasMore(false);
    setDraftStatusFilter("all");
    setTasks([]);
    setTasksCursor(null);
    setTasksHasMore(false);
    setTaskAreaFilter("all");
    setTaskStatusFilter("all");
    setGlobalError(null);
    setActiveSection("summary");
    setOnboardingProgress({ step: 0, routineSkipped: false, areaSkipped: false });
  }, []);

  useEffect(() => {
    onSessionExpired((err) => {
      resetClientState();
      setSessionExpiredNotice(err);
    });
    return () => onSessionExpired(null);
  }, [resetClientState]);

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
        setDraftsCursor(page.next_cursor);
        setDraftsHasMore(page.has_more);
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

  const loadAllData = useCallback(
    async (isInitial: boolean) => {
      if (isInitial) {
        setBootstrapping(true);
      } else {
        setSyncing(true);
      }
      setGlobalError(null);

      try {
        const [bootstrap, areasPage, commitmentsPage, draftsPage, tasksPage] = await Promise.all([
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
          })
        ]);

        setAccount(bootstrap.account);
        setAreas(areasPage.items.length > 0 ? areasPage.items : bootstrap.areas);
        setAvailability(bootstrap.availability);
        setCommitments(
          commitmentsPage.items.length > 0 ? commitmentsPage.items : bootstrap.commitments
        );
        setDrafts(draftsPage.items);
        setDraftsCursor(draftsPage.next_cursor);
        setDraftsHasMore(draftsPage.has_more);
        setTasks(tasksPage.items);
        setTasksCursor(tasksPage.next_cursor);
        setTasksHasMore(tasksPage.has_more);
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
    [draftStatusFilter, taskAreaFilter, taskStatusFilter]
  );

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
      setGlobalError(
        err instanceof ApiError
          ? err
          : "Perubahan tersimpan, tetapi gagal menyegarkan daftar Area. Muat ulang untuk sinkronisasi."
      );
    } finally {
      setSyncing(false);
    }
  }, []);

  const handleRefreshCommitments = useCallback(async () => {
    setSyncing(true);
    try {
      const page = await api.listCommitments({ limit: 100 });
      setCommitments(page.items);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setGlobalError(
        err instanceof ApiError
          ? err
          : "Perubahan tersimpan, tetapi gagal menyegarkan daftar komitmen. Muat ulang untuk sinkronisasi."
      );
    } finally {
      setSyncing(false);
    }
  }, []);

  const handleDraftStatusFilterChange = useCallback(
    (nextStatus: TaskDraftStatus | "all") => {
      setDraftStatusFilter(nextStatus);
      void loadDrafts(nextStatus);
    },
    [loadDrafts]
  );

  const handleTaskAreaFilterChange = useCallback(
    (nextAreaId: string) => {
      setTaskAreaFilter(nextAreaId);
      void loadTasks({ areaId: nextAreaId });
    },
    [loadTasks]
  );

  const handleTaskStatusFilterChange = useCallback(
    (nextStatus: TaskStatus | "all") => {
      setTaskStatusFilter(nextStatus);
      void loadTasks({ status: nextStatus });
    },
    [loadTasks]
  );

  const handleLoadMoreDrafts = useCallback(async () => {
    if (!draftsHasMore || !draftsCursor) return;
    setLoadingMoreDrafts(true);
    try {
      const page = await api.listTaskDrafts({
        status: draftStatusFilter === "all" ? undefined : draftStatusFilter,
        limit: 50,
        cursor: draftsCursor
      });
      setDrafts((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setDraftsCursor(page.next_cursor);
      setDraftsHasMore(page.has_more);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setGlobalError(err instanceof ApiError ? err : "Gagal memuat halaman draft berikutnya.");
    } finally {
      setLoadingMoreDrafts(false);
    }
  }, [draftsHasMore, draftsCursor, draftStatusFilter]);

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

  const handleDraftUpserted = useCallback((draft: TaskDraft) => {
    setDrafts((prev) => {
      const idx = prev.findIndex((item) => item.id === draft.id);
      if (idx === -1) return [draft, ...prev];
      const next = [...prev];
      next[idx] = draft;
      return next;
    });
  }, []);

  const handleTaskStaged = useCallback(
    async (task: Task) => {
      setTasks((prev) => [task, ...prev.filter((item) => item.id !== task.id)]);
      await Promise.all([loadDrafts(), loadTasks()]);
    },
    [loadDrafts, loadTasks]
  );

  // 1. Unauthenticated -> Auth screen
  if (!authenticated || !account) {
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
            Memuat akun lokal, Area, rutinitas, dan daftar kegiatan dari server.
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
          setActiveSection("summary");
          void loadAllData(false);
        }}
        onLogout={() => void handleLogout()}
      />
    );
  }

  const activeAreas = areas.filter((a) => a.status === "active");
  const defaultArea = activeAreas.find((a) => a.is_default) ?? activeAreas[0] ?? null;
  const activeTimezone = availability?.timezone ?? account.timezone;

  // 4. Main M1 App Shell
  return (
    <AppShell
      activeSection={activeSection}
      onNavigate={setActiveSection}
      onQuickCreateDraft={() => setActiveSection("drafts")}
      account={account}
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

        {activeSection === "summary" && (
          <DashboardSummaryScreen
            account={account}
            areas={areas}
            availability={availability}
            commitments={commitments}
            drafts={drafts}
            tasks={tasks}
            tasksLoading={tasksLoading}
            onNavigate={setActiveSection}
            onQuickCreateDraft={() => setActiveSection("drafts")}
          />
        )}

        {activeSection === "drafts" && (
          <DraftsTasksScreen
            timezone={activeTimezone}
            areas={areas}
            drafts={drafts}
            draftsLoading={draftsLoading}
            draftsHasMore={draftsHasMore}
            loadingMoreDrafts={loadingMoreDrafts}
            draftStatusFilter={draftStatusFilter}
            onDraftStatusFilterChange={handleDraftStatusFilterChange}
            onLoadMoreDrafts={handleLoadMoreDrafts}
            onRefreshDrafts={() => loadDrafts()}
            onDraftUpserted={handleDraftUpserted}
            tasks={tasks}
            tasksLoading={tasksLoading}
            tasksHasMore={tasksHasMore}
            loadingMoreTasks={loadingMoreTasks}
            taskAreaFilter={taskAreaFilter}
            taskStatusFilter={taskStatusFilter}
            onTaskAreaFilterChange={handleTaskAreaFilterChange}
            onTaskStatusFilterChange={handleTaskStatusFilterChange}
            onLoadMoreTasks={handleLoadMoreTasks}
            onRefreshTasks={() => loadTasks()}
            onTaskStaged={handleTaskStaged}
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
            onAvailabilitySaved={(saved) => setAvailability(saved)}
            onCommitmentsChanged={handleRefreshCommitments}
          />
        )}

        {activeSection === "time" && (
          <TimeResolutionScreen
            accountTimezone={account.timezone}
            availability={availability}
            commitments={commitments}
          />
        )}
      </div>
    </AppShell>
  );
}
