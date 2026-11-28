import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { afterEach, describe, expect, it } from "vitest";
import { Database } from "bun:sqlite";
import type { FastifyInstance } from "fastify";
import { EncryptedCredentialStore } from "../src/ai/credential-store";
import { createEnvMasterKeyProtector } from "../src/ai/env-key-protector";
import {
  bearer,
  createTestApp,
  idempotencyKey,
  registerAccount,
  TEST_MASTER_KEY,
  type TestApp
} from "./support";

let context: TestApp | null = null;

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

async function seedPlanningScenario(app: FastifyInstance, token: string) {
  // 1. Set availability with overnight quiet hours
  const availRes = await app.inject({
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
      weekly_windows: [
        { day: 4, start: "08:00", end: "22:00" } // Thursday 2026-11-26
      ]
    }
  });
  expect(availRes.statusCode).toBe(200);

  // 2. Add a commitment inside the day
  const commitRes = await app.inject({
    method: "POST",
    url: "/v1/commitments",
    headers: {
      ...bearer(token),
      "idempotency-key": idempotencyKey("cmt")
    },
    payload: {
      title: "Kuliah Sistem Operasi",
      start_at: "2026-11-26T04:00:00Z", // 11:00 WIB
      end_at: "2026-11-26T05:00:00Z" // 12:00 WIB
    }
  });
  expect(commitRes.statusCode).toBe(201);

  // 3. Create task draft and stage into a Task
  const draftRes = await app.inject({
    method: "POST",
    url: "/v1/task-drafts",
    headers: {
      ...bearer(token),
      "idempotency-key": idempotencyKey("tdr")
    },
    payload: {
      title: "Presentasi Arsitektur Perangkat Lunak",
      deadline: "2026-11-27T10:00:00Z",
      estimate_minutes: 90,
      priority: "high",
      energy_requirement: "medium"
    }
  });
  expect(draftRes.statusCode).toBe(201);
  const taskDraft = draftRes.json();

  const stageRes = await app.inject({
    method: "POST",
    url: `/v1/task-drafts/${taskDraft.id}/stage`,
    headers: {
      ...bearer(token),
      "idempotency-key": idempotencyKey("stg"),
      "if-match": draftRes.headers.etag as string
    }
  });
  expect(stageRes.statusCode).toBe(201);
  const task = stageRes.json();

  // 4. Create preparation proposal
  const propRes = await app.inject({
    method: "POST",
    url: "/v1/preparation-proposals",
    headers: {
      ...bearer(token),
      "idempotency-key": idempotencyKey("prp")
    },
    payload: {
      task_id: task.id,
      source: "template",
      steps: [
        {
          title: "Susun poin utama slide",
          estimated_minutes: 35,
          order: 1,
          energy_requirement: "low"
        },
        {
          title: "Latihan penyampaian",
          estimated_minutes: 40,
          order: 2,
          energy_requirement: "medium"
        }
      ]
    }
  });
  expect(propRes.statusCode).toBe(201);
  const proposal = propRes.json();

  return { task, proposal };
}

async function seedTaskWithProposal(
  app: FastifyInstance,
  token: string,
  prefix: string,
  title: string,
  steps: Array<{ title: string; estimated_minutes: number; order: number }>,
  overrides: { priority?: string; deadline?: string } = {}
) {
  const draftRes = await app.inject({
    method: "POST",
    url: "/v1/task-drafts",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey(`${prefix}-draft`) },
    payload: {
      title,
      deadline: overrides.deadline ?? "2026-11-27T10:00:00Z",
      estimate_minutes: steps.reduce((total, step) => total + step.estimated_minutes, 0),
      priority: overrides.priority ?? "medium",
      energy_requirement: "medium"
    }
  });
  expect(draftRes.statusCode).toBe(201);
  const taskDraft = draftRes.json();

  const stageRes = await app.inject({
    method: "POST",
    url: `/v1/task-drafts/${taskDraft.id}/stage`,
    headers: {
      ...bearer(token),
      "idempotency-key": idempotencyKey(`${prefix}-stage`),
      "if-match": draftRes.headers.etag as string
    }
  });
  expect(stageRes.statusCode).toBe(201);
  const task = stageRes.json();

  const proposalRes = await app.inject({
    method: "POST",
    url: "/v1/preparation-proposals",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey(`${prefix}-proposal`) },
    payload: { task_id: task.id, source: "template", steps }
  });
  expect(proposalRes.statusCode).toBe(201);
  return { task, proposal: proposalRes.json() };
}

