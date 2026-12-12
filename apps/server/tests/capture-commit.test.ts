import type { CaptureResponse } from "@malamin/core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { insertApproval, insertPlanDraft, insertPlanRevision } from "../src/repositories/planning";
import {
  commitAgentCaptureProposal,
  type AgentCaptureProposal
} from "../src/services/capture-commit";
import { createTestApp, registerAccount, type TestApp } from "./support";

const NOW = "2026-12-12T00:00:00Z";
const PLAN_HASH = `sha256:${"a".repeat(64)}`;

let context: TestApp | null = null;

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

async function setup(): Promise<{ app: FastifyInstance; accountId: string }> {
  context = await createTestApp();
  await registerAccount(context.app);
  const user = context.app.db.query("SELECT id FROM users LIMIT 1").get() as
    | { id: string }
    | null;
  if (!user) throw new Error("registered account missing");
  return { app: context.app, accountId: user.id };
}

function seedActivePlan(app: FastifyInstance, accountId: string): void {
  const session = {
    id: "ses_capture_conflict",
    task_id: "tsk_capture_conflict",
    preparation_step_id: null,
    title: "Rapat tim",
    start_at: "2026-12-12T09:00:00Z",
    end_at: "2026-12-12T10:00:00Z",
    duration_minutes: 60,
    chunk_index: 1,
    chunk_count: 1,
    energy_requirement: "medium",
    reason: "Rapat rutin"
  };
  const draftId = "pln_capture_conflict";
  const approvalId = "apr_capture_conflict";

  insertPlanDraft(app.db, {
    id: draftId,
    account_id: accountId,
    status: "applied",
    planning_source: "deterministic",
    distribution: "auto",
    session_overrides_json: "[]",
    version: 1,
    plan_hash: PLAN_HASH,
    expected_context_version: 1,
    window_start_at: "2026-12-12T08:00:00Z",
    window_end_at: "2026-12-12T12:00:00Z",
    window_timezone: "UTC",
    current_energy: "medium",
    policy_json: "{}",
    task_ids_json: JSON.stringify([session.task_id]),
    preparation_steps_json: "[]",
    sessions_json: JSON.stringify([session]),
    reasons_json: "[]",
    assumptions_json: "[]",
    conflicts_json: "[]",
    alternatives_json: "[]",
    diff_json: "{}",
    expires_at: "2026-12-20T00:00:00Z",
    created_at: NOW,
    updated_at: NOW
  });
  insertApproval(app.db, {
    id: approvalId,
    account_id: accountId,
    draft_id: draftId,
    plan_hash: PLAN_HASH,
    expected_context_version: 1,
    scope: "plan_and_preparation",
    status: "consumed",
    token_hash: null,
    expires_at: "2026-12-20T00:00:00Z",
    decided_at: NOW,
    consumed_at: NOW,
    created_at: NOW
  });
  insertPlanRevision(app.db, {
    id: "rev_capture_conflict",
    account_id: accountId,
    revision_number: 1,
    source_draft_id: draftId,
    approval_id: approvalId,
    plan_hash: PLAN_HASH,
    context_version: 1,
    status: "active",
    planning_source: "deterministic",
    window_start_at: "2026-12-12T08:00:00Z",
    window_end_at: "2026-12-12T12:00:00Z",
    window_timezone: "UTC",
    task_ids_json: JSON.stringify([session.task_id]),
    preparation_steps_json: "[]",
    sessions_json: JSON.stringify([session]),
    reasons_json: "[]",
    assumptions_json: "[]",
    created_at: NOW,
    superseded_at: null
  });
}

function request(accountId: string): FastifyRequest {
  return {
    requestId: "req_capture_commit_test",
    auth: { accountId },
    method: "POST",
    url: "/v1/captures",
    startedAt: Date.now()
  } as unknown as FastifyRequest;
}

function commit(
  app: FastifyInstance,
  accountId: string,
  startAt: string,
  endAt: string
): CaptureResponse {
  const proposal: AgentCaptureProposal = {
    title: "Menulis laporan",
    tags: [],
    deadline: null,
    start_at: startAt,
    end_at: endAt,
    estimate_minutes: 60,
    priority: "medium",
    notes: "",
    assumptions: [],
    steps: []
  };
  return commitAgentCaptureProposal({
    db: app.db,
    request: request(accountId),
    accountId,
    proposal,
    providerStatus: "not_used",
    providerError: null,
    provider: null,
    model: null,
    toolsUsed: [],
    blockedTools: [],
    estimatedCostUsd: 0,
    thinkingChars: 0
  });
}

describe("commitAgentCaptureProposal plan conflicts", () => {
  it("rejects a capture window that overlaps the active plan revision", async () => {
    const { app, accountId } = await setup();
    seedActivePlan(app, accountId);

    let error: unknown;
    try {
      commit(app, accountId, "2026-12-12T09:30:00Z", "2026-12-12T10:30:00Z");
    } catch (caught) {
      error = caught;
    }

    expect(error).toMatchObject({
      code: "CONSTRAINT_VIOLATION",
      message: expect.stringContaining("Rapat tim")
    });
    const counts = app.db
      .query(
        `SELECT
          (SELECT COUNT(*) FROM task_drafts) AS drafts,
          (SELECT COUNT(*) FROM commitments) AS commitments`
      )
      .get();
    expect(counts).toEqual({ drafts: 0, commitments: 0 });
  });

  it("accepts a capture window outside the active plan revision", async () => {
    const { app, accountId } = await setup();
    seedActivePlan(app, accountId);

    const response = commit(app, accountId, "2026-12-12T13:00:00Z", "2026-12-12T14:00:00Z");

    expect(response.disposition).toBe("draft_created");
    expect(response.applied_commitment).not.toBeNull();
  });
});
