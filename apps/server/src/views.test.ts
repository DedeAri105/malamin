import { afterEach, describe, expect, it } from "vitest";
import {
  calendarResponseSchema,
  todayResponseSchema,
  type PlanDecisionResponse,
  type PlanDraft,
  type Task,
  type TaskDraft
} from "@malamin/core";
import {
  bearer,
  createTestApp,
  idempotencyKey,
  registerAccount,
  type TestApp
} from "./test-support";

let testApp: TestApp | null = null;

afterEach(async () => {
  if (testApp) {
    await testApp.close();
    testApp = null;
  }
});

async function createAndStageTask(
  app: TestApp["app"],
  token: string,
  input: {
    title: string;
    tags?: string[];
    deadline?: string | null;
    estimate_minutes?: number | null;
    priority?: "low" | "medium" | "high";
    progress?: number;
  }
): Promise<Task> {
  const draftRes = await app.inject({
    method: "POST",
    url: "/v1/task-drafts",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("draft") },
    payload: {
      title: input.title,
      tags: input.tags ?? [],
      deadline: input.deadline ?? null,
      estimate_minutes: input.estimate_minutes ?? 60,
      priority: input.priority ?? "medium",
      progress: input.progress ?? 0
    }
  });
  expect(draftRes.statusCode).toBe(201);
  const draft = draftRes.json() as TaskDraft;

  const stageRes = await app.inject({
    method: "POST",
    url: `/v1/task-drafts/${draft.id}/stage`,
    headers: {
      ...bearer(token),
      "idempotency-key": idempotencyKey("stage"),
      "if-match": `"${draft.version}"`
    },
    payload: {}
  });
  expect(stageRes.statusCode).toBe(201);
  return stageRes.json() as Task;
}

