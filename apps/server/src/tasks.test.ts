import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import {
  bearer,
  createTestApp,
  idempotencyKey,
  registerAccount,
  type TestApp
} from "./test-support";
import { getPlanningContextVersion } from "./repositories/planning";

let context: TestApp | null = null;

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

async function createTask(
  app: FastifyInstance,
  token: string,
  payload: Record<string, unknown> = {}
): Promise<Record<string, unknown> & { id: string }> {
  const draft = await app.inject({
    method: "POST",
    url: "/v1/task-drafts",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("tdr") },
    payload: {
      title: "Menulis laporan proyek",
      deadline: "2026-11-27T10:00:00Z",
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
  return staged.json();
}

async function applyPlanForTask(
  app: FastifyInstance,
  token: string,
  taskId: string
): Promise<void> {
  const availability = await app.inject({
    method: "PUT",
    url: "/v1/availability",
    headers: {
      ...bearer(token),
      "idempotency-key": idempotencyKey("avl"),
      "if-none-match": "*"
    },
    payload: {
      timezone: "Asia/Jakarta",
      sleep_start: "23:00",
      sleep_end: "06:30",
      quiet_hours_start: "22:00",
      quiet_hours_end: "07:00",
      weekly_windows: [{ day: 4, start: "08:00", end: "22:00" }]
    }
  });
  expect(availability.statusCode).toBe(200);

  const proposal = await app.inject({
    method: "POST",
    url: "/v1/preparation-proposals",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("prp") },
    payload: {
      task_id: taskId,
      source: "template",
      steps: [
        {
          title: "Susun kerangka laporan",
          estimated_minutes: 25,
          order: 1,
          energy_requirement: "low"
        }
      ]
    }
  });
  expect(proposal.statusCode).toBe(201);

  const planDraft = await app.inject({
    method: "POST",
    url: "/v1/plans/drafts",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("pln") },
    payload: {
      task_ids: [taskId],
      window: {
        start_at: "2026-11-26T03:00:00Z",
        end_at: "2026-11-26T08:00:00Z",
        timezone: "Asia/Jakarta"
      },
      current_energy: "medium"
    }
  });
  expect(planDraft.statusCode).toBe(201);
  const plan = planDraft.json();

  const decision = await app.inject({
    method: "POST",
    url: `/v1/plans/drafts/${plan.id}/decision`,
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("dec") },
    payload: {
      decision: "approve",
      plan_hash: plan.plan_hash,
      expected_context_version: plan.expected_context_version
    }
  });
  expect(decision.statusCode).toBe(200);

  const applied = await app.inject({
    method: "POST",
    url: `/v1/plans/drafts/${plan.id}/apply`,
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("apl") },
    payload: {
      draft_id: plan.id,
      plan_hash: plan.plan_hash,
      expected_context_version: plan.expected_context_version,
      approval_token: decision.json().approval.approval_token
    }
  });
  expect(applied.statusCode).toBe(201);
  expect(applied.json().reminders.length).toBeGreaterThan(0);
}

async function currentTask(
  app: FastifyInstance,
  token: string,
  taskId: string
): Promise<{ body: Record<string, unknown>; etag: string }> {
  const response = await app.inject({
    method: "GET",
    url: `/v1/tasks/${taskId}`,
    headers: bearer(token)
  });
  expect(response.statusCode).toBe(200);
  return { body: response.json(), etag: response.headers.etag as string };
}

