import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  Account,
  ApplyPlanResponse,
  Availability,
  CalendarResponse,
  CalendarView,
  CaptureResponse,
  Commitment,
  Energy,
  PlanDraft,
  PlanRevision,
  SessionResponse,
  TagSummary,
  Task,
  TaskDraft,
  TaskDraftStatus,
  TaskStatus,
  TodayResponse
} from "@malamin/core";
import { api, ApiError, clearAuthToken, onSessionExpired } from "./api/client";
import { ThreeDotsWave } from "./components/AgentWorkingIndicator";
import { AppShell, type NavSection } from "./components/AppShell";
import type { CaptureConfirmation } from "./components/CaptureConfirmationCard";
import { DraftComposerModal } from "./components/DraftComposerModal";
import { AlertIcon, CloseIcon } from "./components/Icons";
import { PlanPreviewModal } from "./components/PlanPreviewModal";
import { ReplanModal } from "./components/ReplanModal";
import { Button, ErrorBanner, LoadingSkeleton, SuccessBanner } from "./components/ui";
import { useAssistantController } from "./hooks/useAssistantController";
import { useCaptureController, type CaptureCompletionOutcome } from "./hooks/useCaptureController";
import { AssistantScreen } from "./screens/AssistantScreen";
import { AuthScreen } from "./screens/AuthScreen";
import { CalendarScreen } from "./screens/CalendarScreen";
import {
  OnboardingWizard,
  type OnboardingProgressState
} from "./screens/OnboardingWizard";
import { ScheduleChangeDetailScreen } from "./screens/ScheduleChangeDetailScreen";
import { SettingsScreen, type SettingsTab } from "./screens/SettingsScreen";
import { TasksScreen } from "./screens/TasksScreen";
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
  const [accountExists, setAccountExists] = useState<boolean | null>(null);
  const sessionProbeDone = useRef(false);
  const [sessionProbePending, setSessionProbePending] = useState(true);

  const [bootstrapping, setBootstrapping] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [globalError, setGlobalError] = useState<ApiError | string | null>(null);
  const [globalSuccess, setGlobalSuccess] = useState<string | null>(null);

  const [account, setAccount] = useState<Account | null>(null);
  const [tags, setTags] = useState<TagSummary[]>([]);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [activeRevision, setActiveRevision] = useState<PlanRevision | null>(null);

  // Today view state
  const [todayData, setTodayData] = useState<TodayResponse | null>(null);
  const [todayLoading, setTodayLoading] = useState(false);
  const [todayError, setTodayError] = useState<ApiError | string | null>(null);

  // Calendar view state (mobile < 1024px defaults to daily agenda view)
  const [calendarView, setCalendarView] = useState<CalendarView>(() =>
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 1023px)").matches
      ? "day"
      : "week"
  );
  const [calendarAnchorDate, setCalendarAnchorDate] = useState<string>(() =>
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 1023px)").matches
      ? getLocalDateKeyInZone(new Date().toISOString(), "Asia/Jakarta")
      : getMondayIsoDateInZone(new Date(), "Asia/Jakarta")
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
  const [preparingCapturePlan, setPreparingCapturePlan] = useState(false);
  const [capturePlanError, setCapturePlanError] = useState<ApiError | string | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [allTasks, setAllTasks] = useState<Task[]>([]);
  const [tasksCursor, setTasksCursor] = useState<string | null>(null);
  const [tasksHasMore, setTasksHasMore] = useState(false);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [loadingMoreTasks, setLoadingMoreTasks] = useState(false);
  const [taskTagFilter, setTaskTagFilter] = useState<string>("all");
  const [taskStatusFilter, setTaskStatusFilter] = useState<TaskStatus | "all">("all");

  // Navigation & Modals
  const [activeSection, setActiveSection] = useState<NavSection>("today");
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("routine");
  const [assistantDetailProposalId, setAssistantDetailProposalId] = useState<string | null>(null);
  const activeSectionRef = useRef<NavSection>(activeSection);
  activeSectionRef.current = activeSection;
  const isCaptureBackgroundSuccessRef = useRef(false);
  const captureResetRef = useRef<(() => void) | null>(null);
  const autoOpenedCaptureDraftRef = useRef<string | null>(null);
  const assistantResetRef = useRef<(() => void) | null>(null);
  const assistantLoadedOnceRef = useRef(false);
  const [backgroundCaptureNotice, setBackgroundCaptureNotice] = useState<
    Exclude<CaptureCompletionOutcome, { kind: "draft_created" }> | null
  >(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerInitialDeadline, setComposerInitialDeadline] = useState("");
  const [planPreviewTask, setPlanPreviewTask] = useState<Task | null>(null);
  const [replanDraft, setReplanDraft] = useState<PlanDraft | null>(null);
  const [replanOpen, setReplanOpen] = useState(false);
  const [planPreviewInitialSteps, setPlanPreviewInitialSteps] = useState<
    Array<{
      title: string;
      estimated_minutes: number;
      order: number;
      energy_requirement: Energy;
    }> | null
  >(null);

  const [onboardingProgress, setOnboardingProgress] = useState<OnboardingProgressState>({
    step: 0,
    routineSkipped: false,
    mobileSkipped: false
  });
  const [restartingOnboarding, setRestartingOnboarding] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<ApiError | string | null>(null);
  const todayRequestRef = useRef(0);
  const calendarRequestRef = useRef(0);
  const draftsRequestRef = useRef(0);
  const tasksRequestRef = useRef(0);
  const taskPagesRequestRef = useRef(0);
  const syncRequestRef = useRef(0);

  const activeTimezone = availability?.timezone ?? account?.timezone ?? "Asia/Jakarta";

  const calendarRange = useMemo(
    () => buildCalendarRange(calendarAnchorDate, calendarView, activeTimezone),
    [calendarAnchorDate, calendarView, activeTimezone]
  );

  const mergedAvailableTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of tags) {
      counts.set(item.tag, item.count);
    }
    for (const task of allTasks) {
      for (const tag of task.tags) {
        if (!counts.has(tag)) counts.set(tag, 1);
      }
    }
    for (const draft of drafts) {
      for (const tag of draft.tags) {
        if (!counts.has(tag)) counts.set(tag, 1);
      }
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
  }, [tags, allTasks, drafts]);

  const invalidatePendingLoads = useCallback(() => {
    todayRequestRef.current += 1;
    calendarRequestRef.current += 1;
    draftsRequestRef.current += 1;
    tasksRequestRef.current += 1;
    taskPagesRequestRef.current += 1;
    syncRequestRef.current += 1;
    setTodayLoading(false);
    setCalendarLoading(false);
    setDraftsLoading(false);
    setTasksLoading(false);
    setLoadingMoreTasks(false);
    setBootstrapping(false);
    setSyncing(false);
  }, []);

  const resetClientState = useCallback(() => {
    setAuthenticated(false);
    setAccount(null);
    setTags([]);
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
    setAllTasks([]);
    setTasksCursor(null);
    setTasksHasMore(false);
    setTaskTagFilter("all");
    setTaskStatusFilter("all");
    setLogoutError(null);
    setGlobalError(null);
    setGlobalSuccess(null);
    isCaptureBackgroundSuccessRef.current = false;
    setBackgroundCaptureNotice(null);
    captureResetRef.current?.();
    assistantResetRef.current?.();
    assistantLoadedOnceRef.current = false;
    activeSectionRef.current = "today";
    setActiveSection("today");
    setSettingsTab("routine");
    setAssistantDetailProposalId(null);
    setComposerOpen(false);
    setPlanPreviewTask(null);
    setPlanPreviewInitialSteps(null);
    setReplanOpen(false);
    setReplanDraft(null);
    setOnboardingProgress({ step: 0, routineSkipped: false, mobileSkipped: false });
    invalidatePendingLoads();
  }, [invalidatePendingLoads]);
  useEffect(() => {
    onSessionExpired((err) => {
      resetClientState();
      setSessionExpiredNotice(err);
    });
    return () => onSessionExpired(null);
  }, [resetClientState]);

  const loadToday = useCallback(async (tz: string) => {
    const requestId = ++todayRequestRef.current;
    setTodayLoading(true);
    setTodayError(null);
    try {
      const data = await api.getToday(tz);
      if (requestId !== todayRequestRef.current) return;
      setTodayData(data);
    } catch (err) {
      if (requestId !== todayRequestRef.current) return;
      if (err instanceof ApiError && err.status === 401) return;
      setTodayError(err instanceof ApiError ? err : "Gagal memuat ringkasan Hari Ini.");
    } finally {
      if (requestId === todayRequestRef.current) {
        setTodayLoading(false);
      }
    }
  }, []);

  const loadCalendar = useCallback(
    async (range: { startAtUtc: string; endAtUtc: string }, view: CalendarView, tz: string) => {
      const requestId = ++calendarRequestRef.current;
      setCalendarLoading(true);
      setCalendarError(null);
      try {
        const data = await api.getCalendar({
          start_at: range.startAtUtc,
          end_at: range.endAtUtc,
          timezone: tz,
          view
        });
        if (requestId !== calendarRequestRef.current) return;
        setCalendarData(data);
      } catch (err) {
        if (requestId !== calendarRequestRef.current) return;
        if (err instanceof ApiError && err.status === 401) return;
        setCalendarError(err instanceof ApiError ? err : "Gagal memuat data Kalender.");
      } finally {
        if (requestId === calendarRequestRef.current) {
          setCalendarLoading(false);
        }
      }
    },
    []
  );

  const loadDrafts = useCallback(
    async (statusOverride?: TaskDraftStatus | "all") => {
      const requestId = ++draftsRequestRef.current;
      const activeStatus = statusOverride ?? draftStatusFilter;
      setDraftsLoading(true);
      try {
        const page = await api.listTaskDrafts({
          status: activeStatus === "all" ? undefined : activeStatus,
          limit: 50
        });
        if (requestId !== draftsRequestRef.current) return;
        setDrafts(page.items);
      } catch (err) {
        if (requestId !== draftsRequestRef.current) return;
        if (err instanceof ApiError && err.status === 401) return;
        setGlobalError(err instanceof ApiError ? err : "Gagal memuat daftar draft kegiatan.");
      } finally {
        if (requestId === draftsRequestRef.current) {
          setDraftsLoading(false);
        }
      }
    },
    [draftStatusFilter]
  );

  const loadTasks = useCallback(
    async (overrides?: { tag?: string; status?: TaskStatus | "all" }) => {
      const requestId = ++tasksRequestRef.current;
      taskPagesRequestRef.current += 1;
      const activeTag = overrides?.tag ?? taskTagFilter;
      const activeStatus = overrides?.status ?? taskStatusFilter;
      setLoadingMoreTasks(false);
      setTasksLoading(true);
      try {
        const page = await api.listTasks({
          tag: activeTag === "all" ? undefined : activeTag,
          status: activeStatus === "all" ? undefined : activeStatus,
          sort: "schedule",
          limit: 50
        });
        if (requestId !== tasksRequestRef.current) return;
        setTasks(page.items);
        setTasksCursor(page.next_cursor);
        setTasksHasMore(page.has_more);
      } catch (err) {
        if (requestId !== tasksRequestRef.current) return;
        if (err instanceof ApiError && err.status === 401) return;
        setGlobalError(err instanceof ApiError ? err : "Gagal memuat daftar kegiatan.");
      } finally {
        if (requestId === tasksRequestRef.current) {
          setTasksLoading(false);
        }
      }
    },
    [taskTagFilter, taskStatusFilter]
  );

  const refreshThreeCanvases = useCallback(
    async (
      tzOverride?: string,
      options?: { draftStatus?: TaskDraftStatus | "all" }
    ) => {
      const syncRequestId = ++syncRequestRef.current;
      const todayRequestId = ++todayRequestRef.current;
      const calendarRequestId = ++calendarRequestRef.current;
      const tasksRequestId = ++tasksRequestRef.current;
      const draftsRequestId = ++draftsRequestRef.current;
      taskPagesRequestRef.current += 1;
      const isCurrent = () => syncRequestRef.current === syncRequestId;
      const tz = tzOverride ?? activeTimezone;
      const effectiveDraftStatus = options?.draftStatus ?? draftStatusFilter;
      const range = buildCalendarRange(calendarAnchorDate, calendarView, tz);
      setTodayLoading(false);
      setCalendarLoading(false);
      setTasksLoading(false);
      setDraftsLoading(false);
      setLoadingMoreTasks(false);
      setSyncing(true);
      try {
        const [todayRes, calendarRes, tasksPage, allTasksPage, draftsPage, revisionsPage, tagsRes] =
          await Promise.all([
            api.getToday(tz),
            api.getCalendar({
              start_at: range.startAtUtc,
              end_at: range.endAtUtc,
              timezone: tz,
              view: calendarView
            }),
            api.listTasks({
              tag: taskTagFilter === "all" ? undefined : taskTagFilter,
              status: taskStatusFilter === "all" ? undefined : taskStatusFilter,
              sort: "schedule",
              limit: 50
            }),
            api.listTasks({ sort: "schedule", limit: 100 }),
            api.listTaskDrafts({
              status: effectiveDraftStatus === "all" ? undefined : effectiveDraftStatus,
              limit: 50
            }),
            api.listPlanRevisions({ status: "active", limit: 1 }),
            api.listTags()
          ]);
        if (!isCurrent()) return;
        if (todayRequestRef.current === todayRequestId) {
          setTodayData(todayRes);
          setTodayError(null);
        }
        if (calendarRequestRef.current === calendarRequestId) {
          setCalendarData(calendarRes);
          setCalendarError(null);
        }
        if (tasksRequestRef.current === tasksRequestId) {
          setTasks(tasksPage.items);
          setAllTasks(allTasksPage.items);
          setTasksCursor(tasksPage.next_cursor);
          setTasksHasMore(tasksPage.has_more);
        }
        if (draftsRequestRef.current === draftsRequestId) {
          setDrafts(draftsPage.items);
        }
        setActiveRevision(revisionsPage.items[0] ?? null);
        setTags(tagsRes.items);
        return todayRes;
      } catch (err) {
        if (!isCurrent()) return;
        if (err instanceof ApiError && err.status === 401) return;
        setGlobalError(
          err instanceof ApiError ? err : "Gagal menyinkronkan data dari server lokal."
        );
      } finally {
        if (isCurrent()) {
          setSyncing(false);
        }
      }
    },
    [
      activeTimezone,
      calendarAnchorDate,
      calendarView,
      taskTagFilter,
      taskStatusFilter,
      draftStatusFilter
    ]
  );

  const loadAllData = useCallback(
    async (isInitial: boolean) => {
      const syncRequestId = ++syncRequestRef.current;
      const todayRequestId = ++todayRequestRef.current;
      const calendarRequestId = ++calendarRequestRef.current;
      const tasksRequestId = ++tasksRequestRef.current;
      const draftsRequestId = ++draftsRequestRef.current;
      taskPagesRequestRef.current += 1;
      const isCurrent = () =>
        syncRequestRef.current === syncRequestId &&
        todayRequestRef.current === todayRequestId &&
        calendarRequestRef.current === calendarRequestId &&
        tasksRequestRef.current === tasksRequestId &&
        draftsRequestRef.current === draftsRequestId;
      if (isInitial) {
        setBootstrapping(true);
      } else {
        setSyncing(true);
      }
      setTodayLoading(false);
      setCalendarLoading(false);
      setTasksLoading(false);
      setDraftsLoading(false);
      setLoadingMoreTasks(false);
      setGlobalError(null);

      try {
        const [bootstrap, tagsRes, commitmentsPage, draftsPage, tasksPage, allTasksPage, revisionsPage] =
          await Promise.all([
            api.getBootstrap(),
            api.listTags(),
            api.listCommitments({ limit: 100 }),
            api.listTaskDrafts({
              status: draftStatusFilter === "all" ? undefined : draftStatusFilter,
              limit: 50
            }),
            api.listTasks({
              tag: taskTagFilter === "all" ? undefined : taskTagFilter,
              status: taskStatusFilter === "all" ? undefined : taskStatusFilter,
              sort: "schedule",
              limit: 50
            }),
            api.listTasks({ sort: "schedule", limit: 100 }),
            api.listPlanRevisions({ status: "active", limit: 1 })
          ]);
        if (!isCurrent()) return;

        const resolvedTz = bootstrap.availability?.timezone ?? bootstrap.account.timezone;
        const initialAnchor =
          calendarView === "week"
            ? getMondayIsoDateInZone(new Date(), resolvedTz)
            : getLocalDateKeyInZone(new Date().toISOString(), resolvedTz);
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
        if (!isCurrent()) return;

        if (isInitial) {
          setCalendarAnchorDate(initialAnchor);
        }
        setAccount(bootstrap.account);
        setTags(tagsRes.items);
        setAvailability(bootstrap.availability);
        setCommitments(
          commitmentsPage.items.length > 0 ? commitmentsPage.items : bootstrap.commitments
        );
        setDrafts(draftsPage.items);
        setTasks(tasksPage.items);
        setAllTasks(allTasksPage.items);
        setTasksCursor(tasksPage.next_cursor);
        setTasksHasMore(tasksPage.has_more);
        setActiveRevision(revisionsPage.items[0] ?? null);
        setTodayData(todayRes);
        setTodayError(null);
        setCalendarData(calendarRes);
        setCalendarError(null);
      } catch (err) {
        if (!isCurrent()) return;
        if (err instanceof ApiError && err.status === 401) return;
        setGlobalError(
          err instanceof ApiError ? err : "Gagal memuat data awal dari server lokal."
        );
      } finally {
        if (syncRequestRef.current === syncRequestId) {
          setBootstrapping(false);
          setSyncing(false);
        }
      }
    },
    [draftStatusFilter, taskTagFilter, taskStatusFilter, calendarAnchorDate, calendarView]
  );

  // Restore the HttpOnly-cookie session after a reload instead of forcing the PIN again.
  useEffect(() => {
    if (sessionProbeDone.current) return;
    sessionProbeDone.current = true;
    void (async () => {
      try {
        const bootstrap = await api.getBootstrap(undefined, { silentAuth: true });
        setSessionExpiredNotice(null);
        setAccountExists(true);
        setAuthenticated(true);
        setAccount(bootstrap.account);
        void loadAllData(true);
      } catch {
        // No usable session cookie: probe whether first-run wizard applies.
        try {
          const status = await api.getAuthStatus();
          setAccountExists(status.account_exists);
        } catch {
          setAccountExists(true);
        }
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
      setAccountExists(true);
      setAuthenticated(true);
      setAccount(session.account);
      void loadAllData(true);
    },
    [loadAllData]
  );

  const handleLogout = useCallback(async () => {
    if (loggingOut) return;
    setLogoutError(null);
    setLoggingOut(true);
    try {
      await api.logout();
      clearAuthToken();
      resetClientState();
      setSessionExpiredNotice(null);
    } catch {
      setLogoutError("Gagal keluar. Sesi server masih aktif; coba lagi.");
    } finally {
      setLoggingOut(false);
    }
  }, [loggingOut, resetClientState]);

  const handleAccountReset = useCallback(() => {
    clearAuthToken();
    resetClientState();
    setSessionExpiredNotice(null);
    setAccountExists(false);
  }, [resetClientState]);

  const handleRestartOnboarding = useCallback(async () => {
    if (!account) return;
    setRestartingOnboarding(true);
    setGlobalError(null);
    try {
      const updated = await api.restartOnboarding(account.version);
      setAccount(updated);
      setOnboardingProgress({ step: 0, routineSkipped: false, mobileSkipped: false });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setGlobalError(
        err instanceof ApiError ? err : "Gagal membuka ulang pengaturan awal."
      );
    } finally {
      setRestartingOnboarding(false);
    }
  }, [account]);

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
    const requestId = ++taskPagesRequestRef.current;
    setLoadingMoreTasks(true);
    try {
      const page = await api.listTasks({
        tag: taskTagFilter === "all" ? undefined : taskTagFilter,
        status: taskStatusFilter === "all" ? undefined : taskStatusFilter,
        sort: "schedule",
        limit: 50,
        cursor: tasksCursor
      });
      if (requestId !== taskPagesRequestRef.current) return;
      setTasks((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setTasksCursor(page.next_cursor);
      setTasksHasMore(page.has_more);
    } catch (err) {
      if (requestId !== taskPagesRequestRef.current) return;
      if (err instanceof ApiError && err.status === 401) return;
      setGlobalError(err instanceof ApiError ? err : "Gagal memuat halaman kegiatan berikutnya.");
    } finally {
      if (requestId === taskPagesRequestRef.current) {
        setLoadingMoreTasks(false);
      }
    }
  }, [tasksHasMore, tasksCursor, taskTagFilter, taskStatusFilter]);

  const handleCaptureDraftCreated = useCallback(
    async (response: CaptureResponse) => {
      if (!response.draft) return;
      const createdDraft = response.draft;
      isCaptureBackgroundSuccessRef.current = false;
      setGlobalSuccess(null);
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
        providerErrorMessage: response.provider_error?.message ?? null,
        proposal: response.proposal ?? null,
        appliedCommitment: response.applied_commitment ?? null,
        expectedContextVersion: response.expected_context_version ?? null,
        explanation: response.explanation ?? null
      });
      setCapturePlanError(null);
      await refreshThreeCanvases(undefined, { draftStatus: "all" });
    },
    [refreshThreeCanvases]
  );

  const handleCaptureSettled = useCallback((outcome: CaptureCompletionOutcome) => {
    if (activeSectionRef.current === "today") return;
    if (outcome.kind === "draft_created") {
      if (outcome.response.draft) {
        isCaptureBackgroundSuccessRef.current = true;
        setGlobalSuccess(
          `Draft “${outcome.response.draft.title}” siap ditinjau di Hari Ini.`
        );
      }
      return;
    }
    setBackgroundCaptureNotice(outcome);
  }, []);

  const captureController = useCaptureController({
    timezone: activeTimezone,
    onDraftCreated: handleCaptureDraftCreated,
    onSettled: handleCaptureSettled
  });
  captureResetRef.current = captureController.reset;

  const assistantController = useAssistantController({
    timezone: activeTimezone,
    onProposalApproved: async () => {
      await loadAllData(false);
      isCaptureBackgroundSuccessRef.current = false;
      setGlobalSuccess("Perubahan disetujui dan diterapkan.");
    },
    onProposalsAutoApplied: async () => {
      await loadAllData(false);
      isCaptureBackgroundSuccessRef.current = false;
      setGlobalSuccess("Perubahan aman diterapkan otomatis. Gunakan Undo pada kartu Asisten untuk membatalkannya.");
    },
    onProposalUndone: async () => {
      await loadAllData(false);
      setGlobalSuccess("Perubahan Asisten berhasil dibatalkan.");
    }
  });
  assistantResetRef.current = assistantController.reset;

  const assistantDetailProposal = assistantDetailProposalId
    ? assistantController.proposals.find((p) => p.id === assistantDetailProposalId) ?? null
    : null;

  useEffect(() => {
    if (!authenticated || !account?.onboarding_completed || bootstrapping) return;
    if (!assistantLoadedOnceRef.current) {
      assistantLoadedOnceRef.current = true;
      void assistantController.loadSessions();
    }
  }, [
    authenticated,
    account?.onboarding_completed,
    bootstrapping,
    activeSection,
    assistantController.loadSessions
  ]);

  useEffect(() => {
    if (captureController.submitting) {
      setBackgroundCaptureNotice(null);
      if (isCaptureBackgroundSuccessRef.current) {
        isCaptureBackgroundSuccessRef.current = false;
        setGlobalSuccess(null);
      }
    }
  }, [captureController.submitting]);

  const handleNavigate = useCallback((nextSection: NavSection) => {
    activeSectionRef.current = nextSection;
    setActiveSection(nextSection);
    if (nextSection === "today") {
      setBackgroundCaptureNotice(null);
      if (isCaptureBackgroundSuccessRef.current) {
        isCaptureBackgroundSuccessRef.current = false;
        setGlobalSuccess(null);
      }
    }
  }, []);

  const handleOpenSettings = useCallback(
    (tab: SettingsTab = "routine") => {
      setSettingsTab(tab);
      handleNavigate("settings");
    },
    [handleNavigate]
  );
  const handleOpenAssistantSession = useCallback(
    async (sessionId: string) => {
      handleNavigate("assistant");
      await assistantController.selectSession(sessionId);
    },
    [assistantController, handleNavigate]
  );

  // Agent-first entry points (Rencanakan/Jadwalkan/Atur ulang dengan AI):
  // jump straight to the Assistant, start a fresh session, and prefill the
  // composer WITHOUT sending — the user completes the details and presses Kirim.
  const handleAskAssistant = useCallback(
    (prompt: string) => {
      setAssistantDetailProposalId(null);
      handleNavigate("assistant");
      void assistantController.prefillComposer?.(prompt);
    },
    [handleNavigate, assistantController.prefillComposer]
  );

  const handleOpenCaptureDraft = useCallback(() => {
    activeSectionRef.current = "tasks";
    setActiveSection("tasks");
  }, []);

  const handlePrepareCapturePlan = useCallback(async () => {
    if (!captureConfirmation || preparingCapturePlan) return;
    setPreparingCapturePlan(true);
    setCapturePlanError(null);
    const capturedSteps = captureConfirmation.proposal?.steps.map((step) => ({
      title: step.title,
      estimated_minutes: step.estimated_minutes,
      order: step.order,
      energy_requirement: step.energy_requirement
    })) ?? null;
    try {
      const task = await api.stageTaskDraft(
        captureConfirmation.draft.id,
        captureConfirmation.draft.version
      );
      setTasks((prev) => {
        const filtered = prev.filter((item) => item.id !== task.id);
        return [task, ...filtered];
      });
      setAllTasks((prev) => {
        const filtered = prev.filter((item) => item.id !== task.id);
        return [task, ...filtered];
      });
      if (!captureConfirmation.appliedCommitment) {
        setCaptureConfirmation(null);
      }
      const today = await refreshThreeCanvases();
      if (today && captureConfirmation.appliedCommitment) {
        setCaptureConfirmation((current) =>
          current
            ? { ...current, expectedContextVersion: today.context_version }
            : current
        );
      }
      setPlanPreviewInitialSteps(capturedSteps);
      setPlanPreviewTask(task);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setCapturePlanError(
        err instanceof ApiError ? err : "Gagal menyiapkan rencana. Muat ulang draft lalu coba lagi."
      );
    } finally {
      setPreparingCapturePlan(false);
    }
  }, [captureConfirmation, preparingCapturePlan, refreshThreeCanvases]);

  useEffect(() => {
    const draftId = captureConfirmation?.appliedCommitment
      ? captureConfirmation.draft.id
      : null;
    if (!draftId || autoOpenedCaptureDraftRef.current === draftId) return;
    autoOpenedCaptureDraftRef.current = draftId;
    void handlePrepareCapturePlan();
  }, [captureConfirmation, handlePrepareCapturePlan]);


  const handleOpenComposer = useCallback((initialDeadline = "") => {
    setComposerInitialDeadline(initialDeadline);
    setComposerOpen(true);
  }, []);

  const handlePlanApplied = useCallback(
    async (result: ApplyPlanResponse) => {
      setActiveRevision(result.revision);
      isCaptureBackgroundSuccessRef.current = false;
      setGlobalSuccess(
        `Rencana Rev #${result.revision.revision_number} disetujui dan diterapkan (${result.revision.sessions.length} sesi).`
      );
      setReplanDraft(null);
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
    if (accountExists === false) {
      return (
        <OnboardingWizard
          account={null}
          accountExists={false}
          availability={null}
          progress={onboardingProgress}
          onProgressChange={setOnboardingProgress}
          onAvailabilitySaved={(saved) => setAvailability(saved)}
          onCompleted={(updatedAccount) => {
            setAccount(updatedAccount);
            setAuthenticated(true);
            setAccountExists(true);
            handleNavigate("today");
            void loadAllData(false);
          }}
          onRegistered={(session) => {
            setSessionExpiredNotice(null);
            setAccountExists(true);
            setAuthenticated(true);
            setAccount(session.account);
          }}
          onLogout={() => void handleLogout()}
          logoutError={logoutError}
          loggingOut={loggingOut}
          onRetryLogout={() => void handleLogout()}
          onDismissLogoutError={() => setLogoutError(null)}
        />
      );
    }
    return (
      <AuthScreen
        sessionExpiredNotice={sessionExpiredNotice}
        onAuthenticated={handleAuthenticated}
        onFirstRun={() => setAccountExists(false)}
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
            Memuat akun lokal, rutinitas, jadwal aktif, dan daftar kegiatan dari server.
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
        accountExists
        availability={availability}
        progress={onboardingProgress}
        onProgressChange={setOnboardingProgress}
        onAvailabilitySaved={(saved) => setAvailability(saved)}
        onCompleted={(updatedAccount) => {
          setAccount(updatedAccount);
          handleNavigate("today");
          void loadAllData(false);
        }}
        onLogout={() => void handleLogout()}
        logoutError={logoutError}
        loggingOut={loggingOut}
        onRetryLogout={() => void handleLogout()}
        onDismissLogoutError={() => setLogoutError(null)}
      />
    );
  }

  // 4. Main App Shell (5 tabs: Hari Ini, Kalender, Tugas, Asisten, Pengaturan)
  return (
    <>
      <AppShell
        activeSection={activeSection}
        onNavigate={handleNavigate}
        onQuickCreateActivity={() => handleOpenComposer("")}
        account={account}
        activeTimezone={activeTimezone}
        syncing={syncing}
        onRefresh={() => {
          if (activeSection === "today") captureController.recoverStaleState?.();
          void loadAllData(false);
        }}
        onLogout={() => void handleLogout()}
        loggingOut={loggingOut}
        wide={activeSection === "calendar" && calendarView === "week"}
      >
        <div className="space-y-5">
          <ErrorBanner
            error={logoutError}
            onRetry={() => void handleLogout()}
            onDismiss={() => setLogoutError(null)}
            retryLabel="Coba Keluar Lagi"
          />
          <ErrorBanner
            error={globalError}
            onRetry={() => void loadAllData(false)}
            onDismiss={() => setGlobalError(null)}
          />
          {!(activeSection === "today" && captureConfirmation) && (
            <SuccessBanner
              message={globalSuccess}
              onDismiss={() => {
                isCaptureBackgroundSuccessRef.current = false;
                setGlobalSuccess(null);
              }}
            />
          )}

          {captureController.submitting && activeSection !== "today" && (
            <div
              role="status"
              aria-live="polite"
              data-testid="background-capture-indicator"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary-soft/40 px-4 py-2.5 text-xs text-ink"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:animate-none" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary" />
                </span>
                <span className="font-semibold break-words">
                  MalamIn sedang menyusun draft…
                  {captureController.activity?.label ? ` · ${captureController.activity.label}` : ""}
                </span>
                <ThreeDotsWave className="shrink-0" />
              </div>
              <Button variant="secondary" size="sm" onClick={() => handleNavigate("today")}>
                Lihat
              </Button>
            </div>
          )}

          {assistantController.sending && activeSection !== "assistant" && (
            <div
              role="status"
              aria-live="polite"
              data-testid="background-assistant-indicator"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary-soft/40 px-4 py-2.5 text-xs text-ink"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:animate-none" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary" />
                </span>
                <span className="font-semibold break-words">
                  Asisten sedang menyiapkan saran…
                  {assistantController.activity?.label
                    ? ` · ${assistantController.activity.label}`
                    : ""}
                </span>
                <ThreeDotsWave className="shrink-0" />
              </div>
              <Button variant="secondary" size="sm" onClick={() => handleNavigate("assistant")}>
                Lihat
              </Button>
            </div>
          )}

          {backgroundCaptureNotice && activeSection !== "today" && (
            <div
              role={backgroundCaptureNotice.kind === "error" ? "alert" : "status"}
              aria-live="polite"
              data-testid="background-capture-notice"
              className={
                backgroundCaptureNotice.kind === "error"
                  ? "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger bg-danger-soft px-4 py-3 text-ink-danger"
                  : "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning bg-warning-soft px-4 py-3 text-ink-amber"
              }
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertIcon
                  size={18}
                  className={`mt-0.5 shrink-0 ${
                    backgroundCaptureNotice.kind === "error" ? "text-danger" : "text-ink-amber"
                  }`}
                />
                <p className="text-sm font-medium leading-5 text-ink break-words">
                  {backgroundCaptureNotice.kind === "error"
                    ? backgroundCaptureNotice.error instanceof ApiError
                      ? backgroundCaptureNotice.error.message
                      : backgroundCaptureNotice.error
                    : backgroundCaptureNotice.kind === "needs_clarification"
                      ? "Tangkapan kegiatan butuh klarifikasi singkat di Hari Ini."
                      : "Permintaan berada di luar cakupan MalamIn. Lihat detail di Hari Ini."}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button variant="secondary" size="sm" onClick={() => handleNavigate("today")}>
                  Buka
                </Button>
                <button
                  type="button"
                  onClick={() => setBackgroundCaptureNotice(null)}
                  aria-label="Tutup pemberitahuan tangkapan"
                  className={`rounded-lg p-1 cursor-pointer hover:bg-surface/60 ${
                    backgroundCaptureNotice.kind === "error" ? "text-ink-danger" : "text-ink-amber"
                  }`}
                >
                  <CloseIcon size={16} />
                </button>
              </div>
            </div>
          )}

          {activeSection === "today" && (
            <TodayScreen
              today={todayData}
              loading={todayLoading}
              error={todayError}
              tasks={allTasks}
              hasAvailability={availability !== null}
              onRetry={() => {
                captureController.recoverStaleState?.();
                void loadToday(activeTimezone);
              }}
              onNavigate={handleNavigate}
              onQuickCreateActivity={() => handleOpenComposer("")}
              captureController={captureController}
              onOpenPlanPreview={(task) => {
                setPlanPreviewInitialSteps(null);
                setPlanPreviewTask(task);
              }}
              captureConfirmation={captureConfirmation}
              onDismissCaptureConfirmation={() => {
                setCaptureConfirmation(null);
                setCapturePlanError(null);
              }}
              onOpenCaptureDraft={handleOpenCaptureDraft}
              onPrepareCapturePlan={() => void handlePrepareCapturePlan()}
              onOpenSettings={() => handleOpenSettings("ai")}
              onOpenRoutineSettings={() => handleOpenSettings("routine")}
              preparingCapturePlan={preparingCapturePlan}
              capturePlanError={capturePlanError}
              onLifecycleChanged={async () => {
                await refreshThreeCanvases();
              }}
              onOpenReplan={() => setReplanOpen(true)}
              onOpenAssistantSession={handleOpenAssistantSession}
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
              tasks={allTasks}
              commitments={commitments}
              commitmentsLoading={syncing && commitments.length === 0}
              onCommitmentsChanged={handleRefreshCommitments}
              onViewChange={handleCalendarViewChange}
              onShiftRange={(delta) =>
                setCalendarAnchorDate((prev) => shiftIsoDate(prev, delta))
              }
              onJumpToday={handleCalendarJumpToday}
              onRetry={() => void loadCalendar(calendarRange, calendarView, activeTimezone)}
              onCreateAtSlot={(slot) => handleOpenComposer(slot)}
              onOpenPlanPreview={(task) => {
                setPlanPreviewInitialSteps(null);
                setPlanPreviewTask(task);
              }}
              availability={availability}
              onScheduleWithAi={(prefill) =>
                handleAskAssistant(
                  prefill ?? "Jadwalkan kegiatan — ceritakan kegiatan dan waktu yang diinginkan."
                )
              }
              onAskAssistant={handleAskAssistant}
            />
          )}

          {activeSection === "tasks" && (
            <TasksScreen
              timezone={activeTimezone}
              availableTags={mergedAvailableTags}
              tasks={tasks}
              tasksLoading={tasksLoading}
              tasksHasMore={tasksHasMore}
              loadingMoreTasks={loadingMoreTasks}
              taskTagFilter={taskTagFilter}
              taskStatusFilter={taskStatusFilter}
              onTaskTagFilterChange={(nextTag) => {
                setTaskTagFilter(nextTag);
                void loadTasks({ tag: nextTag });
              }}
              onTaskStatusFilterChange={(nextStatus) => {
                setTaskStatusFilter(nextStatus);
                void loadTasks({ status: nextStatus });
              }}
              onLoadMoreTasks={handleLoadMoreTasks}
              onRefreshTasks={async () => {
                await refreshThreeCanvases();
              }}
              drafts={drafts}
              draftsLoading={draftsLoading}
              draftStatusFilter={draftStatusFilter}
              onDraftStatusFilterChange={(nextStatus) => {
                setDraftStatusFilter(nextStatus);
                void loadDrafts(nextStatus);
              }}
              selectedDraftId={selectedDraftId}
              onSelectDraft={setSelectedDraftId}
              onDraftMutated={async () => {
                await refreshThreeCanvases();
              }}
              onTaskStaged={async () => {
                await refreshThreeCanvases();
              }}
              activeRevision={activeRevision}
              onOpenComposer={() => handleOpenComposer("")}
              onOpenPlanPreview={(task) => {
                setPlanPreviewInitialSteps(null);
                setPlanPreviewTask(task);
              }}
              onPlanWithAi={(prefill) =>
                handleAskAssistant(
                  prefill ??
                    "Rencanakan kegiatan baruku — ceritakan kegiatan, tenggat, dan persiapan yang dibutuhkan."
                )
              }
              onStartFocus={async (taskId) => {
                try {
                  await api.startFocusSession({
                    task_id: taskId,
                    preparation_step_id: null,
                    plan_session_id: null,
                    notes: ""
                  });
                } catch {
                  // Sesi fokus lain mungkin sudah aktif — panel di Hari Ini menunjukkannya.
                }
                setActiveSection("today");
                await loadAllData(false);
              }}
            />
          )}

          {activeSection === "assistant" &&
            (assistantDetailProposal ? (
              <ScheduleChangeDetailScreen
                proposal={assistantDetailProposal}
                deciding={assistantController.decidingProposalId === assistantDetailProposal.id}
                revising={assistantController.revisingProposalId === assistantDetailProposal.id}
                error={assistantController.error}
                onClearError={assistantController.clearError}
                onBack={() => setAssistantDetailProposalId(null)}
                onApprove={(p) => assistantController.approveProposal(p)}
                onReject={(p) => assistantController.rejectProposal(p)}
                onRevise={async (proposalId, proposalHash, overrides) => {
                  const revised = await assistantController.reviseProposal(
                    proposalId,
                    proposalHash,
                    overrides
                  );
                  if (revised) {
                    setAssistantDetailProposalId(revised.id);
                  }
                  return revised;
                }}
              />
            ) : (
              <AssistantScreen
                controller={assistantController}
                onOpenAiSettings={() => handleOpenSettings("ai")}
                onOpenProposalDetail={(proposal) => setAssistantDetailProposalId(proposal.id)}
              />
            ))}

          {activeSection === "settings" && (
            <SettingsScreen
              account={account}
              availability={availability}
              activeTab={settingsTab}
              onTabChange={setSettingsTab}
              onAvailabilitySaved={(saved) => {
                setAvailability(saved);
                void refreshThreeCanvases(saved.timezone);
              }}
              onCommitmentsChanged={handleRefreshCommitments}
              onRestartOnboarding={() => void handleRestartOnboarding()}
              restartingOnboarding={restartingOnboarding}
              onLogout={() => void handleLogout()}
              loggingOut={loggingOut}
              onAccountReset={handleAccountReset}
            />
          )}
        </div>
      </AppShell>

      <DraftComposerModal
        open={composerOpen}
        timezone={activeTimezone}
        availableTags={mergedAvailableTags}
        initialDeadlineLocal={composerInitialDeadline}
        onClose={() => setComposerOpen(false)}
        onDraftCreated={async (draft) => {
          isCaptureBackgroundSuccessRef.current = false;
          setGlobalSuccess(`Draft "${draft.title}" tersimpan sebagai draft.`);
          await refreshThreeCanvases();
        }}
        onTaskStaged={async (task) => {
          isCaptureBackgroundSuccessRef.current = false;
          setGlobalSuccess(
            `Kegiatan "${task.title}" tersimpan (status: Belum Dijadwalkan) dan tampil di Hari Ini, Kalender, dan Tugas.`
          );
          await refreshThreeCanvases();
        }}
      />


      <ReplanModal
        open={replanOpen}
        timezone={activeTimezone}
        activeRevision={activeRevision}
        expectedContextVersion={todayData?.context_version ?? 1}
        onClose={() => setReplanOpen(false)}
        onDraft={(draft) => {
          setReplanOpen(false);
          setPlanPreviewTask(null);
          setPlanPreviewInitialSteps(null);
          setReplanDraft(draft);
        }}
      />

      <PlanPreviewModal
        open={planPreviewTask !== null || replanDraft !== null}
        task={planPreviewTask}
        initialProposalSteps={planPreviewInitialSteps}
        initialDraft={replanDraft}
        timezone={activeTimezone}
        currentContextVersion={todayData?.context_version ?? 1}
        onClose={() => {
          setPlanPreviewTask(null);
          setPlanPreviewInitialSteps(null);
          setReplanDraft(null);
        }}
        onPlanApplied={handlePlanApplied}
        onAskAssistantReschedule={handleAskAssistant}
      />
    </>
  );
}