describe("GET /v1/today", () => {
  it("rejects unauthenticated requests with 401 AUTH_REQUIRED", async () => {
    testApp = await createTestApp();
    const res = await testApp.app.inject({ method: "GET", url: "/v1/today" });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe("AUTH_REQUIRED");
  });

  it("returns local day summary with echoed timezone, quiet hours, and empty collections", async () => {
    const fixedNow = new Date("2026-11-26T03:00:00Z"); // 10:00 WIB
    testApp = await createTestApp({ clock: () => fixedNow });
    const { token } = await registerAccount(testApp.app, { timezone: "Asia/Jakarta" });

    const availRes = await testApp.app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("avail"),
        "if-none-match": "*"
      },
      payload: {
        timezone: "Asia/Jakarta",
        sleep_start: "23:00",
        sleep_end: "06:00",
        quiet_hours_start: "22:00",
        quiet_hours_end: "06:00",
        weekly_windows: [{ day: 4, start: "18:00", end: "22:00" }]
      }
    });
    expect(availRes.statusCode).toBe(200);

    const res = await testApp.app.inject({
      method: "GET",
      url: "/v1/today",
      headers: bearer(token)
    });
    expect(res.statusCode).toBe(200);
    const body = todayResponseSchema.parse(res.json());
    expect(body.date).toBe("2026-11-26");
    expect(body.now).toBe("2026-11-26T03:00:00Z");
    expect(body.timezone).toBe("Asia/Jakarta");
    expect(body.active_revision).toBeNull();
    expect(body.next_session).toBeNull();
    expect(body.sessions).toEqual([]);
    expect(body.priorities).toEqual([]);
    expect(body.quiet_hours).toEqual({ start: "22:00", end: "06:00" });
    expect(body.progress.total_active_tasks_count).toBe(0);
  });

  it("computes next_session, priorities, progress, and nearest_commitments from approved plan", async () => {
    let currentNow = new Date("2026-11-26T10:00:00Z"); // 17:00 WIB (Thursday, day 4)
    testApp = await createTestApp({ clock: () => currentNow });
    const { token } = await registerAccount(testApp.app, { timezone: "Asia/Jakarta" });

    await testApp.app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("avail"),
        "if-none-match": "*"
      },
      payload: {
        timezone: "Asia/Jakarta",
        sleep_start: "23:00",
        sleep_end: "06:00",
        quiet_hours_start: "22:00",
        quiet_hours_end: "06:00",
        weekly_windows: [{ day: 4, start: "18:00", end: "22:00" }]
      }
    });

    // Add a commitment from 18:00-19:00 WIB (11:00-12:00 UTC)
    const commRes = await testApp.app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("comm") },
      payload: {
        title: "Rapat Tim Lab",
        start_at: "2026-11-26T11:00:00Z",
        end_at: "2026-11-26T12:00:00Z"
      }
    });
    expect(commRes.statusCode).toBe(201);

    const taskScheduled = await createAndStageTask(testApp.app, token, {
      title: "Presentasi Etika Profesi",
      tags: ["kuliah"],
      deadline: "2026-11-27T03:00:00Z",
      estimate_minutes: 45,
      priority: "high",
      progress: 20
    });
    const taskUnscheduled = await createAndStageTask(testApp.app, token, {
      title: "Baca Referensi Tambahan",
      deadline: null,
      estimate_minutes: 30,
      priority: "low",
      progress: 0
    });

    // Create plan draft -> approve -> apply
    const draftRes = await testApp.app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("plan") },
      payload: {
        task_ids: [taskScheduled.id],
        window: {
          start_at: "2026-11-26T11:00:00Z",
          end_at: "2026-11-26T15:00:00Z",
          timezone: "Asia/Jakarta"
        },
        current_energy: "medium"
      }
    });
    expect(draftRes.statusCode).toBe(201);
    const planDraft = draftRes.json() as PlanDraft;

    const decisionRes = await testApp.app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planDraft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("dec") },
      payload: {
        decision: "approve",
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version
      }
    });
    expect(decisionRes.statusCode).toBe(200);
    const decision = decisionRes.json() as PlanDecisionResponse;

    const applyRes = await testApp.app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planDraft.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("apply") },
      payload: {
        draft_id: planDraft.id,
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version,
        approval_token: decision.approval!.approval_token
      }
    });
    expect(applyRes.statusCode).toBe(201);

    const todayRes = await testApp.app.inject({
      method: "GET",
      url: "/v1/today",
      headers: bearer(token)
    });
    expect(todayRes.statusCode).toBe(200);
    const today = todayResponseSchema.parse(todayRes.json());

    expect(today.active_revision).not.toBeNull();
    expect(today.active_revision!.revision_number).toBe(1);
    expect(today.sessions.length).toBeGreaterThanOrEqual(1);
    expect(today.next_session).not.toBeNull();
    expect(today.next_session!.task_id).toBe(taskScheduled.id);
    expect(today.next_session!.tags).toEqual(["kuliah"]);
    expect(today.next_session).not.toHaveProperty("area_id");
    expect(today.next_session!.start_at).toBe("2026-11-26T12:00:00Z"); // after 11:00-12:00 commitment
    expect(today.nearest_commitments.map((c) => c.title)).toEqual(["Rapat Tim Lab"]);
    expect(today.priorities[0]?.task_id).toBe(taskScheduled.id);
    expect(today.priorities[0]?.tags).toEqual(["kuliah"]);
    expect(today.priorities.some((p) => p.task_id === taskUnscheduled.id)).toBe(true);
    expect(today.progress.total_active_tasks_count).toBe(2);
    expect(today.progress.scheduled_sessions_count).toBe(today.sessions.length);
    expect(today.unscheduled_tasks_count).toBe(1);

    currentNow = new Date("2026-11-26T20:00:00Z");
    const laterRes = await testApp.app.inject({
      method: "GET",
      url: "/v1/today",
      headers: bearer(token)
    });
    expect(laterRes.statusCode).toBe(200);
    const later = todayResponseSchema.parse(laterRes.json());
    expect(later.active_revision).not.toBeNull();
    expect(later.sessions).toEqual([]);
    expect(later.next_session).toBeNull();
    expect(later.progress.scheduled_sessions_count).toBe(0);
    expect(later.progress.total_planned_minutes).toBe(0);
  });

  it("rejects invalid timezone with 422 INVALID_TIME_WINDOW", async () => {
    testApp = await createTestApp();
    const { token } = await registerAccount(testApp.app);
    const res = await testApp.app.inject({
      method: "GET",
      url: "/v1/today?timezone=Mars/Phobos",
      headers: bearer(token)
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("INVALID_TIME_WINDOW");
  });
});

