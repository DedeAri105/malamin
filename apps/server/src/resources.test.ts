import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PLANNING_DEFAULTS,
  type Bootstrap
} from "@malamin/core";
import { bearer, createTestApp, idempotencyKey, registerAccount, type TestApp } from "./test-support";
import { insertArea } from "./repositories/areas";
import { insertCommitment } from "./repositories/routine";
import { insertTask, insertTaskDraft, type TaskDraftValues } from "./repositories/drafts";

let context: TestApp | null = null;

async function setup(): Promise<TestApp> {
  context = await createTestApp();
  return context;
}

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

async function loadBootstrap(app: TestApp["app"], token: string): Promise<Bootstrap> {
  const response = await app.inject({
    method: "GET",
    url: "/v1/bootstrap",
    headers: bearer(token)
  });
  expect(response.statusCode).toBe(200);
  return response.json();
}

function defaultArea(state: Bootstrap): Bootstrap["areas"][number] {
  const area = state.areas.find((candidate) => candidate.is_default);
  if (!area) throw new Error("default area missing");
  return area;
}

describe("Areas", () => {
  it("creates, lists, updates, and archives an Area", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const state = await loadBootstrap(app, token);

    const created = await app.inject({
      method: "POST",
      url: "/v1/areas",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("area") },
      payload: { type: "work", display_name: "Kerja" }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      type: "work",
      display_name: "Kerja",
      status: "active",
      is_default: false,
      version: 1,
      source_ids: [],
      planning_defaults: DEFAULT_PLANNING_DEFAULTS
    });
    const areaId = created.json().id;

    const listed = await app.inject({
      method: "GET",
      url: "/v1/areas",
      headers: bearer(token)
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().items).toHaveLength(2);
    for (const item of listed.json().items) {
      expect(typeof item.planning_defaults).toBe("object");
      expect(typeof item.is_default).toBe("boolean");
      expect(Array.isArray(item.source_ids)).toBe(true);
    }

    const updated = await app.inject({
      method: "PATCH",
      url: `/v1/areas/${areaId}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("area-update"),
        "if-match": created.headers.etag
      },
      payload: { display_name: "Kerja Utama" }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().display_name).toBe("Kerja Utama");
    expect(updated.json().version).toBe(2);

    const archived = await app.inject({
      method: "POST",
      url: `/v1/areas/${areaId}/archive`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("area-archive"),
        "if-match": updated.headers.etag
      },
      payload: {}
    });
    expect(archived.statusCode).toBe(200);
    expect(archived.json().status).toBe("archived");
    expect(archived.json().is_default).toBe(false);

    const activeOnly = await app.inject({
      method: "GET",
      url: "/v1/areas?status=active",
      headers: bearer(token)
    });
    expect(activeOnly.json().items.map((item: { id: string }) => item.id)).not.toContain(areaId);

    const archivedOnly = await app.inject({
      method: "GET",
      url: "/v1/areas?status=archived",
      headers: bearer(token)
    });
    expect(archivedOnly.json().items.map((item: { id: string }) => item.id)).toContain(areaId);
    expect(defaultArea(state).display_name).toBe("Pribadi");
  });

  it("keeps a default Area while it is the only active Area", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const state = await loadBootstrap(app, token);
    const onlyArea = defaultArea(state);

    const blocked = await app.inject({
      method: "POST",
      url: `/v1/areas/${onlyArea.id}/archive`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("archive-only"),
        "if-match": '"v1"'
      },
      payload: {}
    });

    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().code).toBe("CONSTRAINT_VIOLATION");
  });

  it("promotes another active Area when the default is archived", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const state = await loadBootstrap(app, token);
    const oldDefault = defaultArea(state);

    const created = await app.inject({
      method: "POST",
      url: "/v1/areas",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("area") },
      payload: { type: "academic", display_name: "Kuliah" }
    });
    const newAreaId = created.json().id;

    const archived = await app.inject({
      method: "POST",
      url: `/v1/areas/${oldDefault.id}/archive`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("archive-default"),
        "if-match": '"v1"'
      },
      payload: {}
    });
    expect(archived.statusCode).toBe(200);

    const after = await loadBootstrap(app, token);
    const promoted = after.areas.find((area) => area.is_default);
    expect(promoted?.id).toBe(newAreaId);
    expect(promoted?.version).toBe(2);

    const blocked = await app.inject({
      method: "POST",
      url: `/v1/areas/${newAreaId}/archive`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("archive-last"),
        "if-match": '"v2"'
      },
      payload: {}
    });
    expect(blocked.statusCode).toBe(409);
  });

  it("returns 404 for another account's Area", async () => {
    const { app } = await setup();
    const { token, body } = await registerAccount(app);
    const now = "2026-11-25T10:00:00Z";

    app.db
      .prepare(
        `INSERT INTO users (id, display_name, pin_hash, timezone, onboarding_completed, version, created_at, updated_at)
         VALUES ('usr_other', 'Lain', 'hash', 'UTC', 0, 1, ?, ?)`
      )
      .run(now, now);
    insertArea(app.db, {
      id: "area_other",
      accountId: "usr_other",
      type: "personal",
      displayName: "Punya Orang Lain",
      planningDefaults: DEFAULT_PLANNING_DEFAULTS,
      isDefault: true,
      createdAt: now
    });

    const patched = await app.inject({
      method: "PATCH",
      url: "/v1/areas/area_other",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("other-area"),
        "if-match": '"v1"'
      },
      payload: { display_name: "Diambil" }
    });
    expect(patched.statusCode).toBe(404);

    const listed = await app.inject({
      method: "GET",
      url: "/v1/areas",
      headers: bearer(token)
    });
    expect(listed.json().items.map((item: { id: string }) => item.id)).not.toContain("area_other");
    expect(body.account.id).not.toBe("usr_other");
  });
});

describe("TaskDraft and Task", () => {
  it("derives readiness and allows editing an incomplete draft", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const state = await loadBootstrap(app, token);
    const area = defaultArea(state);

    const created = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("draft") },
      payload: { title: "Makalah" }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      status: "incomplete",
      missing_fields: ["area_id", "estimate_minutes"],
      progress: 0,
      priority: "medium",
      energy_requirement: "medium",
      notes: "",
      source: "manual",
      version: 1
    });

    const ready = await app.inject({
      method: "PATCH",
      url: `/v1/task-drafts/${created.json().id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("draft-ready"),
        "if-match": created.headers.etag
      },
      payload: { area_id: area.id, estimate_minutes: 60 }
    });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({
      status: "ready",
      missing_fields: [],
      area_id: area.id,
      estimate_minutes: 60,
      version: 2
    });

    const discarded = await app.inject({
      method: "PATCH",
      url: `/v1/task-drafts/${created.json().id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("draft-discard"),
        "if-match": ready.headers.etag
      },
      payload: { status: "discarded" }
    });
    expect(discarded.statusCode).toBe(200);
    expect(discarded.json().status).toBe("discarded");

    const filtered = await app.inject({
      method: "GET",
      url: "/v1/task-drafts?status=discarded",
      headers: bearer(token)
    });
    expect(filtered.statusCode).toBe(200);
    expect(filtered.json().items).toHaveLength(1);
  });

  it("stages once and preserves every draft field on the Task", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const state = await loadBootstrap(app, token);
    const area = defaultArea(state);

    const commitment = await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("commitment") },
      payload: {
        title: "Rapat",
        start_at: "2026-11-26T09:00:00Z",
        end_at: "2026-11-26T10:00:00Z"
      }
    });
    expect(commitment.statusCode).toBe(201);

    const draftPayload = {
      title: "Presentasi",
      area_id: area.id,
      deadline: "2026-12-01T10:00:00Z",
      estimate_minutes: 90,
      progress: 25,
      priority: "high",
      energy_requirement: "low",
      commitment_id: commitment.json().id,
      notes: "Catatan penting",
      source: "import"
    };

    const draft = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("full-draft") },
      payload: draftPayload
    });
    expect(draft.statusCode).toBe(201);
    expect(draft.json().status).toBe("ready");

    const stageKey = idempotencyKey("stage");
    const staged = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draft.json().id}/stage`,
      headers: {
        ...bearer(token),
        "idempotency-key": stageKey,
        "if-match": draft.headers.etag
      },
      payload: {}
    });
    expect(staged.statusCode).toBe(201);
    expect(staged.json()).toMatchObject({
      ...draftPayload,
      account_id: state.account.id,
      origin_draft_id: draft.json().id,
      status: "draft",
      version: 1
    });
    expect(staged.headers.etag).toBe('"v1"');

    const replay = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draft.json().id}/stage`,
      headers: { ...bearer(token), "idempotency-key": stageKey },
      payload: {}
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.json()).toEqual(staged.json());

    const stagedDraft = await app.inject({
      method: "GET",
      url: `/v1/task-drafts/${draft.json().id}`,
      headers: bearer(token)
    });
    expect(stagedDraft.json().status).toBe("staged");
    expect(stagedDraft.json().version).toBe(2);

    const secondStage = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draft.json().id}/stage`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("stage-again"),
        "if-match": '"v2"'
      },
      payload: {}
    });
    expect(secondStage.statusCode).toBe(409);
    expect(secondStage.json().code).toBe("CONSTRAINT_VIOLATION");

    const task = await app.inject({
      method: "GET",
      url: `/v1/tasks/${staged.json().id}`,
      headers: bearer(token)
    });
    expect(task.statusCode).toBe(200);
    expect(task.json()).toEqual(staged.json());
    expect(task.headers.etag).toBe('"v1"');

    const byStatus = await app.inject({
      method: "GET",
      url: "/v1/tasks?status=draft",
      headers: bearer(token)
    });
    expect(byStatus.json().items.map((item: { id: string }) => item.id)).toContain(
      staged.json().id
    );

    const emptyStatus = await app.inject({
      method: "GET",
      url: "/v1/tasks?status=scheduled",
      headers: bearer(token)
    });
    expect(emptyStatus.json().items).toHaveLength(0);

    const byArea = await app.inject({
      method: "GET",
      url: `/v1/tasks?area_id=${encodeURIComponent(area.id)}`,
      headers: bearer(token)
    });
    expect(byArea.json().items.map((item: { id: string }) => item.id)).toContain(
      staged.json().id
    );
  });

  it("stages a draft without an Area into the active default Area", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const state = await loadBootstrap(app, token);
    const area = defaultArea(state);

    const draft = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("area-less") },
      payload: { title: "Tugas Kecil", estimate_minutes: 30 }
    });
    expect(draft.json().status).toBe("incomplete");

    const staged = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draft.json().id}/stage`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("stage-default"),
        "if-match": draft.headers.etag
      },
      payload: {}
    });
    expect(staged.statusCode).toBe(201);
    expect(staged.json().area_id).toBe(area.id);

    const reloaded = await app.inject({
      method: "GET",
      url: `/v1/task-drafts/${draft.json().id}`,
      headers: bearer(token)
    });
    expect(reloaded.json().area_id).toBe(area.id);
    expect(reloaded.json().status).toBe("staged");
  });

  it("rejects invalid draft transitions and direct staging through PATCH", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const state = await loadBootstrap(app, token);
    const area = defaultArea(state);

    const draft = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("transition") },
      payload: { title: "Draf", area_id: area.id, estimate_minutes: 20 }
    });
    expect(draft.json().status).toBe("ready");

    const backward = await app.inject({
      method: "PATCH",
      url: `/v1/task-drafts/${draft.json().id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("backward"),
        "if-match": '"v1"'
      },
      payload: { status: "draft" }
    });
    expect(backward.statusCode).toBe(409);
    expect(backward.json().code).toBe("CONSTRAINT_VIOLATION");

    const directStage = await app.inject({
      method: "PATCH",
      url: `/v1/task-drafts/${draft.json().id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("direct-stage"),
        "if-match": '"v1"'
      },
      payload: { status: "staged" }
    });
    expect(directStage.statusCode).toBe(409);
  });

  it("does not expose another account's draft, task, or commitment", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);
    const now = "2026-11-25T10:00:00Z";

    app.db
      .prepare(
        `INSERT INTO users (id, display_name, pin_hash, timezone, onboarding_completed, version, created_at, updated_at)
         VALUES ('usr_other', 'Lain', 'hash', 'UTC', 0, 1, ?, ?)`
      )
      .run(now, now);
    insertArea(app.db, {
      id: "area_other",
      accountId: "usr_other",
      type: "personal",
      displayName: "Area Lain",
      planningDefaults: DEFAULT_PLANNING_DEFAULTS,
      isDefault: true,
      createdAt: now
    });
    const commitment = insertCommitment(app.db, {
      id: "cmt_other",
      accountId: "usr_other",
      title: "Rapat Lain",
      startAt: "2026-11-26T09:00:00Z",
      endAt: "2026-11-26T10:00:00Z",
      source: "manual",
      createdAt: now
    });
    const draftValues: TaskDraftValues = {
      id: "tdr_other",
      account_id: "usr_other",
      title: "Draf Lain",
      area_id: "area_other",
      deadline: null,
      estimate_minutes: 30,
      progress: 0,
      priority: "medium",
      energy_requirement: "medium",
      commitment_id: commitment.id,
      notes: "",
      missing_fields: [],
      assumed_fields: [],
      source: "manual",
      status: "ready",
      staged_task_id: null,
      version: 1,
      created_at: now,
      updated_at: now
    };
    insertTaskDraft(app.db, draftValues);
    const task = insertTask(app.db, {
      id: "tsk_other",
      account_id: "usr_other",
      origin_draft_id: "tdr_other",
      area_id: "area_other",
      commitment_id: commitment.id,
      title: "Tugas Lain",
      deadline: null,
      estimate_minutes: 30,
      progress: 0,
      priority: "medium",
      energy_requirement: "medium",
      notes: "",
      source: "manual",
      status: "draft",
      version: 1,
      created_at: now,
      updated_at: now
    });

    const draft = await app.inject({
      method: "GET",
      url: "/v1/task-drafts/tdr_other",
      headers: bearer(token)
    });
    expect(draft.statusCode).toBe(404);

    const stage = await app.inject({
      method: "POST",
      url: "/v1/task-drafts/tdr_other/stage",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("other-stage"),
        "if-match": '"v1"'
      },
      payload: {}
    });
    expect(stage.statusCode).toBe(404);

    const readTask = await app.inject({
      method: "GET",
      url: `/v1/tasks/${task.id}`,
      headers: bearer(token)
    });
    expect(readTask.statusCode).toBe(404);

    const tasks = await app.inject({
      method: "GET",
      url: "/v1/tasks",
      headers: bearer(token)
    });
    expect(tasks.json().items.map((item: { id: string }) => item.id)).not.toContain(task.id);

    const patchCommitment = await app.inject({
      method: "PATCH",
      url: "/v1/commitments/cmt_other",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("other-commitment"),
        "if-match": '"v1"'
      },
      payload: { title: "Diubah" }
    });
    expect(patchCommitment.statusCode).toBe(404);
  });
});

describe("task draft listing", () => {
  it("paginates drafts and rejects an invalid status", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    for (const title of ["Satu", "Dua"]) {
      await app.inject({
        method: "POST",
        url: "/v1/task-drafts",
        headers: { ...bearer(token), "idempotency-key": idempotencyKey("list") },
        payload: { title }
      });
    }

    const first = await app.inject({
      method: "GET",
      url: "/v1/task-drafts?limit=1",
      headers: bearer(token)
    });
    expect(first.json().items).toHaveLength(1);
    expect(first.json().has_more).toBe(true);

    const second = await app.inject({
      method: "GET",
      url: `/v1/task-drafts?limit=1&cursor=${encodeURIComponent(first.json().next_cursor)}`,
      headers: bearer(token)
    });
    expect(second.json().items).toHaveLength(1);
    expect(second.json().items[0].id).not.toBe(first.json().items[0].id);

    const invalid = await app.inject({
      method: "GET",
      url: "/v1/task-drafts?status=unknown",
      headers: bearer(token)
    });
    expect(invalid.statusCode).toBe(422);
    expect(invalid.json().code).toBe("VALIDATION_FAILED");
  });
});