async function createPlanDraftForTask(
  app: FastifyInstance,
  token: string,
  taskId: string,
  key = idempotencyKey("pln")
) {
  const response = await app.inject({
    method: "POST",
    url: "/v1/plans/drafts",
    headers: { ...bearer(token), "idempotency-key": key },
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
  expect(response.statusCode).toBe(201);
  return response.json();
}

async function approveAndApply(
  app: FastifyInstance,
  token: string,
  draft: { id: string; plan_hash: string; expected_context_version: number },
  prefix: string
) {
  const approveRes = await app.inject({
    method: "POST",
    url: `/v1/plans/drafts/${draft.id}/decision`,
    headers: { ...bearer(token), "idempotency-key": idempotencyKey(`${prefix}-approve`) },
    payload: {
      decision: "approve",
      plan_hash: draft.plan_hash,
      expected_context_version: draft.expected_context_version
    }
  });
  expect(approveRes.statusCode).toBe(200);
  const { approval } = approveRes.json();

  const applyRes = await app.inject({
    method: "POST",
    url: `/v1/plans/drafts/${draft.id}/apply`,
    headers: { ...bearer(token), "idempotency-key": idempotencyKey(`${prefix}-apply`) },
    payload: {
      draft_id: draft.id,
      plan_hash: draft.plan_hash,
      expected_context_version: draft.expected_context_version,
      approval_token: approval.approval_token
    }
  });
  expect(applyRes.statusCode).toBe(201);
  return applyRes.json();
}

describe("M2 deterministic planning, approval, revision, and reminder API", () => {
  it("completes full draft -> edit step -> plan draft -> approve -> apply -> revision + reminders flow", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z"); // 09:00 WIB Thursday
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task, proposal } = await seedPlanningScenario(app, token);

    // Edit first preparation step before approval
    const step0 = proposal.steps[0];
    const patchStepRes = await app.inject({
      method: "PATCH",
      url: `/v1/preparation-steps/${step0.id}`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("step-patch"),
        "if-match": `"v${step0.version}"`
      },
      payload: {
        title: "Susun kerangka slide inti",
        estimated_minutes: 40,
        status: "confirmed"
      }
    });
    expect(patchStepRes.statusCode).toBe(200);
    expect(patchStepRes.json().title).toBe("Susun kerangka slide inti");
    expect(patchStepRes.json().version).toBe(2);

    // Create deterministic plan draft
    const planDraftRes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("pln")
      },
      payload: {
        task_ids: [task.id],
        window: {
          start_at: "2026-11-26T03:00:00Z", // 10:00 WIB
          end_at: "2026-11-26T08:00:00Z", // 15:00 WIB
          timezone: "Asia/Jakarta"
        },
        current_energy: "medium"
      }
    });
    expect(planDraftRes.statusCode).toBe(201);
    const planDraft = planDraftRes.json();
    expect(planDraft.status).toBe("awaiting_approval");
    expect(planDraft.plan_hash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(planDraft.expires_at).toBe("2026-11-27T02:00:00Z");
    expect(planDraft.sessions).toHaveLength(2);
    expect(planDraft.conflicts).toHaveLength(0);

    // Verify GET /v1/plans/drafts/{draftId}
    const getDraftRes = await app.inject({
      method: "GET",
      url: `/v1/plans/drafts/${planDraft.id}`,
      headers: bearer(token)
    });
    expect(getDraftRes.statusCode).toBe(200);
    expect(getDraftRes.json().plan_hash).toBe(planDraft.plan_hash);

    // Approve draft (unified approval for steps + schedule)
    const approveRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planDraft.id}/decision`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("dec")
      },
      payload: {
        decision: "approve",
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version
      }
    });
    expect(approveRes.statusCode).toBe(200);
    const { approval } = approveRes.json();
    expect(approval.status).toBe("approved");
    expect(approval.scope).toBe("plan_and_preparation");
    expect(typeof approval.approval_token).toBe("string");

    // Apply draft atomically
    const applyRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planDraft.id}/apply`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("apply")
      },
      payload: {
        draft_id: planDraft.id,
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version,
        approval_token: approval.approval_token
      }
    });
    expect(applyRes.statusCode).toBe(201);
    const applied = applyRes.json();
    expect(applied.revision.status).toBe("active");
    expect(applied.revision.revision_number).toBe(1);
    expect(applied.reminders).toHaveLength(2);
    expect(applied.audit_event_id).toMatch(/^aud_/);

    // Replaying apply (same approval, fresh idempotency key) must return the real audit event
    const replayRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planDraft.id}/apply`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("apply-replay")
      },
      payload: {
        draft_id: planDraft.id,
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version,
        approval_token: approval.approval_token
      }
    });
    expect(replayRes.statusCode).toBe(201);
    const replayed = replayRes.json();
    expect(replayed.audit_event_id).toBe(applied.audit_event_id);
    expect(replayed.revision.id).toBe(applied.revision.id);

    // Verify revision readable via GET /v1/plan-revisions and GET /v1/plan-revisions/{revisionId}
    const listRevRes = await app.inject({
      method: "GET",
      url: "/v1/plan-revisions",
      headers: bearer(token)
    });
    expect(listRevRes.statusCode).toBe(200);
    expect(listRevRes.json().items).toHaveLength(1);

    const getRevRes = await app.inject({
      method: "GET",
      url: `/v1/plan-revisions/${applied.revision.id}`,
      headers: bearer(token)
    });
    expect(getRevRes.statusCode).toBe(200);
    expect(getRevRes.json().plan_hash).toBe(planDraft.plan_hash);

    // Verify reminders readable and snooze/dismiss only change reminder, never task or revision
    const listRemRes = await app.inject({
      method: "GET",
      url: "/v1/reminders",
      headers: bearer(token)
    });
    expect(listRemRes.statusCode).toBe(200);
    expect(listRemRes.json().items).toHaveLength(2);

    const reminder = listRemRes.json().items[0];
    const snoozeRes = await app.inject({
      method: "POST",
      url: `/v1/reminders/${reminder.id}/snooze`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("snooze"),
        "if-match": `"v${reminder.version}"`
      },
      payload: { minutes: 15 }
    });
    expect(snoozeRes.statusCode).toBe(200);
    expect(snoozeRes.json().status).toBe("snoozed");

    const dismissRes = await app.inject({
      method: "POST",
      url: `/v1/reminders/${reminder.id}/dismiss`,
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("dismiss"),
        "if-match": snoozeRes.headers.etag as string
      }
    });
    expect(dismissRes.statusCode).toBe(200);
    expect(dismissRes.json().status).toBe("dismissed");

    // Task must remain scheduled (dismiss never completes task)
    const taskRes = await app.inject({
      method: "GET",
      url: `/v1/tasks/${task.id}`,
      headers: bearer(token)
    });
    expect(taskRes.statusCode).toBe(200);
    expect(taskRes.json().status).toBe("scheduled");

    // Revision sessions unchanged after snooze/dismiss
    const revAfterRes = await app.inject({
      method: "GET",
      url: `/v1/plan-revisions/${applied.revision.id}`,
      headers: bearer(token)
    });
    expect(revAfterRes.json().sessions).toEqual(applied.revision.sessions);
  });

  it("rejects hash mismatch with 409 APPROVAL_REQUIRED", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedPlanningScenario(app, token);

    const draftRes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pln") },
      payload: {
        task_ids: [task.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T08:00:00Z",
          timezone: "Asia/Jakarta"
        },
        current_energy: "medium"
      }
    });
    const draft = draftRes.json();

    const approveRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("dec") },
      payload: {
        decision: "approve",
        plan_hash: draft.plan_hash,
        expected_context_version: draft.expected_context_version
      }
    });
    const { approval } = approveRes.json();

    const wrongHash = "sha256:" + "0".repeat(64);
    const applyRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("apply-bad-hash") },
      payload: {
        draft_id: draft.id,
        plan_hash: wrongHash,
        expected_context_version: draft.expected_context_version,
        approval_token: approval.approval_token
      }
    });

    expect(applyRes.statusCode).toBe(409);
    expect(applyRes.json().code).toBe("APPROVAL_REQUIRED");
  });

  it("rejects stale context version with 409 CONTEXT_VERSION_CONFLICT when planning context changes", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedPlanningScenario(app, token);

    const draftRes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pln") },
      payload: {
        task_ids: [task.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T08:00:00Z",
          timezone: "Asia/Jakarta"
        },
        current_energy: "medium"
      }
    });
    const draft = draftRes.json();

    const approveRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("dec") },
      payload: {
        decision: "approve",
        plan_hash: draft.plan_hash,
        expected_context_version: draft.expected_context_version
      }
    });
    const { approval } = approveRes.json();

    // Mutate planning-relevant context (add a new commitment) before apply
    const commitRes = await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cmt-new") },
      payload: {
        title: "Rapat Mendadak",
        start_at: "2026-11-26T06:00:00Z",
        end_at: "2026-11-26T06:30:00Z"
      }
    });
    expect(commitRes.statusCode).toBe(201);

    const applyRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("apply-stale") },
      payload: {
        draft_id: draft.id,
        plan_hash: draft.plan_hash,
        expected_context_version: draft.expected_context_version,
        approval_token: approval.approval_token
      }
    });

    expect(applyRes.statusCode).toBe(409);
    expect(applyRes.json().code).toBe("CONTEXT_VERSION_CONFLICT");
  });

  it("rejects expired approval with 409 APPROVAL_REQUIRED", async () => {
    let currentTime = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => currentTime });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedPlanningScenario(app, token);

    const draftRes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pln") },
      payload: {
        task_ids: [task.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T08:00:00Z",
          timezone: "Asia/Jakarta"
        },
        current_energy: "medium"
      }
    });
    const draft = draftRes.json();

    const approveRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("dec") },
      payload: {
        decision: "approve",
        plan_hash: draft.plan_hash,
        expected_context_version: draft.expected_context_version
      }
    });
    const { approval } = approveRes.json();

    // Advance clock past the 24 hour draft TTL
    currentTime = new Date("2026-11-27T02:01:00Z");

    const applyRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("apply-expired") },
      payload: {
        draft_id: draft.id,
        plan_hash: draft.plan_hash,
        expected_context_version: draft.expected_context_version,
        approval_token: approval.approval_token
      }
    });

    expect(applyRes.statusCode).toBe(409);
    expect(applyRes.json().code).toBe("APPROVAL_REQUIRED");
  });

  it("rolls back revision, reminders, and audit atomically on injected storage failure", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedPlanningScenario(app, token);

    const draftRes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pln") },
      payload: {
        task_ids: [task.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T08:00:00Z",
          timezone: "Asia/Jakarta"
        },
        current_energy: "medium"
      }
    });
    const draft = draftRes.json();

    const approveRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("dec") },
      payload: {
        decision: "approve",
        plan_hash: draft.plan_hash,
        expected_context_version: draft.expected_context_version
      }
    });
    const { approval } = approveRes.json();

    // Inject a storage failure right when the final audit event of plan.apply is written
    app.db.exec(`
      CREATE TRIGGER fail_audit_on_plan_apply
      BEFORE INSERT ON audit_events
      WHEN NEW.action = 'plan.apply'
      BEGIN
        SELECT RAISE(ABORT, 'injected storage failure');
      END;
    `);

    const applyRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("apply-fail") },
      payload: {
        draft_id: draft.id,
        plan_hash: draft.plan_hash,
        expected_context_version: draft.expected_context_version,
        approval_token: approval.approval_token
      }
    });

    expect(applyRes.statusCode).toBe(500);
    expect(applyRes.json().code).toBe("STORAGE_FAILURE");

    // Verify full rollback: 0 revisions, 0 reminders, draft still awaiting_approval
    const revList = await app.inject({
      method: "GET",
      url: "/v1/plan-revisions",
      headers: bearer(token)
    });
    expect(revList.json().items).toHaveLength(0);

    const remList = await app.inject({
      method: "GET",
      url: "/v1/reminders",
      headers: bearer(token)
    });
    expect(remList.json().items).toHaveLength(0);

    const draftAfter = await app.inject({
      method: "GET",
      url: `/v1/plans/drafts/${draft.id}`,
      headers: bearer(token)
    });
    expect(draftAfter.json().status).toBe("awaiting_approval");
    expect(app.db.query("SELECT context_version FROM planning_contexts").get()).toEqual({
      context_version: draft.expected_context_version
    });
  });

  it("never derives reminders from a rejected draft and invalidates old approval on request_changes", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedPlanningScenario(app, token);

    // Draft 1 -> reject
    const draft1Res = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pln-rej") },
      payload: {
        task_ids: [task.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T08:00:00Z",
          timezone: "Asia/Jakarta"
        },
        current_energy: "medium"
      }
    });
    const draft1 = draft1Res.json();

    const rejectRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft1.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("dec-rej") },
      payload: {
        decision: "reject",
        plan_hash: draft1.plan_hash,
        expected_context_version: draft1.expected_context_version
      }
    });
    expect(rejectRes.statusCode).toBe(200);
    expect(rejectRes.json().draft.status).toBe("rejected");

    const remAfterReject = await app.inject({
      method: "GET",
      url: "/v1/reminders",
      headers: bearer(token)
    });
    expect(remAfterReject.json().items).toHaveLength(0);

    // Draft 2 -> approve -> request_changes -> old approval rejected on apply
    const draft2Res = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pln-rc") },
      payload: {
        task_ids: [task.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T08:00:00Z",
          timezone: "Asia/Jakarta"
        },
        current_energy: "medium"
      }
    });
    const draft2 = draft2Res.json();

    const approve2Res = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft2.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("dec-app2") },
      payload: {
        decision: "approve",
        plan_hash: draft2.plan_hash,
        expected_context_version: draft2.expected_context_version
      }
    });
    const oldToken = approve2Res.json().approval.approval_token;

    const rcRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft2.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("dec-rc") },
      payload: {
        decision: "request_changes",
        plan_hash: draft2.plan_hash,
        expected_context_version: draft2.expected_context_version,
        changes: {
          current_energy: "low"
        }
      }
    });
    expect(rcRes.statusCode).toBe(200);
    const updatedDraft2 = rcRes.json().draft;
    expect(updatedDraft2.version).toBe(2);
    expect(updatedDraft2.plan_hash).not.toBe(draft2.plan_hash);

    // Old approval token cannot apply new draft version
    const staleApply = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft2.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("apply-old-tok") },
      payload: {
        draft_id: draft2.id,
        plan_hash: updatedDraft2.plan_hash,
        expected_context_version: updatedDraft2.expected_context_version,
        approval_token: oldToken
      }
    });
    expect(staleApply.statusCode).toBe(409);
    expect(staleApply.json().code).toBe("APPROVAL_REQUIRED");
  });

  it("replan supersedes old revision and cancels old reminders on apply", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedPlanningScenario(app, token);

    // Initial plan -> approve -> apply
    const d1 = (
      await app.inject({
        method: "POST",
        url: "/v1/plans/drafts",
        headers: { ...bearer(token), "idempotency-key": idempotencyKey("pln1") },
        payload: {
          task_ids: [task.id],
          window: {
            start_at: "2026-11-26T03:00:00Z",
            end_at: "2026-11-26T08:00:00Z",
            timezone: "Asia/Jakarta"
          },
          current_energy: "medium"
        }
      })
    ).json();

    const a1 = (
      await app.inject({
        method: "POST",
        url: `/v1/plans/drafts/${d1.id}/decision`,
        headers: { ...bearer(token), "idempotency-key": idempotencyKey("dec1") },
        payload: {
          decision: "approve",
          plan_hash: d1.plan_hash,
          expected_context_version: d1.expected_context_version
        }
      })
    ).json().approval;

    const rev1 = (
      await app.inject({
        method: "POST",
        url: `/v1/plans/drafts/${d1.id}/apply`,
        headers: { ...bearer(token), "idempotency-key": idempotencyKey("app1") },
        payload: {
          draft_id: d1.id,
          plan_hash: d1.plan_hash,
          expected_context_version: d1.expected_context_version,
          approval_token: a1.approval_token
        }
      })
    ).json().revision;

    // Replan with shifted window
    const replanRes = await app.inject({
      method: "POST",
      url: "/v1/replans",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("replan") },
      payload: {
        reason: "Ada gangguan mendadak di pagi hari",
        window: {
          start_at: "2026-11-26T05:30:00Z",
          end_at: "2026-11-26T09:30:00Z",
          timezone: "Asia/Jakarta"
        },
        current_energy: "medium"
      }
    });
    expect(replanRes.statusCode).toBe(201);
    const d2 = replanRes.json();
    expect(d2.diff.before).toHaveLength(2);
    expect(d2.diff.after).toHaveLength(2);

    const a2 = (
      await app.inject({
        method: "POST",
        url: `/v1/plans/drafts/${d2.id}/decision`,
        headers: { ...bearer(token), "idempotency-key": idempotencyKey("dec2") },
        payload: {
          decision: "approve",
          plan_hash: d2.plan_hash,
          expected_context_version: d2.expected_context_version
        }
      })
    ).json().approval;

    const apply2Res = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${d2.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("app2") },
      payload: {
        draft_id: d2.id,
        plan_hash: d2.plan_hash,
        expected_context_version: d2.expected_context_version,
        approval_token: a2.approval_token
      }
    });
    expect(apply2Res.statusCode).toBe(201);
    expect(apply2Res.json().revision.revision_number).toBe(2);

    // Old revision is now superseded
    const oldRev = (
      await app.inject({
        method: "GET",
        url: `/v1/plan-revisions/${rev1.id}`,
        headers: bearer(token)
      })
    ).json();
    expect(oldRev.status).toBe("superseded");

    // Old reminders are cancelled, new reminders are scheduled
    const cancelledRems = (
      await app.inject({
        method: "GET",
        url: "/v1/reminders?status=cancelled",
        headers: bearer(token)
      })
    ).json().items;
    expect(cancelledRems).toHaveLength(2);

    const scheduledRems = (
      await app.inject({
        method: "GET",
        url: "/v1/reminders?status=scheduled",
        headers: bearer(token)
      })
    ).json().items;
    expect(scheduledRems).toHaveLength(2);
    expect(scheduledRems.every((r: { revision_id: string }) => r.revision_id === apply2Res.json().revision.id)).toBe(
      true
    );
  });
});

describe("M2 planning regression coverage", () => {
  it("preserves unrelated active sessions when a second single-task plan is approved", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task: taskA } = await seedPlanningScenario(app, token);

    const draftA = await createPlanDraftForTask(app, token, taskA.id);
    await approveAndApply(app, token, draftA, "plan-a");

    const { task: taskB } = await seedTaskWithProposal(app, token, "task-b", "Menulis laporan praktikum", [
      { title: "Menyusun hasil pengamatan", estimated_minutes: 30, order: 1 },
      { title: "Merevisi kesimpulan", estimated_minutes: 30, order: 2 }
    ]);

    const draftB = await createPlanDraftForTask(app, token, taskB.id);
    expect(draftB.task_ids).toEqual(expect.arrayContaining([taskA.id, taskB.id]));
    expect(new Set(draftB.sessions.map((session: { task_id: string }) => session.task_id))).toEqual(
      new Set([taskA.id, taskB.id])
    );

    const appliedB = await approveAndApply(app, token, draftB, "plan-b");
    expect(appliedB.revision.revision_number).toBe(2);
    expect(appliedB.revision.task_ids).toEqual(expect.arrayContaining([taskA.id, taskB.id]));
    expect(new Set(appliedB.revision.sessions.map((session: { task_id: string }) => session.task_id))).toEqual(
      new Set([taskA.id, taskB.id])
    );

    const scheduledReminders = (
      await app.inject({
        method: "GET",
        url: "/v1/reminders?status=scheduled",
        headers: bearer(token)
      })
    ).json().items;
    expect(new Set(scheduledReminders.map((reminder: { task_id: string }) => reminder.task_id))).toEqual(
      new Set([taskA.id, taskB.id])
    );

    const taskARes = await app.inject({
      method: "GET",
      url: `/v1/tasks/${taskA.id}`,
      headers: bearer(token)
    });
    expect(taskARes.statusCode).toBe(200);
    expect(taskARes.json().status).toBe("scheduled");
  });

  it("pulls a later-deadline active task into the draft when a new urgent task needs room", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task: taskA } = await seedPlanningScenario(app, token);

    const draftA = await createPlanDraftForTask(app, token, taskA.id);
    await approveAndApply(app, token, draftA, "reschedule-a");

    const { task: taskB } = await seedTaskWithProposal(
      app,
      token,
      "reschedule-b",
      "Ujian mendesak",
      [{ title: "Review materi ujian", estimated_minutes: 45, order: 1 }],
      { priority: "high", deadline: "2026-11-27T05:00:00Z" }
    );

    const draftB = await createPlanDraftForTask(app, token, taskB.id, idempotencyKey("reschedule-b-plan"));
    expect(draftB.task_ids).toEqual(expect.arrayContaining([taskA.id, taskB.id]));
    expect(new Set(draftB.sessions.map((session: { task_id: string }) => session.task_id))).toEqual(
      new Set([taskA.id, taskB.id])
    );
    expect(draftB.assumptions.join(" ")).toContain("dijadwalkan ulang");
  });

  it("loads preparation steps only from the latest proposal when steps are omitted", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedPlanningScenario(app, token);

    const latestProposalRes = await app.inject({
      method: "POST",
      url: "/v1/preparation-proposals",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("latest-proposal") },
      payload: {
        task_id: task.id,
        source: "template",
        steps: [{ title: "Gunakan kerangka terbaru", estimated_minutes: 45, order: 1 }]
      }
    });
    expect(latestProposalRes.statusCode).toBe(201);

    const draft = await createPlanDraftForTask(app, token, task.id);
    expect(draft.preparation_steps).toHaveLength(1);
    expect(draft.preparation_steps[0].title).toBe("Gunakan kerangka terbaru");
  });

  it("does not persist plaintext approval tokens in idempotency responses", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedPlanningScenario(app, token);
    const draft = await createPlanDraftForTask(app, token, task.id);
    const decisionKey = idempotencyKey("approval-token-check");

    const approveRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": decisionKey },
      payload: {
        decision: "approve",
        plan_hash: draft.plan_hash,
        expected_context_version: draft.expected_context_version
      }
    });
    expect(approveRes.statusCode).toBe(200);
    expect(typeof approveRes.json().approval.approval_token).toBe("string");

    const db = new Database(context.databasePath);
    try {
      const cached = db
        .query("SELECT response_body FROM idempotency_keys WHERE path = ? AND key = ?")
        .get(`/v1/plans/drafts/${draft.id}/decision`, decisionKey);
      expect(cached).toBeNull();
    } finally {
      db.close();
    }
  });

  it("defaults distribution to 'auto', supports session_overrides (pinned_sessions) on drafts & request_changes, and rejects invalid overrides with 422", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);

    // Task with 2 steps totaling 100 minutes (>60m) and multi-day window (3 days) -> auto spreads across days
    const { task: taskWithSteps, proposal } = await seedTaskWithProposal(
      app,
      token,
      "auto-spread",
      "Proyek Riset",
      [
        { title: "Kumpulkan data", estimated_minutes: 50, order: 1 },
        { title: "Analisis hasil", estimated_minutes: 50, order: 2 }
      ]
    );

    const autoDraftRes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("auto-pln") },
      payload: {
        task_ids: [taskWithSteps.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-28T14:00:00Z",
          timezone: "Asia/Jakarta"
        }
      }
    });
    expect(autoDraftRes.statusCode).toBe(201);
    const autoDraft = autoDraftRes.json();
    expect(autoDraft.current_energy).toBe("medium");
    expect(autoDraft.sessions).toHaveLength(2);
    const localDays = new Set(
      autoDraft.sessions.map((s: { start_at: string }) => s.start_at.slice(0, 10))
    );
    expect(localDays.size).toBe(2);

    // Invalid override: non-null preparation_step_id mismatch -> 422 VALIDATION_FAILED
    const invalidOverrideRes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pin-invalid") },
      payload: {
        task_ids: [taskWithSteps.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T10:00:00Z",
          timezone: "Asia/Jakarta"
        },
        session_overrides: [
          {
            task_id: taskWithSteps.id,
            preparation_step_id: null,
            start_at: "2026-11-26T04:00:00Z"
          }
        ]
      }
    });
    expect(invalidOverrideRes.statusCode).toBe(422);
    expect(invalidOverrideRes.json().code).toBe("VALIDATION_FAILED");

    // Valid pinned override outside initial window (before deadline 2026-11-27T10:00:00Z) expands saved draft.window
    const pinnedStartOutside = "2026-11-27T02:00:00Z";
    const pinnedDraftRes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pin-valid") },
      payload: {
        task_ids: [taskWithSteps.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T10:00:00Z",
          timezone: "Asia/Jakarta"
        },
        session_overrides: [
          {
            task_id: taskWithSteps.id,
            preparation_step_id: proposal.steps[0].id,
            start_at: pinnedStartOutside
          }
        ]
      }
    });
    expect(pinnedDraftRes.statusCode).toBe(201);
    const pinnedDraft = pinnedDraftRes.json();
    const pinnedSession = pinnedDraft.sessions.find(
      (s: { preparation_step_id: string | null }) => s.preparation_step_id === proposal.steps[0].id
    );
    expect(pinnedSession.start_at).toBe(pinnedStartOutside);
    expect(Date.parse(pinnedDraft.window.end_at)).toBeGreaterThanOrEqual(
      Date.parse("2026-11-27T02:50:00Z")
    );

    // Approve first, then request_changes with new session_overrides -> invalidates old approval & updates pinned session
    const approveRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${pinnedDraft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pin-app-old") },
      payload: {
        decision: "approve",
        plan_hash: pinnedDraft.plan_hash,
        expected_context_version: pinnedDraft.expected_context_version
      }
    });
    expect(approveRes.statusCode).toBe(200);
    const oldToken = approveRes.json().approval.approval_token as string;

    const newPinnedStart = "2026-11-27T05:00:00Z";
    const rcRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${pinnedDraft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pin-rc") },
      payload: {
        decision: "request_changes",
        plan_hash: pinnedDraft.plan_hash,
        expected_context_version: pinnedDraft.expected_context_version,
        changes: {
          session_overrides: [
            {
              task_id: taskWithSteps.id,
              preparation_step_id: proposal.steps[1].id,
              start_at: newPinnedStart
            }
          ]
        }
      }
    });
    expect(rcRes.statusCode).toBe(200);
    const updatedDraft = rcRes.json().draft;
    expect(updatedDraft.plan_hash).not.toBe(pinnedDraft.plan_hash);
    const updatedSession = updatedDraft.sessions.find(
      (s: { preparation_step_id: string | null }) => s.preparation_step_id === proposal.steps[1].id
    );
    expect(updatedSession.start_at).toBe(newPinnedStart);
    expect(Date.parse(updatedDraft.window.end_at)).toBeGreaterThanOrEqual(
      Date.parse("2026-11-27T05:50:00Z")
    );

    const staleApply = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${pinnedDraft.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pin-stale-apply") },
      payload: {
        draft_id: pinnedDraft.id,
        plan_hash: updatedDraft.plan_hash,
        expected_context_version: updatedDraft.expected_context_version,
        approval_token: oldToken
      }
    });
    expect(staleApply.statusCode).toBe(409);
  });

  it("inherits distribution and pins on request_changes unless explicitly replaced", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-26T02:00:00Z") });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task, proposal } = await seedTaskWithProposal(
      app,
      token,
      "inherit-options",
      "Proyek Riset",
      [
        { title: "Kumpulkan data", estimated_minutes: 50, order: 1 },
        { title: "Analisis hasil", estimated_minutes: 50, order: 2 }
      ]
    );
    const sessionOverrides = [
      {
        task_id: task.id,
        preparation_step_id: proposal.steps[0].id,
        start_at: "2026-11-26T04:00:00Z"
      }
    ];
    const created = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("inherit-create") },
      payload: {
        task_ids: [task.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-28T14:00:00Z",
          timezone: "Asia/Jakarta"
        },
        distribution: "same_day",
        session_overrides: sessionOverrides
      }
    });
    expect(created.statusCode).toBe(201);
    const draft = created.json();
    expect(draft.distribution).toBe("same_day");
    expect(draft.session_overrides).toEqual(sessionOverrides);

    const inherited = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("inherit-window") },
      payload: {
        decision: "request_changes",
        plan_hash: draft.plan_hash,
        expected_context_version: draft.expected_context_version,
        changes: {
          window: { ...draft.window, end_at: "2026-11-28T15:00:00Z" }
        }
      }
    });
    expect(inherited.statusCode).toBe(200);
    const inheritedDraft = inherited.json().draft;
    expect(inheritedDraft.distribution).toBe("same_day");
    expect(inheritedDraft.session_overrides).toEqual(sessionOverrides);
    expect(
      inheritedDraft.sessions.find(
        (session: { preparation_step_id: string }) =>
          session.preparation_step_id === proposal.steps[0].id
      ).start_at
    ).toBe("2026-11-26T04:00:00Z");
    expect(
      new Set(
        inheritedDraft.sessions.map((session: { start_at: string }) =>
          new Intl.DateTimeFormat("sv-SE", {
            timeZone: "Asia/Jakarta",
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
          }).format(new Date(session.start_at))
        )
      ).size
    ).toBe(1);

    const replaced = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("inherit-replace") },
      payload: {
        decision: "request_changes",
        plan_hash: inheritedDraft.plan_hash,
        expected_context_version: inheritedDraft.expected_context_version,
        changes: { distribution: "spread_days", session_overrides: [] }
      }
    });
    expect(replaced.statusCode).toBe(200);
    const replacedDraft = replaced.json().draft;
    expect(replacedDraft.distribution).toBe("spread_days");
    expect(replacedDraft.session_overrides).toEqual([]);
  });
});

describe("AI-led plan authoring", () => {
  async function setupAiPlanning() {
    const tempBase = await createTestApp();
    const credentials = new EncryptedCredentialStore(
      tempBase.credentialsDir,
      createEnvMasterKeyProtector(TEST_MASTER_KEY)
    );
    const faux = fauxProvider({
      provider: "faux-ai",
      models: [{ id: "faux-chat-1", name: "Faux Chat 1", contextWindow: 32_000 }],
      tokensPerSecond: 100000
    });
    const models = builtinModels({ credentials });
    models.setProvider(faux.provider);
    await tempBase.close();

    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T02:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ai-plan-cred") },
      payload: { api_key: "sk-faux-ai-plan-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ai-plan-selection") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });
    return { app, token, faux };
  }

  it("retries an invalid candidate and preserves explicit model-authored sessions", async () => {
    const { app, token, faux } = await setupAiPlanning();
    const { task, proposal } = await seedPlanningScenario(app, token);
    const [first, second] = proposal.steps;
    const invalidCandidate = {
      sessions: [
        {
          task_id: task.id,
          preparation_step_id: null,
          title: task.title,
          start_at: "2026-11-26T06:00:00Z",
          end_at: "2026-11-26T06:45:00Z",
          duration_minutes: 45,
          chunk_index: 1,
          chunk_count: 1,
          energy_requirement: "medium",
          reason: "Jadwal awal yang belum lengkap."
        }
      ],
      reasons: ["Kandidat awal."],
      assumptions: [],
      conflicts: [],
      alternatives: []
    };
    const validCandidate = {
      sessions: [
        {
          task_id: task.id,
          preparation_step_id: first.id,
          title: first.title,
          start_at: "2026-11-26T06:00:00Z",
          end_at: "2026-11-26T06:35:00Z",
          duration_minutes: 35,
          chunk_index: 1,
          chunk_count: 1,
          energy_requirement: "medium",
          reason: "Menyiapkan kerangka presentasi."
        },
        {
          task_id: task.id,
          preparation_step_id: second.id,
          title: second.title,
          start_at: "2026-11-26T06:45:00Z",
          end_at: "2026-11-26T07:25:00Z",
          duration_minutes: 40,
          chunk_index: 1,
          chunk_count: 1,
          energy_requirement: "medium",
          reason: "Menyelesaikan materi presentasi."
        }
      ],
      reasons: ["Dua langkah ditempatkan berurutan dengan jeda."],
      assumptions: ["Materi sudah tersedia."],
      conflicts: [],
      alternatives: []
    };
    faux.setResponses([
      fauxAssistantMessage(
        [fauxToolCall("submit_plan", invalidCandidate, { id: "tc_plan_invalid" })],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage(
        [fauxToolCall("submit_plan", validCandidate, { id: "tc_plan_valid" })],
        { stopReason: "toolUse" }
      )
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ai-plan-valid") },
      payload: {
        task_ids: [task.id],
        preparation_steps: proposal.steps.map((step: {
          id: string;
          task_id: string;
          title: string;
          estimated_minutes: number;
          order: number;
          energy_requirement: string;
        }) => ({
          id: step.id,
          task_id: step.task_id,
          title: step.title,
          estimated_minutes: step.estimated_minutes,
          order: step.order,
          energy_requirement: step.energy_requirement
        })),
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T08:00:00Z",
          timezone: "Asia/Jakarta"
        },
        current_energy: "medium",
        planning_mode: "ai"
      }
    });

    expect(res.statusCode, JSON.stringify(res.json())).toBe(201);
    const draft = res.json();
    expect(draft.planning_source).toBe("ai");
    expect(draft.sessions.map((session: { preparation_step_id: string | null }) => session.preparation_step_id))
      .toEqual([first.id, second.id]);
    expect(draft.sessions[0]).toMatchObject({
      start_at: "2026-11-26T06:00:00.000Z",
      end_at: "2026-11-26T06:35:00.000Z",
      reason: "Menyiapkan kerangka presentasi."
    });
    expect(draft.sessions[0].id).toMatch(/^ses_ai_/);
    expect(draft.reasons).toContain("Dua langkah ditempatkan berurutan dengan jeda.");
    expect(faux.state.callCount).toBe(2);

    const changed = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ai-request-changes") },
      payload: {
        decision: "request_changes",
        plan_hash: draft.plan_hash,
        expected_context_version: draft.expected_context_version,
        changes: { window: draft.window }
      }
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().draft.planning_source).toBe("deterministic");
    expect(faux.state.callCount).toBe(2);
  });

  it("falls back deterministically in auto mode when every candidate is invalid", async () => {
    const { app, token, faux } = await setupAiPlanning();
    const { task, proposal } = await seedPlanningScenario(app, token);
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "submit_plan",
            {
              sessions: [
                {
                  task_id: task.id,
                  preparation_step_id: null,
                  title: task.title,
                  start_at: "2026-11-26T06:00:00Z",
                  end_at: "2026-11-26T06:45:00Z",
                  duration_minutes: 45,
                  chunk_index: 1,
                  chunk_count: 1,
                  energy_requirement: "medium",
                  reason: "Kandidat tanpa langkah persiapan."
                }
              ],
              reasons: [],
              assumptions: [],
              conflicts: [],
              alternatives: []
            },
            { id: "tc_plan_invalid_only" }
          )
        ],
        { stopReason: "toolUse" }
      )
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ai-plan-fallback") },
      payload: {
        task_ids: [task.id],
        preparation_steps: proposal.steps.map((step: {
          id: string;
          task_id: string;
          title: string;
          estimated_minutes: number;
          order: number;
          energy_requirement: string;
        }) => ({
          id: step.id,
          task_id: step.task_id,
          title: step.title,
          estimated_minutes: step.estimated_minutes,
          order: step.order,
          energy_requirement: step.energy_requirement
        })),
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T08:00:00Z",
          timezone: "Asia/Jakarta"
        },
        current_energy: "medium"
      }
    });

    expect(res.statusCode).toBe(201);
    const draft = res.json();
    expect(draft.planning_source).toBe("deterministic");
    expect(draft.assumptions.some((assumption: string) => assumption.includes("AI"))).toBe(true);
    expect(faux.state.callCount).toBe(2);
  });
});

describe("planning audit regressions", () => {
  it("rejects duplicate preparation steps before deterministic or AI planning", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task, proposal } = await seedPlanningScenario(app, token);
    const duplicate = proposal.steps[0];

    for (const planningMode of ["deterministic", "ai"]) {
      const response = await app.inject({
        method: "POST",
        url: "/v1/plans/drafts",
        headers: { ...bearer(token), "idempotency-key": idempotencyKey(`duplicate-${planningMode}`) },
        payload: {
          task_ids: [task.id],
          preparation_steps: [duplicate, duplicate],
          window: {
            start_at: "2026-11-26T03:00:00Z",
            end_at: "2026-11-26T08:00:00Z",
            timezone: "Asia/Jakarta"
          },
          planning_mode: planningMode
        }
      });

      expect(response.statusCode).toBe(422);
      expect(response.json().code).toBe("VALIDATION_FAILED");
    }

    const draft = await createPlanDraftForTask(app, token, task.id);
    const changed = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("duplicate-request-changes") },
      payload: {
        decision: "request_changes",
        plan_hash: draft.plan_hash,
        expected_context_version: draft.expected_context_version,
        changes: { preparation_steps: [duplicate, duplicate] }
      }
    });
    expect(changed.statusCode).toBe(422);
    expect(changed.json().code).toBe("VALIDATION_FAILED");
  });

  it("keeps request_changes without changes approvable and records the note", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedPlanningScenario(app, token);
    const draft = await createPlanDraftForTask(app, token, task.id);
    const note = "Tinjau ulang urutan tanpa mengubah data.";

    const changed = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("request-changes-note") },
      payload: {
        decision: "request_changes",
        plan_hash: draft.plan_hash,
        expected_context_version: draft.expected_context_version,
        note
      }
    });

    expect(changed.statusCode).toBe(200);
    const updatedDraft = changed.json().draft;
    expect(updatedDraft.status).toBe("awaiting_approval");
    expect(updatedDraft.reasons).toContain(`Catatan perubahan: ${note}`);

    const applied = await approveAndApply(app, token, updatedDraft, "request-changes-note");
    expect(applied.revision.source_draft_id).toBe(draft.id);
  });

  it("bumps context on apply so an older approved draft cannot supersede it", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedPlanningScenario(app, token);
    const draftA = await createPlanDraftForTask(app, token, task.id, idempotencyKey("stale-draft-a"));
    const draftB = await createPlanDraftForTask(app, token, task.id, idempotencyKey("stale-draft-b"));
    const approvalTokens = new Map<string, string>();

    for (const draft of [draftA, draftB]) {
      const approved = await app.inject({
        method: "POST",
        url: `/v1/plans/drafts/${draft.id}/decision`,
        headers: { ...bearer(token), "idempotency-key": idempotencyKey(`stale-approve-${draft.id}`) },
        payload: {
          decision: "approve",
          plan_hash: draft.plan_hash,
          expected_context_version: draft.expected_context_version
        }
      });
      expect(approved.statusCode).toBe(200);
      approvalTokens.set(draft.id, approved.json().approval.approval_token);
    }

    const appliedA = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draftA.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("stale-apply-a") },
      payload: {
        draft_id: draftA.id,
        plan_hash: draftA.plan_hash,
        expected_context_version: draftA.expected_context_version,
        approval_token: approvalTokens.get(draftA.id)
      }
    });
    expect(appliedA.statusCode).toBe(201);
    expect(appliedA.json().revision.context_version).toBe(draftA.expected_context_version + 1);

    const staleApply = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${draftB.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("stale-apply-b") },
      payload: {
        draft_id: draftB.id,
        plan_hash: draftB.plan_hash,
        expected_context_version: draftB.expected_context_version,
        approval_token: approvalTokens.get(draftB.id)
      }
    });
    expect(staleApply.statusCode).toBe(409);
    expect(staleApply.json().code).toBe("CONTEXT_VERSION_CONFLICT");

    const revisions = await app.inject({
      method: "GET",
      url: "/v1/plan-revisions",
      headers: bearer(token)
    });
    expect(revisions.json().items).toHaveLength(1);
    expect(revisions.json().items[0].source_draft_id).toBe(draftA.id);
  });

  it("rolls back draft, audit, and idempotency record together on storage failure", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedPlanningScenario(app, token);
    const key = idempotencyKey("atomic-draft-create");
    app.db.exec(`
      CREATE TRIGGER fail_audit_on_plan_draft_create
      BEFORE INSERT ON audit_events
      WHEN NEW.action = 'plan_draft.create'
      BEGIN
        SELECT RAISE(ABORT, 'injected storage failure');
      END;
    `);

    const response = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": key },
      payload: {
        task_ids: [task.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T08:00:00Z",
          timezone: "Asia/Jakarta"
        }
      }
    });

    expect(response.statusCode).toBe(500);
    expect(response.json().code).toBe("STORAGE_FAILURE");
    const counts = app.db.query(`
      SELECT
        (SELECT COUNT(*) FROM plan_drafts) AS drafts,
        (SELECT COUNT(*) FROM audit_events WHERE action = 'plan_draft.create') AS audits,
        (SELECT COUNT(*) FROM idempotency_keys WHERE key = ?) AS idempotency_records
    `).get(key) as { drafts: number; audits: number; idempotency_records: number };
    expect(counts).toEqual({ drafts: 0, audits: 0, idempotency_records: 0 });
  });

  it("rechecks planning context inside the draft commit before inserting", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    let mutateContextOnClock = false;
    context = await createTestApp({
      clock: () => {
        if (mutateContextOnClock) {
          mutateContextOnClock = false;
          context!.app.db.prepare(
            "UPDATE planning_contexts SET context_version = context_version + 1, updated_at = ?"
          ).run(fixedNow.toISOString());
        }
        return fixedNow;
      }
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedPlanningScenario(app, token);
    const before = app.db.query("SELECT context_version FROM planning_contexts").get() as {
      context_version: number;
    };
    mutateContextOnClock = true;

    const response = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("draft-context-recheck") },
      payload: {
        task_ids: [task.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T08:00:00Z",
          timezone: "Asia/Jakarta"
        }
      }
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("CONTEXT_VERSION_CONFLICT");
    const after = app.db.query("SELECT context_version FROM planning_contexts").get() as {
      context_version: number;
    };
    expect(after.context_version).toBe(before.context_version + 1);
    expect(app.db.query("SELECT COUNT(*) AS count FROM plan_drafts").get()).toEqual({ count: 0 });
  });

  it("allows overdue recovery plans with warning deadline conflicts to be applied", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task } = await seedTaskWithProposal(
      app,
      token,
      "overdue-recovery",
      "Menyelesaikan tugas terlewat",
      [{ title: "Kerjakan kembali", estimated_minutes: 30, order: 1 }],
      { deadline: "2026-11-26T01:00:00Z" }
    );
    const draft = await createPlanDraftForTask(app, token, task.id);

    expect(draft.conflicts).toContainEqual(
      expect.objectContaining({ code: "DEADLINE_VIOLATION", severity: "warning" })
    );
    expect(draft.conflicts.some((conflict: { severity: string }) => conflict.severity === "blocking")).toBe(false);
    const applied = await approveAndApply(app, token, draft, "overdue-recovery");
    expect(applied.revision.status).toBe("active");
  });

  it("keeps manual pinned-conflict warnings approvable without wholesale revalidation", async () => {
    const fixedNow = new Date("2026-11-26T02:00:00Z");
    context = await createTestApp({ clock: () => fixedNow });
    const { app } = context;
    const { token } = await registerAccount(app);
    const { task, proposal } = await seedPlanningScenario(app, token);

    const response = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pinned-warning-approval") },
      payload: {
        task_ids: [task.id],
        window: {
          start_at: "2026-11-26T03:00:00Z",
          end_at: "2026-11-26T08:00:00Z",
          timezone: "Asia/Jakarta"
        },
        session_overrides: [
          {
            task_id: task.id,
            preparation_step_id: proposal.steps[0].id,
            start_at: "2026-11-26T04:15:00Z"
          }
        ]
      }
    });

    expect(response.statusCode).toBe(201);
    const draft = response.json();
    expect(draft.conflicts).toContainEqual(
      expect.objectContaining({ code: "PINNED_CONFLICT", severity: "warning" })
    );
    const applied = await approveAndApply(app, token, draft, "pinned-warning-approval");
    expect(applied.revision.status).toBe("active");
  });
});