describe("GET /v1/calendar", () => {
  it("rejects unauthenticated requests with 401 AUTH_REQUIRED", async () => {
    testApp = await createTestApp();
    const res = await testApp.app.inject({
      method: "GET",
      url: "/v1/calendar?start_at=2026-11-23T00:00:00Z&end_at=2026-11-30T00:00:00Z&timezone=Asia/Jakarta&view=week"
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe("AUTH_REQUIRED");
  });

  it("returns commitments, approved sessions, deadline markers, and unscheduled tasks separately", async () => {
    const fixedNow = new Date("2026-11-26T09:00:00Z");
    testApp = await createTestApp({ clock: () => fixedNow });
    const { token } = await registerAccount(testApp.app, { timezone: "Asia/Jakarta" });

    await testApp.app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("avail"),
        "if-none-match": "*"
      },
      payload: {
        timezone: "Asia/Jakarta",
        sleep_start: "23:00",
        sleep_end: "06:00",
        quiet_hours_start: "22:00",
        quiet_hours_end: "06:00",
        weekly_windows: [{ day: 4, start: "18:00", end: "22:00" }]
      }
    });

    await testApp.app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("comm") },
      payload: {
        title: "Kuliah Sistem Terdistribusi",
        start_at: "2026-11-26T11:00:00Z",
        end_at: "2026-11-26T12:00:00Z"
      }
    });

    const scheduledTask = await createAndStageTask(testApp.app, token, {
      title: "Laporan Praktikum",
      tags: ["praktikum"],
      deadline: "2026-11-27T10:00:00Z",
      estimate_minutes: 45,
      priority: "high"
    });

    const unscheduledTask = await createAndStageTask(testApp.app, token, {
      title: "Catatan Ide Proyek Tanpa Jam",
      deadline: null,
      estimate_minutes: 30,
      priority: "low"
    });

    const draftRes = await testApp.app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("plan") },
      payload: {
        task_ids: [scheduledTask.id],
        window: {
          start_at: "2026-11-26T11:00:00Z",
          end_at: "2026-11-26T15:00:00Z",
          timezone: "Asia/Jakarta"
        },
        current_energy: "medium"
      }
    });
    const planDraft = draftRes.json() as PlanDraft;

    const decRes = await testApp.app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planDraft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("dec") },
      payload: {
        decision: "approve",
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version
      }
    });
    const dec = decRes.json() as PlanDecisionResponse;

    await testApp.app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planDraft.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("apply") },
      payload: {
        draft_id: planDraft.id,
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version,
        approval_token: dec.approval!.approval_token
      }
    });

    const calRes = await testApp.app.inject({
      method: "GET",
      url: "/v1/calendar?start_at=2026-11-23T00:00:00Z&end_at=2026-11-30T00:00:00Z&timezone=Asia/Jakarta&view=week",
      headers: bearer(token)
    });
    expect(calRes.statusCode).toBe(200);
    const calendar = calendarResponseSchema.parse(calRes.json());

    expect(calendar.view).toBe("week");
    expect(calendar.timezone).toBe("Asia/Jakarta");
    expect(calendar.active_revision_id).not.toBeNull();
    expect(calendar.commitments.map((c) => c.title)).toEqual(["Kuliah Sistem Terdistribusi"]);
    expect(calendar.sessions.length).toBeGreaterThanOrEqual(1);
    expect(calendar.sessions[0]?.task_id).toBe(scheduledTask.id);
    expect(calendar.sessions[0]?.tags).toEqual(["praktikum"]);
    expect(calendar.sessions[0]).not.toHaveProperty("area_id");
    expect(calendar.deadlines.map((d) => d.task_id)).toEqual([scheduledTask.id]);
    expect(calendar.deadlines[0]?.tags).toEqual(["praktikum"]);
    expect(calendar.unscheduled.map((t) => t.id)).toEqual([unscheduledTask.id]);
    expect(calendar.unscheduled[0]?.tags).toEqual([]);
    // Unscheduled task must NEVER appear as a commitment
    expect(calendar.commitments.some((c) => c.title === unscheduledTask.title)).toBe(false);
  });

  it("rejects inverted, oversized, and invalid-timezone calendar ranges with 422 INVALID_TIME_WINDOW", async () => {
    testApp = await createTestApp();
    const { token } = await registerAccount(testApp.app);

    const inverted = await testApp.app.inject({
      method: "GET",
      url: "/v1/calendar?start_at=2026-11-27T00:00:00Z&end_at=2026-11-26T00:00:00Z&timezone=Asia/Jakarta&view=day",
      headers: bearer(token)
    });
    expect(inverted.statusCode).toBe(422);
    expect(inverted.json().code).toBe("INVALID_TIME_WINDOW");

    const oversizedDay = await testApp.app.inject({
      method: "GET",
      url: "/v1/calendar?start_at=2026-11-23T00:00:00Z&end_at=2026-11-28T00:00:00Z&timezone=Asia/Jakarta&view=day",
      headers: bearer(token)
    });
    expect(oversizedDay.statusCode).toBe(422);
    expect(oversizedDay.json().code).toBe("INVALID_TIME_WINDOW");

    const oversizedWeek = await testApp.app.inject({
      method: "GET",
      url: "/v1/calendar?start_at=2026-10-01T00:00:00Z&end_at=2026-12-01T00:00:00Z&timezone=Asia/Jakarta&view=week",
      headers: bearer(token)
    });
    expect(oversizedWeek.statusCode).toBe(422);
    expect(oversizedWeek.json().code).toBe("INVALID_TIME_WINDOW");

    const badTz = await testApp.app.inject({
      method: "GET",
      url: "/v1/calendar?start_at=2026-11-26T00:00:00Z&end_at=2026-11-27T00:00:00Z&timezone=Invalid/Zone&view=day",
      headers: bearer(token)
    });
    expect(badTz.statusCode).toBe(422);
    expect(badTz.json().code).toBe("INVALID_TIME_WINDOW");
  });
});