describe("Task write endpoints", () => {
  it("updates Task fields, enforces If-Match, and replays idempotently", async () => {
    context = await createTestApp();
    const { app } = context;
    const { token } = await registerAccount(app);
    const task = await createTask(app, token);

    const key = idempotencyKey("task-patch");
    const headers = {
      ...bearer(token),
      "idempotency-key": key,
      "if-match": '"v1"'
    };
    const patched = await app.inject({
      method: "PATCH",
      url: `/v1/tasks/${task.id}`,
      headers,
      payload: { title: "Menulis laporan akhir", notes: "Fokus bab 3" }
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({
      id: task.id,
      title: "Menulis laporan akhir",
      notes: "Fokus bab 3",
      status: "draft",
      version: 2
    });
    expect(patched.headers.etag).toBe('"v2"');

    const replay = await app.inject({
      method: "PATCH",
      url: `/v1/tasks/${task.id}`,
      headers,
      payload: { title: "Menulis laporan akhir", notes: "Fokus bab 3" }
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(patched.json());

    const stale = await app.inject({
      method: "PATCH",
      url: `/v1/tasks/${task.id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("task-stale"),
        "if-match": '"v1"'
      },
      payload: { title: "Bentrok" }
    });
    expect(stale.statusCode).toBe(412);
    expect(stale.json().code).toBe("SYNC_CONFLICT");

    const transition = await app.inject({
      method: "PATCH",
      url: `/v1/tasks/${task.id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("task-transition"),
        "if-match": '"v2"'
      },
      payload: { status: "completed" }
    });
    expect(transition.statusCode).toBe(422);
    expect(transition.json().code).toBe("VALIDATION_FAILED");

    const audit = app.db
      .query("SELECT action FROM audit_events WHERE resource_id = ? ORDER BY created_at ASC")
      .all(task.id) as Array<{ action: string }>;
    expect(audit.map((row) => row.action)).toContain("task.update");
  });

  it("bumps context_version only for planning-relevant Task edits", async () => {
    context = await createTestApp();
    const { app } = context;
    const { token, body } = await registerAccount(app);
    const accountId = body.account.id;
    const task = await createTask(app, token);
    const baseline = getPlanningContextVersion(app.db, accountId);

    const nonPlanning = await app.inject({
      method: "PATCH",
      url: `/v1/tasks/${task.id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("task-note"),
        "if-match": '"v1"'
      },
      payload: { title: "Judul lebih jelas", notes: "Catatan baru" }
    });
    expect(nonPlanning.statusCode).toBe(200);
    expect(getPlanningContextVersion(app.db, accountId)).toBe(baseline);

    const deadline = await app.inject({
      method: "PATCH",
      url: `/v1/tasks/${task.id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("task-deadline"),
        "if-match": '"v2"'
      },
      payload: { deadline: "2026-11-28T10:00:00Z" }
    });
    expect(deadline.statusCode).toBe(200);
    expect(getPlanningContextVersion(app.db, accountId)).toBe(baseline + 1);

    const sameDeadline = await app.inject({
      method: "PATCH",
      url: `/v1/tasks/${task.id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("task-same-deadline"),
        "if-match": '"v3"'
      },
      payload: { deadline: "2026-11-28T10:00:00Z" }
    });
    expect(sameDeadline.statusCode).toBe(200);
    expect(getPlanningContextVersion(app.db, accountId)).toBe(baseline + 1);

    const priority = await app.inject({
      method: "PATCH",
      url: `/v1/tasks/${task.id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("task-priority"),
        "if-match": '"v4"'
      },
      payload: { priority: "high" }
    });
    expect(priority.statusCode).toBe(200);
    expect(getPlanningContextVersion(app.db, accountId)).toBe(baseline + 2);

    const area = await app.inject({
      method: "POST",
      url: "/v1/areas",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("area") },
      payload: { type: "work", display_name: "Kerja" }
    });
    expect(area.statusCode).toBe(201);

    const moved = await app.inject({
      method: "PATCH",
      url: `/v1/tasks/${task.id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("task-area"),
        "if-match": '"v5"'
      },
      payload: { area_id: area.json().id }
    });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().area_id).toBe(area.json().id);
    expect(getPlanningContextVersion(app.db, accountId)).toBe(baseline + 3);

    const invalidArea = await app.inject({
      method: "PATCH",
      url: `/v1/tasks/${task.id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("task-invalid-area"),
        "if-match": '"v6"'
      },
      payload: { area_id: "area_tidak_ada" }
    });
    expect(invalidArea.statusCode).toBe(422);
    expect(invalidArea.json().code).toBe("VALIDATION_FAILED");
  });

  it("archives a Task, cancels its reminders, and bumps context_version", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-26T02:00:00Z") });
    const { app } = context;
    const { token, body } = await registerAccount(app);
    const accountId = body.account.id;
    const task = await createTask(app, token);
    await applyPlanForTask(app, token, task.id);

    const before = await currentTask(app, token, task.id);
    expect(before.body.status).toBe("scheduled");
    const baseline = getPlanningContextVersion(app.db, accountId);

    const archived = await app.inject({
      method: "POST",
      url: `/v1/tasks/${task.id}/archive`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("task-archive"),
        "if-match": before.etag
      },
      payload: {}
    });
    expect(archived.statusCode).toBe(200);
    expect(archived.json()).toMatchObject({ id: task.id, status: "archived" });
    expect(getPlanningContextVersion(app.db, accountId)).toBe(baseline + 1);

    const reminders = await app.inject({
      method: "GET",
      url: "/v1/reminders",
      headers: bearer(token)
    });
    expect(reminders.statusCode).toBe(200);
    expect(reminders.json().items.length).toBeGreaterThan(0);
    expect(
      reminders.json().items.every((item: { status: string }) => item.status === "cancelled")
    ).toBe(true);

    const again = await app.inject({
      method: "POST",
      url: `/v1/tasks/${task.id}/archive`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("task-archive-again"),
        "if-match": archived.headers.etag as string
      },
      payload: {}
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe("CONSTRAINT_VIOLATION");

    const audit = app.db
      .query("SELECT action FROM audit_events WHERE resource_id = ? ORDER BY created_at ASC")
      .all(task.id) as Array<{ action: string }>;
    expect(audit.map((row) => row.action)).toContain("task.archive");
  });

  it("completes a Task without touching outcomes, preparation steps, or the active revision", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-26T02:00:00Z") });
    const { app } = context;
    const { token, body } = await registerAccount(app);
    const accountId = body.account.id;
    const task = await createTask(app, token);
    await applyPlanForTask(app, token, task.id);

    const revisionBefore = app.db
      .query(
        "SELECT id, revision_number, status FROM plan_revisions WHERE account_id = ? AND status = 'active'"
      )
      .get(accountId) as { id: string; revision_number: number; status: string };
    const stepsBefore = app.db
      .query("SELECT id, status FROM preparation_steps WHERE task_id = ? ORDER BY id ASC")
      .all(task.id) as Array<{ id: string; status: string }>;
    expect(stepsBefore.length).toBeGreaterThan(0);

    const before = await currentTask(app, token, task.id);
    const completed = await app.inject({
      method: "POST",
      url: `/v1/tasks/${task.id}/complete`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("task-complete"),
        "if-match": before.etag
      },
      payload: {}
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json()).toMatchObject({ id: task.id, status: "completed" });
    expect(completed.json().progress).toBe(before.body.progress);

    const revisionAfter = app.db
      .query(
        "SELECT id, revision_number, status FROM plan_revisions WHERE account_id = ? AND status = 'active'"
      )
      .get(accountId);
    expect(revisionAfter).toEqual(revisionBefore);

    const stepsAfter = app.db
      .query("SELECT id, status FROM preparation_steps WHERE task_id = ? ORDER BY id ASC")
      .all(task.id);
    expect(stepsAfter).toEqual(stepsBefore);

    const reminders = await app.inject({
      method: "GET",
      url: "/v1/reminders",
      headers: bearer(token)
    });
    expect(
      reminders.json().items.every((item: { status: string }) => item.status === "cancelled")
    ).toBe(true);

    const again = await app.inject({
      method: "POST",
      url: `/v1/tasks/${task.id}/complete`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("task-complete-again"),
        "if-match": completed.headers.etag as string
      },
      payload: {}
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe("CONSTRAINT_VIOLATION");

    const audit = app.db
      .query("SELECT action FROM audit_events WHERE resource_id = ? ORDER BY created_at ASC")
      .all(task.id) as Array<{ action: string }>;
    expect(audit.map((row) => row.action)).toContain("task.complete");
  });
});
