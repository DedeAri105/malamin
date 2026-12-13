import { describe, expect, it } from "vitest";
import type { Bootstrap } from "@malamin/core";
import { bearer, idempotencyKey, registerAccount, type TestApp } from "./support";
import { useTestApp } from "./helpers/app";
import { insertDefaultArea } from "../src/repositories/areas";
import { insertCommitment } from "../src/repositories/routine";
import { insertTask, insertTaskDraft, type TaskDraftValues } from "../src/repositories/drafts";

const setup = useTestApp();

async function loadBootstrap(app: TestApp["app"], token: string): Promise<Bootstrap> {
  const response = await app.inject({
    method: "GET",
    url: "/v1/bootstrap",
    headers: bearer(token)
  });
  expect(response.statusCode).toBe(200);
  return response.json();
}

describe("Tags", () => {
  it("normalizes, dedupes, filters, and aggregates tags across active tasks and open drafts", async () => {
    const { app } = await setup();
    const { token, body } = await registerAccount(app);

    // Invalid tag rejected with 422
    const invalidTag = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("bad-tag") },
      payload: { title: "Salah tag", tags: ["-invalid"], estimate_minutes: 30 }
    });
    expect(invalidTag.statusCode).toBe(422);
    expect(invalidTag.json().code).toBe("VALIDATION_FAILED");

    // Create draft 1 with duplicate/mixed-case tags -> stage to task
    const d1 = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("d1") },
      payload: {
        title: "Presentasi SPK",
        tags: [" Kuliah ", "SPK", "kuliah"],
        estimate_minutes: 60
      }
    });
    expect(d1.statusCode).toBe(201);
    expect(d1.json().tags).toEqual(["kuliah", "spk"]);
    expect(d1.json()).not.toHaveProperty("area_id");

    const t1 = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${d1.json().id}/stage`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("stage-d1"),
        "if-match": d1.headers.etag as string
      },
      payload: {}
    });
    expect(t1.statusCode).toBe(201);
    expect(t1.json().tags).toEqual(["kuliah", "spk"]);
    expect(t1.json()).not.toHaveProperty("area_id");

    // Open draft 2 (not staged, not discarded) contributes to GET /v1/tags
    const d2 = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("d2") },
      payload: { title: "Baca Jurnal", tags: ["kuliah", "riset"], estimate_minutes: 30 }
    });
    expect(d2.statusCode).toBe(201);

    // Discarded draft 3 must NOT contribute to GET /v1/tags
    const d3 = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("d3") },
      payload: { title: "Draf Dibuang", tags: ["dibuang"], estimate_minutes: 30 }
    });
    await app.inject({
      method: "PATCH",
      url: `/v1/task-drafts/${d3.json().id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("d3-discard"),
        "if-match": d3.headers.etag as string
      },
      payload: { status: "discarded" }
    });

    // Archived task 2 must NOT contribute to GET /v1/tags
    const d4 = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("d4") },
      payload: { title: "Tugas Arsip", tags: ["arsip"], estimate_minutes: 30 }
    });
    const t2 = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${d4.json().id}/stage`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("stage-d4"),
        "if-match": d4.headers.etag as string
      },
      payload: {}
    });
    await app.inject({
      method: "POST",
      url: `/v1/tasks/${t2.json().id}/archive`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("archive-t2"),
        "if-match": t2.headers.etag as string
      },
      payload: {}
    });

    // Another account's tags must NOT leak
    const now = "2026-11-25T10:00:00Z";
    app.db
      .prepare(
        `INSERT INTO users (id, display_name, pin_hash, timezone, onboarding_completed, version, created_at, updated_at)
         VALUES ('usr_other_tags', 'Lain', 'hash', 'UTC', 0, 1, ?, ?)`
      )
      .run(now, now);
    insertDefaultArea(app.db, { id: "area_other_tags", accountId: "usr_other_tags", createdAt: now });
    insertTaskDraft(app.db, {
      id: "tdr_other_tags",
      account_id: "usr_other_tags",
      title: "Milik Orang Lain",
      area_id: "area_other_tags",
      tags: ["rahasia"],
      deadline: null,
      estimate_minutes: 30,
      progress: 0,
      priority: "medium",
      energy_requirement: "medium",
      commitment_id: null,
      notes: "",
      missing_fields: [],
      assumed_fields: [],
      source: "manual",
      status: "ready",
      staged_task_id: null,
      version: 1,
      created_at: now,
      updated_at: now
    });

    // GET /v1/tags: sorted count desc then tag asc; staged draft t1 not double-counted
    const tagsRes = await app.inject({
      method: "GET",
      url: "/v1/tags",
      headers: bearer(token)
    });
    expect(tagsRes.statusCode).toBe(200);
    const tagItems: Array<{ tag: string; count: number }> = tagsRes.json().items;
    expect(tagItems).toHaveLength(3);
    expect(tagItems).toContainEqual({ tag: "kuliah", count: 2 });
    expect(tagItems).toContainEqual({ tag: "riset", count: 1 });
    expect(tagItems).toContainEqual({ tag: "spk", count: 1 });
    // Sorted by count desc, then tag asc.
    expect(tagItems.map((item) => item.tag)).toEqual(["kuliah", "riset", "spk"]);

    // Filter tasks by ?tag=
    const bySpk = await app.inject({
      method: "GET",
      url: "/v1/tasks?tag=SPK",
      headers: bearer(token)
    });
    expect(bySpk.statusCode).toBe(200);
    expect(bySpk.json().items.map((item: { id: string }) => item.id)).toEqual([t1.json().id]);

    const byMissing = await app.inject({
      method: "GET",
      url: "/v1/tasks?tag=riset",
      headers: bearer(token)
    });
    expect(byMissing.json().items).toEqual([]);

    // Internal default area is still written in DB
    const dbTask = app.db
      .query("SELECT area_id FROM tasks WHERE account_id = ? AND id = ?")
      .get(body.account.id, t1.json().id) as { area_id: string } | null;
    expect(dbTask?.area_id).toMatch(/^area_/);
  });

  it("caps GET /v1/tags at 50 items", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    for (let batch = 0; batch < 8; batch += 1) {
      const batchTags = Array.from({ length: 8 }, (_, idx) => `tag_${String(batch * 8 + idx).padStart(2, "0")}`);
      const res = await app.inject({
        method: "POST",
        url: "/v1/task-drafts",
        headers: { ...bearer(token), "idempotency-key": idempotencyKey(`cap-${batch}`) },
        payload: { title: `Draft ${batch}`, tags: batchTags, estimate_minutes: 30 }
      });
      expect(res.statusCode).toBe(201);
    }

    const tagsRes = await app.inject({
      method: "GET",
      url: "/v1/tags",
      headers: bearer(token)
    });
    expect(tagsRes.statusCode).toBe(200);
    expect(tagsRes.json().items).toHaveLength(50);
  });
});

describe("TaskDraft and Task", () => {
  it("derives readiness and allows editing an incomplete draft", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const created = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("draft") },
      payload: { title: "Makalah" }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      status: "incomplete",
      missing_fields: ["estimate_minutes"],
      tags: [],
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
      payload: { tags: ["kuliah"], estimate_minutes: 60 }
    });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({
      status: "ready",
      missing_fields: [],
      tags: ["kuliah"],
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
      tags: ["kuliah", "etika"],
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

    const byTag = await app.inject({
      method: "GET",
      url: "/v1/tasks?tag=kuliah",
      headers: bearer(token)
    });
    expect(byTag.json().items.map((item: { id: string }) => item.id)).toContain(
      staged.json().id
    );
  });

  it("stages a draft without tags and binds internal default Area in SQLite", async () => {
    const { app } = await setup();
    const { token, body } = await registerAccount(app);

    const draft = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("tag-less") },
      payload: { title: "Tugas Kecil", estimate_minutes: 30 }
    });
    expect(draft.json().status).toBe("ready");
    expect(draft.json().tags).toEqual([]);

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
    expect(staged.json().tags).toEqual([]);
    expect(staged.json()).not.toHaveProperty("area_id");

    const dbRow = app.db
      .query("SELECT area_id FROM tasks WHERE account_id = ? AND id = ?")
      .get(body.account.id, staged.json().id) as { area_id: string } | null;
    expect(dbRow?.area_id).toMatch(/^area_/);

    const reloaded = await app.inject({
      method: "GET",
      url: `/v1/task-drafts/${draft.json().id}`,
      headers: bearer(token)
    });
    expect(reloaded.json().status).toBe("staged");
  });

  it("rejects invalid draft transitions and direct staging through PATCH", async () => {
    const { app } = await setup();
    const { token } = await registerAccount(app);

    const draft = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("transition") },
      payload: { title: "Draf", estimate_minutes: 20 }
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
    insertDefaultArea(app.db, {
      id: "area_other",
      accountId: "usr_other",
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
      tags: ["lain"],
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
      tags: ["lain"],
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
