import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import {
  bearer,
  createTestApp,
  idempotencyKey,
  registerAccount,
  type TestApp
} from "./test-support";

let context: TestApp | null = null;

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

async function createTask(
  app: FastifyInstance,
  token: string,
  payload: Record<string, unknown>
): Promise<Record<string, unknown> & { id: string; version: number }> {
  const draft = await app.inject({
    method: "POST",
    url: "/v1/task-drafts",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("tdr") },
    payload: {
      title: "Menulis laporan",
      estimate_minutes: 60,
      priority: "medium",
      ...payload
    }
  });
  expect(draft.statusCode).toBe(201);

  const staged = await app.inject({
    method: "POST",
    url: `/v1/task-drafts/${draft.json().id}/stage`,
    headers: {
      ...bearer(token),
      "idempotency-key": idempotencyKey("stg"),
      "if-match": draft.headers.etag as string
    }
  });
  expect(staged.statusCode).toBe(201);
  return staged.json() as Record<string, unknown> & { id: string; version: number };
}

describe("focus sessions and outcomes", () => {
  it("records an active focus session and its partial outcome without changing the task", async () => {
    context = await createTestApp();
    const { app } = context;
    const { token } = await registerAccount(app);
    const task = await createTask(app, token, { title: "Latihan presentasi" });

    const todayBefore = await app.inject({
      method: "GET",
      url: "/v1/today",
      headers: bearer(token)
    });
    expect(todayBefore.statusCode).toBe(200);
    expect(todayBefore.json().active_focus).toBeNull();
    expect(todayBefore.json().reminders).toEqual([]);

    const started = await app.inject({
      method: "POST",
      url: "/v1/focus-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("foc") },
      payload: { task_id: task.id, notes: "Mulai dari slide pembuka" }
    });
    expect(started.statusCode).toBe(201);
    const focus = started.json();
    expect(focus.status).toBe("active");
    expect(focus.task_id).toBe(task.id);

    const todayActive = await app.inject({
      method: "GET",
      url: "/v1/today",
      headers: bearer(token)
    });
    expect(todayActive.json().active_focus.id).toBe(focus.id);
    expect(todayActive.json().active_focus.task_title).toBe("Latihan presentasi");

    const finished = await app.inject({
      method: "POST",
      url: `/v1/focus-sessions/${focus.id}/finish`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("fin"),
        "if-match": started.headers.etag as string
      },
      payload: {
        result: "partial",
        actual_minutes: 20,
        notes: "Slide 1-3 selesai",
        barriers: "Butuh data terbaru"
      }
    });
    expect(finished.statusCode).toBe(200);
    const finishedBody = finished.json();
    expect(finishedBody.focus_session.status).toBe("completed");
    expect(finishedBody.outcome.result).toBe("partial");
    expect(finishedBody.outcome.actual_minutes).toBe(20);
    expect(finishedBody.outcome.barriers).toBe("Butuh data terbaru");

    const todayAfter = await app.inject({
      method: "GET",
      url: "/v1/today",
      headers: bearer(token)
    });
    expect(todayAfter.json().active_focus).toBeNull();

    const outcomes = await app.inject({
      method: "GET",
      url: "/v1/outcomes",
      headers: bearer(token)
    });
    expect(outcomes.statusCode).toBe(200);
    expect(outcomes.json().items).toHaveLength(1);
    expect(outcomes.json().items[0].result).toBe("partial");

    const taskAfter = await app.inject({
      method: "GET",
      url: `/v1/tasks/${task.id}`,
      headers: bearer(token)
    });
    expect(taskAfter.json().status).toBe("draft");

    const finishAgain = await app.inject({
      method: "POST",
      url: `/v1/focus-sessions/${focus.id}/finish`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("fin2"),
        "if-match": finished.headers.etag as string
      },
      payload: { result: "completed" }
    });
    expect(finishAgain.statusCode).toBe(409);
  });

  it("rejects a second active focus session", async () => {
    context = await createTestApp();
    const { app } = context;
    const { token } = await registerAccount(app);
    const task = await createTask(app, token, { title: "Membaca catatan" });

    const first = await app.inject({
      method: "POST",
      url: "/v1/focus-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("foc") },
      payload: { task_id: task.id }
    });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({
      method: "POST",
      url: "/v1/focus-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("foc") },
      payload: { task_id: task.id }
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().details.active_focus_session_id).toBe(first.json().id);
  });
});

describe("task schedule ordering", () => {
  it("orders tasks by nearest deadline when no session exists and pages with a stable cursor", async () => {
    context = await createTestApp();
    const { app } = context;
    const { token } = await registerAccount(app);

    await createTask(app, token, {
      title: "Tenggat lebih jauh",
      deadline: "2026-12-08T10:00:00Z"
    });
    await createTask(app, token, {
      title: "Tenggat lebih dekat",
      deadline: "2026-12-02T10:00:00Z"
    });

    const firstPage = await app.inject({
      method: "GET",
      url: "/v1/tasks?sort=schedule&limit=1",
      headers: bearer(token)
    });
    expect(firstPage.statusCode).toBe(200);
    expect(firstPage.json().items[0].title).toBe("Tenggat lebih dekat");
    expect(firstPage.json().has_more).toBe(true);

    const secondPage = await app.inject({
      method: "GET",
      url: `/v1/tasks?sort=schedule&limit=1&cursor=${encodeURIComponent(firstPage.json().next_cursor)}`,
      headers: bearer(token)
    });
    expect(secondPage.statusCode).toBe(200);
    expect(secondPage.json().items[0].title).toBe("Tenggat lebih jauh");
    expect(secondPage.json().has_more).toBe(false);
  });
});
