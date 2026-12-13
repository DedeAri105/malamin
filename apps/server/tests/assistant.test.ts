import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  type FauxProviderHandle
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { afterEach, describe, expect, it } from "vitest";
import { EncryptedCredentialStore } from "../src/ai/credential-store";
import { createEnvMasterKeyProtector } from "../src/ai/env-key-protector";
import { listAuditEvents } from "../src/repositories/platform";
import {
  bearer,
  createTestApp,
  idempotencyKey,
  registerAccount,
  TEST_MASTER_KEY,
  TEST_TIMEZONE,
  type TestApp
} from "./support";

const NOW = "2026-12-12T03:00:00Z"; // Sabtu 10.00 WIB
const TIMEZONE = TEST_TIMEZONE;

let context: TestApp | null = null;

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

function createFauxRuntime(credentialsDir: string) {
  const credentials = new EncryptedCredentialStore(
    credentialsDir,
    createEnvMasterKeyProtector(TEST_MASTER_KEY)
  );
  const faux = fauxProvider({
    provider: "faux-ai",
    models: [
      { id: "faux-chat-1", name: "Faux Chat 1", contextWindow: 32_000 },
      { id: "faux-reason-1", name: "Faux Reason 1", reasoning: true, contextWindow: 32_000 }
    ],
    tokensPerSecond: 100_000
  });
  const models = builtinModels({ credentials });
  models.setProvider(faux.provider);
  return { credentials, faux, models };
}

async function setup(
  options: { clock?: string; clockStepMs?: number; configureProvider?: boolean } = {}
): Promise<{ app: TestApp["app"]; token: string; faux: FauxProviderHandle }> {
  const tempBase = await createTestApp();
  const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
  await tempBase.close();

  let nowMs = Date.parse(options.clock ?? NOW);
  context = await createTestApp({
    credentials,
    models,
    clock: () => {
      const current = new Date(nowMs);
      nowMs += options.clockStepMs ?? 0;
      return current;
    }
  });
  const { app } = context;
  const { token } = await registerAccount(app);
  if (options.configureProvider !== false) {
    const credential = await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: auth(token, "setup-cred"),
      payload: { api_key: "sk-faux-assistant-1234567890" }
    });
    expect(credential.statusCode).toBe(200);
    const selection = await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: auth(token, "setup-sel"),
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });
    expect(selection.statusCode).toBe(200);
  }
  return { app, token, faux };
}

function auth(token: string, key: string) {
  return { ...bearer(token), "idempotency-key": idempotencyKey(key) };
}

async function createSession(
  app: TestApp["app"],
  token: string,
  prefix: string
): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/v1/assistant/sessions",
    headers: auth(token, `${prefix}-session`),
    payload: {}
  });
  expect(response.statusCode).toBe(201);
  return response.json().id as string;
}

function sendMessage(
  app: TestApp["app"],
  token: string,
  sessionId: string,
  prefix: string,
  payload: Record<string, unknown>
) {
  return app.inject({
    method: "POST",
    url: `/v1/assistant/sessions/${sessionId}/messages`,
    headers: auth(token, `${prefix}-message`),
    payload: { timezone: TIMEZONE, ...payload }
  });
}

function parseSse(text: string): Array<{ event: string; data: unknown }> {
  return text.split("\n\n").flatMap((frame) => {
    const lines = frame.split("\n");
    const event = lines.find((line) => line.startsWith("event: "))?.slice(7);
    const data = lines.find((line) => line.startsWith("data: "))?.slice(6);
    if (!event || data === undefined) return [];
    return [{ event, data: JSON.parse(data) as unknown }];
  });
}

async function activeRevisions(app: TestApp["app"], token: string) {
  const response = await app.inject({
    method: "GET",
    url: "/v1/plan-revisions?status=active",
    headers: bearer(token)
  });
  expect(response.statusCode).toBe(200);
  return response.json().items as Array<{
    id: string;
    sessions: Array<{ id: string; title: string; start_at: string; end_at: string }>;
  }>;
}

async function commitments(app: TestApp["app"], token: string, status?: string) {
  const response = await app.inject({
    method: "GET",
    url: `/v1/commitments${status ? `?status=${status}` : ""}`,
    headers: bearer(token)
  });
  expect(response.statusCode).toBe(200);
  return response.json().items as Array<{
    id: string;
    title: string;
    start_at: string;
    end_at: string;
    status: string;
    block_kind: string;
  }>;
}

const availabilityPayload = {
  timezone: TIMEZONE,
  sleep_start: "23:00",
  sleep_end: "06:00",
  quiet_hours_start: "22:00",
  quiet_hours_end: "07:00",
  weekly_windows: [] as Array<{ day: number; start: string; end: string }>
};

describe("M4.5 Phase B Assistant Sessions & Diff Approval Cards", () => {
  it("supports session CRUD, export without secrets, cascade delete, and cross-account isolation", async () => {
    const tempBase = await createTestApp();
    const { credentials, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    context = await createTestApp({ credentials, models });
    const { app } = context;

    const { token: tokenA } = await registerAccount(app, { display_name: "Akun Asisten A" });

    // Seed a foreign account and session directly in SQLite (MalamIn is single-account per instance)
    app.db
      .prepare(
        `INSERT INTO users (id, display_name, pin_hash, timezone, onboarding_completed, version, created_at, updated_at)
         VALUES ('usr_foreign_asst', 'Akun Asing', 'hash', 'Asia/Jakarta', 0, 1, '2026-11-26T03:00:00Z', '2026-11-26T03:00:00Z')`
      )
      .run();
    app.db
      .prepare(
        `INSERT INTO assistant_sessions (id, account_id, title, created_at, updated_at)
         VALUES ('asx_foreign', 'usr_foreign_asst', 'Sesi Asing', '2026-11-26T03:00:00Z', '2026-11-26T03:00:00Z')`
      )
      .run();

    const secretKey = "sk-assistant-secret-should-never-export-9999";
    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(tokenA), "idempotency-key": idempotencyKey("asst-cred") },
      payload: { api_key: secretKey }
    });

    const createRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(tokenA), "idempotency-key": idempotencyKey("asst-create") },
      payload: {}
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    expect(created.title).toBe("Sesi Baru");
    expect(created.message_count).toBe(0);
    expect(created.pending_proposals_count).toBe(0);

    const listRes = await app.inject({
      method: "GET",
      url: "/v1/assistant/sessions",
      headers: bearer(tokenA)
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().items).toHaveLength(1);

    // Cross-account isolation (Account A cannot access Account B's session)
    const foreignGet = await app.inject({
      method: "GET",
      url: "/v1/assistant/sessions/asx_foreign",
      headers: bearer(tokenA)
    });
    expect(foreignGet.statusCode).toBe(404);

    const foreignExport = await app.inject({
      method: "GET",
      url: "/v1/assistant/sessions/asx_foreign/export",
      headers: bearer(tokenA)
    });
    expect(foreignExport.statusCode).toBe(404);

    const foreignDelete = await app.inject({
      method: "DELETE",
      url: "/v1/assistant/sessions/asx_foreign",
      headers: { ...bearer(tokenA), "idempotency-key": idempotencyKey("asst-del-b") }
    });
    expect(foreignDelete.statusCode).toBe(404);

    // Export is safe JSON with zero secrets
    const exportRes = await app.inject({
      method: "GET",
      url: `/v1/assistant/sessions/${created.id}/export`,
      headers: bearer(tokenA)
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.body).not.toContain(secretKey);
    expect(exportRes.json()).toMatchObject({
      exported_at: expect.any(String),
      session: { id: created.id, title: "Sesi Baru" },
      messages: [],
      proposals: []
    });

    // Delete cascades cleanly (idempotent 204)
    const delKey = idempotencyKey("asst-del-a");
    const delRes = await app.inject({
      method: "DELETE",
      url: `/v1/assistant/sessions/${created.id}`,
      headers: { ...bearer(tokenA), "idempotency-key": delKey }
    });
    expect(delRes.statusCode).toBe(204);

    const delReplay = await app.inject({
      method: "DELETE",
      url: `/v1/assistant/sessions/${created.id}`,
      headers: { ...bearer(tokenA), "idempotency-key": delKey }
    });
    expect(delReplay.statusCode).toBe(204);

    const getAfter = await app.inject({
      method: "GET",
      url: `/v1/assistant/sessions/${created.id}`,
      headers: bearer(tokenA)
    });
    expect(getAfter.statusCode).toBe(404);
  });

  it("requires authentication for sessions and proposal decisions", async () => {
    context = await createTestApp();
    const { app } = context;

    const create = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { "idempotency-key": idempotencyKey("auth-create") },
      payload: {}
    });
    expect(create.statusCode).toBe(401);

    const list = await app.inject({ method: "GET", url: "/v1/assistant/sessions" });
    expect(list.statusCode).toBe(401);

    const approve = await app.inject({
      method: "POST",
      url: "/v1/assistant/proposals/apr_missing/approve",
      headers: { "idempotency-key": idempotencyKey("auth-approve") },
      payload: { proposal_hash: "sha256:missing" }
    });
    expect(approve.statusCode).toBe(401);
  });

  it("replays an identical message request without duplicating messages or model calls", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([fauxAssistantMessage("Halo, jadwalmu aman.")]);
    const sessionId = await createSession(app, token, "replay");

    const key = idempotencyKey("replay-msg");
    const payload = { content: "Halo", timezone: TIMEZONE };
    const first = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": key },
      payload
    });
    const replay = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": key },
      payload
    });

    expect(first.statusCode).toBe(200);
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(first.json());
    expect(faux.state.callCount).toBe(1);

    const detail = await app.inject({
      method: "GET",
      url: `/v1/assistant/sessions/${sessionId}`,
      headers: bearer(token)
    });
    expect(detail.json().messages).toHaveLength(2);
  });
});

describe("Unified Chat harness", () => {
  it("auto-applies a free event, records a receipt, and Undo reverts it", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Kondangan",
          start_at: "2026-12-13T02:00:00Z", // Minggu 09.00 WIB
          end_at: "2026-12-13T04:00:00Z",
          kind: "fixed"
        })
      ),
      fauxAssistantMessage("Kondangan besok 09.00–11.00 sudah masuk jadwal. Bisa dibatalkan.")
    ]);
    const sessionId = await createSession(app, token, "auto-apply");

    const response = await sendMessage(app, token, sessionId, "auto-apply", {
      content: "Besok kondangan jam 9 sampai 11"
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.provider_status).toBe("used");
    expect(body.tools_used).toEqual(["upsert_event"]);
    expect(body.proposals).toHaveLength(1);
    const proposal = body.proposals[0] as {
      id: string;
      status: string;
      auto_applied: boolean;
      can_undo: boolean;
      action_type: string;
      applied_resource_id: string;
    };
    expect(proposal).toMatchObject({
      status: "approved",
      auto_applied: true,
      can_undo: true,
      action_type: "schedule_direct_block"
    });
    expect(proposal.applied_resource_id).toMatch(/^cmt_/);

    // The receipt is persisted in the turn audit trail.
    const audits = listAuditEvents(app.db, 50);
    const messageAudit = audits.find((audit) => audit.action === "assistant.message");
    expect(messageAudit).toBeDefined();
    expect(messageAudit!.details).toContain('"receipt_id"');
    expect(messageAudit!.details).toContain('"status":"applied"');
    expect(messageAudit!.details).toContain('"undoable":true');
    expect(audits.some((audit) => audit.action === "unified.proposal.auto_apply")).toBe(true);

    const active = await commitments(app, token, "active");
    expect(active).toEqual([
      expect.objectContaining({
        title: "Kondangan",
        start_at: "2026-12-13T02:00:00.000Z",
        end_at: "2026-12-13T04:00:00.000Z",
        block_kind: "fixed"
      })
    ]);

    const undo = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/undo`,
      headers: auth(token, "auto-apply-undo"),
      payload: {}
    });
    expect(undo.statusCode).toBe(200);
    expect(undo.json().proposal.status).toBe("reverted");
    expect(undo.json().proposal.can_undo).toBe(false);
    expect(await commitments(app, token, "active")).toEqual([]);
  });

  it("pauses on ask_user and resumes the pending question with the user's answer", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall(
          "ask_user",
          {
            questions: [
              {
                prompt: "Besok jam berapa kondangannya?",
                options: ["Pagi", "Malam"],
                allow_custom: true
              }
            ]
          },
          { id: "tc_ask_chat" }
        )
      ),
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Kondangan",
          start_at: "2026-12-13T02:00:00Z",
          end_at: "2026-12-13T04:00:00Z",
          kind: "fixed"
        })
      ),
      fauxAssistantMessage("Kondangan Sabtu pagi sudah dicatat.")
    ]);
    const sessionId = await createSession(app, token, "ask-user");

    const first = await sendMessage(app, token, sessionId, "ask-user-first", {
      content: "Besok ada acara"
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json();
    expect(firstBody.tools_used).toEqual(["ask_user"]);
    expect(firstBody.proposals).toEqual([]);
    expect(firstBody.assistant_message.content).toContain("Besok jam berapa kondangannya?");

    const pending = app.db
      .query(
        "SELECT pending_tool_call_id, pending_questions_json FROM assistant_sessions WHERE id = ?"
      )
      .get(sessionId) as { pending_tool_call_id: string | null; pending_questions_json: string | null };
    expect(pending.pending_tool_call_id).toBe("tc_ask_chat");
    expect(pending.pending_questions_json).toContain("Besok jam berapa kondangannya?");

    const second = await sendMessage(app, token, sessionId, "ask-user-second", {
      content: "Pagi jam 9"
    });
    expect(second.statusCode).toBe(200);
    const secondBody = second.json();
    expect(secondBody.tools_used).toEqual(["upsert_event"]);
    expect(secondBody.proposals[0]).toMatchObject({ status: "approved", auto_applied: true });
    expect(await commitments(app, token, "active")).toEqual([
      expect.objectContaining({ title: "Kondangan" })
    ]);

    const cleared = app.db
      .query("SELECT pending_tool_call_id FROM assistant_sessions WHERE id = ?")
      .get(sessionId) as { pending_tool_call_id: string | null };
    expect(cleared.pending_tool_call_id).toBeNull();
  });

  it("builds an exam strategy with anchor and preparation blocks, retries once on soft-guard conflict, then applies atomically", async () => {
    const { app, token, faux } = await setup();
    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: auth(token, "strategy-seed"),
      payload: {
        title: "Kuliah Algoritma",
        start_at: "2026-12-13T02:00:00Z",
        end_at: "2026-12-13T04:00:00Z"
      }
    });

    const anchor = {
      title: "Ujian SPK",
      start_at: "2026-12-17T02:00:00Z",
      end_at: "2026-12-17T04:00:00Z"
    };
    faux.setResponses([
      // Attempt 1 collides with the seeded lecture and must be corrected.
      fauxAssistantMessage(
        fauxToolCall(
          "propose_strategy_plan",
          {
            anchor_event: anchor,
            blocks: [
              {
                title: "Belajar 1",
                start_at: "2026-12-13T02:30:00Z",
                end_at: "2026-12-13T03:30:00Z",
                reason: "Latihan soal"
              }
            ],
            summary: "Rencana Ujian SPK"
          },
          { id: "tc_strategy_conflict" }
        )
      ),
      // Attempt 2 uses free evening focus hours.
      fauxAssistantMessage(
        fauxToolCall(
          "propose_strategy_plan",
          {
            anchor_event: anchor,
            blocks: [
              {
                title: "Belajar 1",
                start_at: "2026-12-14T12:00:00Z",
                end_at: "2026-12-14T13:00:00Z",
                reason: "Malam lebih tenang"
              },
              {
                title: "Belajar 2",
                start_at: "2026-12-15T12:00:00Z",
                end_at: "2026-12-15T13:00:00Z",
                reason: "Latihan soal kedua"
              }
            ],
            summary: "Rencana Ujian SPK"
          },
          { id: "tc_strategy_ok" }
        )
      ),
      fauxAssistantMessage("Rencana belajar sudah disusun dan menunggu persetujuanmu.")
    ]);

    const sessionId = await createSession(app, token, "strategy");
    const streamed = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages?stream=true`,
      headers: auth(token, "strategy-message"),
      payload: {
        content: "Ujian SPK Kamis, susun rencana belajarnya",
        timezone: TIMEZONE
      }
    });
    expect(streamed.statusCode).toBe(200);
    const events = parseSse(streamed.body);
    expect(events.some((event) => event.event === "proposal_preview")).toBe(true);
    expect(events.some((event) => event.event === "step")).toBe(true);
    const final = events.find((event) => event.event === "final")?.data as {
      tools_used: string[];
      proposals: Array<{
        id: string;
        action_type: string;
        status: string;
        auto_applied: boolean;
        proposal_hash: string;
      }>;
    };
    expect(final.tools_used).toEqual(["propose_strategy_plan", "propose_strategy_plan"]);
    expect(final.proposals).toHaveLength(1);
    const proposal = final.proposals[0]!;
    expect(proposal).toMatchObject({
      action_type: "reschedule_plan",
      status: "pending",
      auto_applied: false
    });

    // Nothing is written before approval.
    expect(await activeRevisions(app, token)).toHaveLength(0);
    expect((await commitments(app, token)).some((item) => item.title === "Ujian SPK")).toBe(false);

    const approve = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: auth(token, "strategy-approve"),
      payload: { proposal_hash: proposal.proposal_hash }
    });
    expect(approve.statusCode, approve.body).toBe(200);
    expect(approve.json().applied_resource_id).toMatch(/^rev_/);

    const revisions = await activeRevisions(app, token);
    expect(revisions).toHaveLength(1);
    const revision = revisions[0]!;
    expect(revision.sessions.map((session) => session.title).sort()).toEqual([
      "Belajar 1",
      "Belajar 2"
    ]);
    const anchorCommitment = (await commitments(app, token)).find(
      (item) => item.title === "Ujian SPK"
    );
    expect(anchorCommitment).toMatchObject({ block_kind: "fixed", status: "active" });
    const reminders = await app.inject({
      method: "GET",
      url: `/v1/reminders?revision_id=${revision.id}&status=scheduled`,
      headers: bearer(token)
    });
    expect((reminders.json().items as unknown[]).length).toBeGreaterThanOrEqual(1);

    const undo = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/undo`,
      headers: auth(token, "strategy-undo"),
      payload: {}
    });
    expect(undo.statusCode, undo.body).toBe(200);
    expect(await activeRevisions(app, token)).toHaveLength(0);
    const anchorAfterUndo = (await commitments(app, token)).find(
      (item) => item.title === "Ujian SPK"
    );
    expect(anchorAfterUndo).toMatchObject({ status: "cancelled" });
    const remindersAfterUndo = await app.inject({
      method: "GET",
      url: `/v1/reminders?revision_id=${revision.id}&status=scheduled`,
      headers: bearer(token)
    });
    expect(remindersAfterUndo.json().items).toEqual([]);
  });

  it("restores the previous strategy revision and re-derives its reminders on Undo", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("propose_strategy_plan", {
          blocks: [
            {
              title: "Belajar A",
              start_at: "2026-12-14T12:00:00Z",
              end_at: "2026-12-14T13:00:00Z",
              reason: "Blok A"
            }
          ],
          summary: "Strategi A"
        })
      ),
      fauxAssistantMessage("Strategi A menunggu persetujuan."),
      fauxAssistantMessage(
        fauxToolCall("propose_strategy_plan", {
          blocks: [
            {
              title: "Belajar B",
              start_at: "2026-12-15T12:00:00Z",
              end_at: "2026-12-15T13:00:00Z",
              reason: "Blok B"
            }
          ],
          summary: "Strategi B"
        })
      ),
      fauxAssistantMessage("Strategi B menunggu persetujuan.")
    ]);
    const sessionId = await createSession(app, token, "strategy-undo");

    const firstMessage = await sendMessage(app, token, sessionId, "strategy-undo-first", {
      content: "Susun strategi A"
    });
    const firstProposal = firstMessage.json().proposals[0] as {
      id: string;
      proposal_hash: string;
    };
    const firstApproval = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${firstProposal.id}/approve`,
      headers: auth(token, "strategy-undo-first-approve"),
      payload: { proposal_hash: firstProposal.proposal_hash }
    });
    expect(firstApproval.statusCode, firstApproval.body).toBe(200);
    const firstRevisionId = firstApproval.json().applied_resource_id as string;

    const secondMessage = await sendMessage(app, token, sessionId, "strategy-undo-second", {
      content: "Susun strategi B"
    });
    const secondProposal = secondMessage.json().proposals[0] as {
      id: string;
      proposal_hash: string;
    };
    const secondApproval = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${secondProposal.id}/approve`,
      headers: auth(token, "strategy-undo-second-approve"),
      payload: { proposal_hash: secondProposal.proposal_hash }
    });
    expect(secondApproval.statusCode, secondApproval.body).toBe(200);
    const secondRevisionId = secondApproval.json().applied_resource_id as string;
    expect((await activeRevisions(app, token))[0]!.id).toBe(secondRevisionId);

    const undo = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${secondProposal.id}/undo`,
      headers: auth(token, "strategy-undo-second-undo"),
      payload: {}
    });
    expect(undo.statusCode, undo.body).toBe(200);

    const active = await activeRevisions(app, token);
    expect(active).toHaveLength(1);
    expect(active[0]!.id).toBe(firstRevisionId);
    const secondReminders = await app.inject({
      method: "GET",
      url: `/v1/reminders?revision_id=${secondRevisionId}&status=scheduled`,
      headers: bearer(token)
    });
    expect(secondReminders.json().items).toEqual([]);
    const firstReminders = await app.inject({
      method: "GET",
      url: `/v1/reminders?revision_id=${firstRevisionId}&status=scheduled`,
      headers: bearer(token)
    });
    expect((firstReminders.json().items as unknown[]).length).toBeGreaterThanOrEqual(1);
  });

  it("refuses a strategy whose own blocks overlap at apply time without partial writes", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("propose_strategy_plan", {
          blocks: [
            {
              title: "Belajar A",
              start_at: "2026-12-14T12:00:00Z",
              end_at: "2026-12-14T13:00:00Z",
              reason: "Blok pertama"
            },
            {
              title: "Belajar B",
              start_at: "2026-12-14T12:30:00Z",
              end_at: "2026-12-14T13:30:00Z",
              reason: "Blok kedua"
            }
          ],
          summary: "Rencana tumpang tindih"
        })
      ),
      fauxAssistantMessage("Rencana menunggu persetujuan.")
    ]);
    const sessionId = await createSession(app, token, "strategy-overlap");
    const response = await sendMessage(app, token, sessionId, "strategy-overlap", {
      content: "Susun rencana belajar"
    });
    const proposal = response.json().proposals[0] as { id: string; proposal_hash: string };

    const approve = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: auth(token, "strategy-overlap-approve"),
      payload: { proposal_hash: proposal.proposal_hash }
    });
    expect(approve.statusCode).toBe(409);
    expect(approve.json().code).toBe("APPROVAL_REQUIRED");
    expect(await activeRevisions(app, token)).toHaveLength(0);
    const taskList = await app.inject({
      method: "GET",
      url: "/v1/tasks",
      headers: bearer(token)
    });
    expect(taskList.json().items).toEqual([]);
    const detail = await app.inject({
      method: "GET",
      url: `/v1/assistant/sessions/${sessionId}`,
      headers: bearer(token)
    });
    expect(detail.json().proposals).toEqual([
      expect.objectContaining({ id: proposal.id, status: "pending" })
    ]);
  });

  it("requires approval for an event that conflicts with an existing block and guards the proposal hash", async () => {
    const { app, token, faux } = await setup();
    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: auth(token, "conflict-seed"),
      payload: {
        title: "Rapat proyek",
        start_at: "2026-12-14T01:00:00Z",
        end_at: "2026-12-14T03:00:00Z"
      }
    });
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Draft laporan",
          start_at: "2026-12-14T02:00:00Z",
          end_at: "2026-12-14T03:00:00Z",
          kind: "flexible"
        })
      ),
      fauxAssistantMessage("Blok itu bentrok, jadi aku menyiapkan pratinjau untuk kamu setujui.")
    ]);
    const sessionId = await createSession(app, token, "conflict");
    const response = await sendMessage(app, token, sessionId, "conflict", {
      content: "Jadwalkan draft laporan Senin 09.00 selama satu jam"
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.tools_used).toEqual(["upsert_event"]);
    expect(body.proposals).toHaveLength(1);
    const proposal = body.proposals[0] as {
      id: string;
      status: string;
      auto_applied: boolean;
      can_undo: boolean;
      applied_resource_id: string | null;
      proposal_hash: string;
    };
    expect(proposal).toMatchObject({
      status: "pending",
      auto_applied: false,
      can_undo: false,
      applied_resource_id: null
    });
    expect(await commitments(app, token, "active")).toHaveLength(1);

    const badHash = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: auth(token, "conflict-bad-hash"),
      payload: { proposal_hash: "sha256:tampered" }
    });
    expect(badHash.statusCode).toBe(409);
    expect(badHash.json().code).toBe("APPROVAL_REQUIRED");

    const approve = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: auth(token, "conflict-approve"),
      payload: { proposal_hash: proposal.proposal_hash }
    });
    expect(approve.statusCode, approve.body).toBe(200);
    expect(approve.json().proposal.status).toBe("approved");
    expect(await commitments(app, token, "active")).toHaveLength(2);
  });

  it("refuses approval when the planning context moved after the proposal was staged", async () => {
    const { app, token, faux } = await setup();
    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: auth(token, "stale-seed"),
      payload: {
        title: "Rapat pagi",
        start_at: "2026-12-14T01:00:00Z",
        end_at: "2026-12-14T03:00:00Z"
      }
    });
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Draft laporan",
          start_at: "2026-12-14T02:00:00Z",
          end_at: "2026-12-14T03:00:00Z",
          kind: "flexible"
        })
      ),
      fauxAssistantMessage("Blok bentrok; pratinjau menunggu persetujuan.")
    ]);
    const sessionId = await createSession(app, token, "stale-context");
    const staged = await sendMessage(app, token, sessionId, "stale-context", {
      content: "Jadwalkan draft laporan"
    });
    const proposal = staged.json().proposals[0] as { id: string; proposal_hash: string };

    // A new commitment bumps the planning context version after staging.
    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: auth(token, "stale-other"),
      payload: {
        title: "Rapat siang",
        start_at: "2026-12-15T01:00:00Z",
        end_at: "2026-12-15T02:00:00Z"
      }
    });

    const approve = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: auth(token, "stale-context-approve"),
      payload: { proposal_hash: proposal.proposal_hash }
    });
    expect(approve.statusCode).toBe(409);
    expect(approve.json().code).toBe("CONTEXT_VERSION_CONFLICT");
    expect(await commitments(app, token, "active")).toHaveLength(2);
  });

  it("requires approval to change an existing block and rejects the proposal without writing", async () => {
    const { app, token, faux } = await setup();
    const seeded = await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: auth(token, "update-seed"),
      payload: {
        title: "Rapat lama",
        start_at: "2026-12-14T01:00:00Z",
        end_at: "2026-12-14T02:00:00Z"
      }
    });
    const eventId = seeded.json().id as string;
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          event_id: eventId,
          title: "Rapat baru",
          start_at: "2026-12-14T04:00:00Z",
          end_at: "2026-12-14T05:00:00Z",
          kind: "fixed"
        })
      ),
      fauxAssistantMessage("Perubahan blok lama menunggu persetujuanmu.")
    ]);
    const sessionId = await createSession(app, token, "update");
    const response = await sendMessage(app, token, sessionId, "update", {
      content: "Geser rapat lama ke jam 11"
    });
    const proposal = response.json().proposals[0] as {
      id: string;
      action_type: string;
      status: string;
      auto_applied: boolean;
      proposal_hash: string;
    };
    expect(proposal).toMatchObject({
      action_type: "update_commitment",
      status: "pending",
      auto_applied: false
    });
    expect((await commitments(app, token)).find((item) => item.id === eventId)).toMatchObject({
      title: "Rapat lama",
      start_at: "2026-12-14T01:00:00.000Z",
      end_at: "2026-12-14T02:00:00.000Z"
    });

    const reject = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/reject`,
      headers: auth(token, "update-reject"),
      payload: {}
    });
    expect(reject.statusCode).toBe(200);
    expect(reject.json().proposal.status).toBe("rejected");
    expect((await commitments(app, token)).find((item) => item.id === eventId)).toMatchObject({
      title: "Rapat lama"
    });

    const approveAfterReject = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: auth(token, "update-approve-after-reject"),
      payload: { proposal_hash: proposal.proposal_hash }
    });
    expect(approveAfterReject.statusCode).toBe(409);
  });

  it("keeps the first overlapping block applied and the second pending in one batch", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall(
          "upsert_event",
          {
            title: "Main game",
            start_at: "2026-12-13T03:00:00Z",
            end_at: "2026-12-13T06:00:00Z",
            kind: "flexible"
          },
          { id: "tc_batch_1" }
        ),
        fauxToolCall(
          "upsert_event",
          {
            title: "Nonton film",
            start_at: "2026-12-13T04:00:00Z",
            end_at: "2026-12-13T05:00:00Z",
            kind: "flexible"
          },
          { id: "tc_batch_2" }
        )
      ]),
      fauxAssistantMessage("Blok pertama masuk; blok kedua menunggu persetujuan.")
    ]);
    const sessionId = await createSession(app, token, "batch");
    const response = await sendMessage(app, token, sessionId, "batch", {
      content: "Main game dan nonton film Minggu pagi"
    });
    const proposals = response.json().proposals as Array<{
      status: string;
      auto_applied: boolean;
      title: string;
    }>;
    expect(proposals).toHaveLength(2);
    expect(proposals.filter((item) => item.status === "approved")).toHaveLength(1);
    expect(proposals.filter((item) => item.status === "pending")).toHaveLength(1);
    expect(proposals.find((item) => item.status === "approved")?.auto_applied).toBe(true);
    expect(proposals.find((item) => item.status === "pending")?.auto_applied).toBe(false);
    const active = await commitments(app, token, "active");
    expect(active).toHaveLength(1);
    expect(active[0]!.title).toBe("Main game");
  });

  it("blocks auto-apply inside sleep hours but allows blocks during quiet hours only", async () => {
    const { app, token, faux } = await setup();
    const availability = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: auth(token, "sleep-availability"),
      payload: availabilityPayload
    });
    expect(availability.statusCode).toBe(200);

    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Begadang",
          start_at: "2026-12-12T17:30:00Z", // Minggu 00.30 WIB, di jam tidur
          end_at: "2026-12-12T18:00:00Z",
          kind: "flexible"
        })
      ),
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Baca buku",
          start_at: "2026-12-12T15:30:00Z", // Minggu 22.30 WIB, hanya quiet hours
          end_at: "2026-12-12T16:00:00Z",
          kind: "flexible"
        })
      ),
      fauxAssistantMessage("Satu blok menunggu persetujuan, satu blok sudah masuk.")
    ]);
    const sessionId = await createSession(app, token, "sleep");
    const response = await sendMessage(app, token, sessionId, "sleep", {
      content: "Begadang lalu baca buku"
    });
    const proposals = response.json().proposals as Array<{
      status: string;
      auto_applied: boolean;
    }>;
    expect(proposals).toHaveLength(2);
    expect(proposals.filter((item) => item.status === "pending")).toHaveLength(1);
    expect(proposals.filter((item) => item.status === "approved")).toHaveLength(1);
    const active = await commitments(app, token, "active");
    expect(active).toEqual([expect.objectContaining({ title: "Baca buku" })]);
  });

  it("rejects Undo after the planning context changed, then allows Undo of the newest change", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Olahraga",
          start_at: "2026-12-13T00:00:00Z",
          end_at: "2026-12-13T01:00:00Z",
          kind: "flexible"
        })
      ),
      fauxAssistantMessage("Olahraga masuk jadwal."),
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Belajar",
          start_at: "2026-12-13T05:00:00Z",
          end_at: "2026-12-13T06:00:00Z",
          kind: "flexible"
        })
      ),
      fauxAssistantMessage("Belajar masuk jadwal.")
    ]);
    const sessionId = await createSession(app, token, "stale-undo");
    const first = await sendMessage(app, token, sessionId, "stale-undo-1", {
      content: "Olahraga Minggu pagi"
    });
    const firstProposal = first.json().proposals[0] as { id: string };
    const second = await sendMessage(app, token, sessionId, "stale-undo-2", {
      content: "Belajar Minggu siang"
    });
    const secondProposal = second.json().proposals[0] as { id: string };

    const stale = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${firstProposal.id}/undo`,
      headers: auth(token, "stale-undo-first"),
      payload: {}
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe("CONTEXT_VERSION_CONFLICT");

    const fresh = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${secondProposal.id}/undo`,
      headers: auth(token, "stale-undo-second"),
      payload: {}
    });
    expect(fresh.statusCode).toBe(200);
  });

  it("regenerates only the last assistant pair and rejects non-last or already-applied retries", async () => {
    const { app, token, faux } = await setup({ clockStepMs: 1000 });
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Jalan pagi",
          start_at: "2026-12-13T00:00:00Z",
          end_at: "2026-12-13T01:00:00Z",
          kind: "flexible"
        })
      ),
      fauxAssistantMessage("Blok pertama sudah masuk."),
      fauxAssistantMessage("Jawaban kedua."),
      fauxAssistantMessage("Jawaban kedua yang lebih jelas."),
      fauxAssistantMessage("Pesan ketiga.")
    ]);
    const sessionId = await createSession(app, token, "retry");

    const m1 = await sendMessage(app, token, sessionId, "retry-1", {
      content: "Jadwalkan jalan pagi"
    });
    expect(m1.statusCode).toBe(200);
    const m1AssistantId = m1.json().assistant_message.id as string;

    const retryApplied = await sendMessage(app, token, sessionId, "retry-1-again", {
      content: "Teks ini diabaikan",
      retry_of_message_id: m1AssistantId
    });
    expect(retryApplied.statusCode).toBe(409);

    const m2 = await sendMessage(app, token, sessionId, "retry-2", {
      content: "Ringkas jadwalku"
    });
    expect(m2.statusCode).toBe(200);
    const m2AssistantId = m2.json().assistant_message.id as string;

    const retryLast = await sendMessage(app, token, sessionId, "retry-2-again", {
      content: "Teks ini diabaikan",
      retry_of_message_id: m2AssistantId
    });
    expect(retryLast.statusCode, retryLast.body).toBe(200);
    expect(retryLast.json().user_message.content).toBe("Ringkas jadwalku");
    expect(retryLast.json().assistant_message.content).toBe("Jawaban kedua yang lebih jelas.");

    const detail = await app.inject({
      method: "GET",
      url: `/v1/assistant/sessions/${sessionId}`,
      headers: bearer(token)
    });
    expect(detail.json().messages).toHaveLength(4);
    expect(detail.json().messages.at(-1).id).not.toBe(m2AssistantId);
    expect(detail.json().messages.at(-1).content).toBe("Jawaban kedua yang lebih jelas.");

    const m3 = await sendMessage(app, token, sessionId, "retry-3", {
      content: "Pesan ketiga"
    });
    expect(m3.statusCode).toBe(200);

    const retryNonLast = await sendMessage(app, token, sessionId, "retry-non-last", {
      content: "Teks ini diabaikan",
      retry_of_message_id: retryLast.json().assistant_message.id
    });
    expect(retryNonLast.statusCode).toBe(409);

    const retryUserRole = await sendMessage(app, token, sessionId, "retry-user-role", {
      content: "Teks ini diabaikan",
      retry_of_message_id: m3.json().user_message.id
    });
    expect(retryUserRole.statusCode).toBe(409);

    const audits = listAuditEvents(app.db, 50);
    expect(audits.some((audit) => audit.action === "assistant.message.retry")).toBe(true);
  });

  it("streams thinking, step, text, and final events without persisting thinking text", async () => {
    const { app, token, faux } = await setup();
    const thinkingOne = "Aku perlu cek konteks jadwal dulu.";
    const thinkingTwo = "Sekarang aku rangkum untuk pengguna.";
    faux.setResponses([
      fauxAssistantMessage([
        fauxThinking(thinkingOne),
        fauxToolCall("get_schedule_context", {}, { id: "tc_sse_context" })
      ]),
      fauxAssistantMessage([fauxThinking(thinkingTwo), fauxText("Jadwalmu masih longgar sore ini.")])
    ]);
    const sessionId = await createSession(app, token, "sse");

    const response = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages?stream=true`,
      headers: auth(token, "sse-message"),
      payload: { content: "Cek jadwal saya sore ini", timezone: TIMEZONE }
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    const events = parseSse(response.body);
    for (const eventName of ["activity", "thinking", "step", "text", "final"]) {
      expect(events.some((event) => event.event === eventName), eventName).toBe(true);
    }
    expect(response.body).toContain("Jadwalmu masih longgar sore ini.");

    const storedMessages = app.db
      .query("SELECT content FROM assistant_messages WHERE session_id = ?")
      .all(sessionId) as Array<{ content: string }>;
    const storedText = storedMessages.map((row) => row.content).join("\n");
    expect(storedText).not.toContain(thinkingOne);
    expect(storedText).not.toContain(thinkingTwo);
    const auditText = listAuditEvents(app.db, 50)
      .map((audit) => audit.details ?? "")
      .join("\n");
    expect(auditText).not.toContain(thinkingOne);
    expect(auditText).not.toContain(thinkingTwo);
  });

  it("keeps out-of-scope requests in the model path with zero tool calls", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([
      fauxAssistantMessage(
        "Aku MalamIn, fokus membantu jadwal dan kegiatanmu. Aku tidak mengerjakan tugasmu, tapi aku bisa memecah langkahnya dan menjadwalkannya."
      )
    ]);
    const sessionId = await createSession(app, token, "out-of-scope");
    const response = await sendMessage(app, token, sessionId, "out-of-scope", {
      content: "Kerjakan tugas saya lalu kirim ke LMS"
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.provider_status).toBe("used");
    expect(body.tools_used).toEqual([]);
    expect(body.proposals).toEqual([]);
    expect(body.assistant_message.content).toContain("MalamIn");
    expect(body.assistant_message.content).toContain("menjadwalkannya");
    // The unified harness forwards the request to the LLM instead of a regex gate.
    expect(faux.state.callCount).toBe(1);
    expect(await commitments(app, token)).toEqual([]);
  });

  it("shifts one scheduled session only after approval and preserves the other sessions", async () => {
    const { app, token, faux } = await setup();

    const draft = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: auth(token, "shift-draft"),
      payload: {
        title: "Ujian SPK",
        estimate_minutes: 90,
        deadline: "2026-12-20T10:00:00Z"
      }
    });
    const staged = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draft.json().id}/stage`,
      headers: {
        ...bearer(token),
        "if-match": `"${draft.json().version}"`,
        "idempotency-key": idempotencyKey("shift-stage")
      }
    });
    const taskId = staged.json().id as string;
    const plan = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: auth(token, "shift-plan"),
      payload: {
        task_ids: [taskId],
        preparation_steps: [
          {
            id: "stp_shift_1",
            task_id: taskId,
            title: "Review materi",
            estimated_minutes: 45,
            order: 1,
            energy_requirement: "medium"
          },
          {
            id: "stp_shift_2",
            task_id: taskId,
            title: "Ringkas poin",
            estimated_minutes: 30,
            order: 2,
            energy_requirement: "medium"
          }
        ],
        window: {
          start_at: "2026-12-13T02:00:00Z",
          end_at: "2026-12-13T08:00:00Z",
          timezone: TIMEZONE
        },
        planning_mode: "deterministic",
        distribution: "same_day"
      }
    });
    expect(plan.statusCode).toBe(201);
    const planBody = plan.json();
    const decision = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planBody.id}/decision`,
      headers: auth(token, "shift-decision"),
      payload: {
        decision: "approve",
        plan_hash: planBody.plan_hash,
        expected_context_version: planBody.expected_context_version
      }
    });
    expect(decision.statusCode).toBe(200);
    const applied = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planBody.id}/apply`,
      headers: auth(token, "shift-apply"),
      payload: {
        draft_id: planBody.id,
        plan_hash: planBody.plan_hash,
        expected_context_version: planBody.expected_context_version,
        approval_token: decision.json().approval.approval_token
      }
    });
    expect(applied.statusCode).toBe(201);

    const revisionBefore = (await activeRevisions(app, token))[0]!;
    expect(revisionBefore.sessions.length).toBeGreaterThanOrEqual(2);
    const target = revisionBefore.sessions[0]!;
    const untouched = revisionBefore.sessions[1]!;

    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall(
          "manage_schedule",
          {
            target: "session",
            target_id: target.id,
            action: "shift",
            start_at: "2026-12-14T10:00:00Z",
            end_at: "2026-12-14T11:00:00Z",
            reason: "Pindahkan satu sesi ke Senin sore"
          },
          { id: "tc_shift" }
        )
      ),
      fauxAssistantMessage("Pergeseran sesi menunggu persetujuanmu.")
    ]);
    const sessionId = await createSession(app, token, "shift-chat");
    const response = await sendMessage(app, token, sessionId, "shift-chat", {
      content: `Geser sesi ${target.title} ke Senin sore`
    });
    const proposal = response.json().proposals[0] as {
      id: string;
      action_type: string;
      status: string;
      proposal_hash: string;
    };
    expect(proposal).toMatchObject({ action_type: "reschedule_plan", status: "pending" });
    expect((await activeRevisions(app, token))[0]!.sessions[0]).toMatchObject({
      id: target.id,
      start_at: target.start_at
    });

    const approve = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: auth(token, "shift-approve"),
      payload: { proposal_hash: proposal.proposal_hash }
    });
    expect(approve.statusCode, approve.body).toBe(200);
    const revisionAfter = (await activeRevisions(app, token))[0]!;
    expect(revisionAfter.sessions.find((item) => item.id === target.id)).toMatchObject({
      start_at: "2026-12-14T10:00:00.000Z",
      end_at: "2026-12-14T11:00:00.000Z"
    });
    expect(revisionAfter.sessions.find((item) => item.id === untouched.id)).toMatchObject({
      start_at: untouched.start_at,
      end_at: untouched.end_at
    });

    const undo = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/undo`,
      headers: auth(token, "shift-undo"),
      payload: {}
    });
    expect(undo.statusCode).toBe(200);
    const revisionUndone = (await activeRevisions(app, token))[0]!;
    expect(revisionUndone.sessions.find((item) => item.id === target.id)).toMatchObject({
      start_at: target.start_at,
      end_at: target.end_at
    });
  });

  it("does not persist a replacement or auto-apply after an SSE socket abort", async () => {
    const { app, token, faux } = await setup();
    const sessionId = await createSession(app, token, "abort");

    const startedGate = Promise.withResolvers<void>();
    const responseGate = Promise.withResolvers<void>();
    faux.setResponses([
      async () => {
        startedGate.resolve();
        await responseGate.promise;
        return fauxAssistantMessage("Jawaban yang terlambat.");
      }
    ]);

    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const abortKey = idempotencyKey("abort-stream");
    const controller = new AbortController();
    const request = fetch(
      `${address}/v1/assistant/sessions/${sessionId}/messages?stream=true`,
      {
        method: "POST",
        headers: {
          ...bearer(token),
          "content-type": "application/json",
          "idempotency-key": abortKey
        },
        body: JSON.stringify({
          content: "Halo",
          timezone: TIMEZONE
        }),
        signal: controller.signal
      }
    );
    await startedGate.promise;
    controller.abort();
    await request.catch(() => undefined);
    responseGate.resolve();

    const counts = app.db
      .query(
        `SELECT
          (SELECT COUNT(*) FROM assistant_messages WHERE session_id = ?) AS messages,
          (SELECT COUNT(*) FROM assistant_proposals WHERE session_id = ?) AS proposals,
          (SELECT COUNT(*) FROM idempotency_keys WHERE key = ?) AS idempotency`
      )
      .get(sessionId, sessionId, abortKey) as {
      messages: number;
      proposals: number;
      idempotency: number;
    };
    expect(counts).toEqual({ messages: 0, proposals: 0, idempotency: 0 });
  });

  it("supports local deterministic consultation & routine proposal fallback when AI is not configured", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-26T03:00:00Z") });
    const { app } = context;
    const { token } = await registerAccount(app);

    const sesRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("loc-ses") },
      payload: {}
    });
    const sessionId = sesRes.json().id as string;

    // Consultation summary without AI
    const consultRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("loc-consult") },
      payload: {
        content: "Apa ringkasan jadwal dan kegiatanku hari ini?",
        timezone: TEST_TIMEZONE
      }
    });
    expect(consultRes.statusCode).toBe(200);
    expect(consultRes.json().provider_status).toBe("not_configured");
    expect(consultRes.json().proposals).toEqual([]);
    expect(consultRes.json().assistant_message.content).toContain("Ringkasan ruang kerjamu");

    // Deterministic routine proposal without AI
    const routineRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("loc-routine") },
      payload: {
        content: "Atur tidur 23:00 bangun 06:30 dan jam tenang 22:00-07:00",
        timezone: TEST_TIMEZONE
      }
    });
    expect(routineRes.statusCode).toBe(200);
    expect(routineRes.json().provider_status).toBe("not_configured");
    expect(routineRes.json().proposals).toHaveLength(1);
    const prop = routineRes.json().proposals[0];
    expect(prop.action_type).toBe("update_availability");

    // Approve local-mode proposal
    const approveRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${prop.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("loc-app") },
      payload: { proposal_hash: prop.proposal_hash }
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().proposal.status).toBe("approved");

    const avl = await app.inject({ method: "GET", url: "/v1/availability", headers: bearer(token) });
    expect(avl.json()).toMatchObject({
      sleep_start: "23:00",
      sleep_end: "06:30",
      quiet_hours_start: "22:00",
      quiet_hours_end: "07:00"
    });
  });

  it("falls back to local mode when the selected provider has no stored credential", async () => {
    const { app, token, faux } = await setup({ configureProvider: false });
    const selection = await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: auth(token, "missing-cred-sel"),
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });
    expect(selection.statusCode).toBe(200);

    const sessionId = await createSession(app, token, "missing-cred");
    const response = await sendMessage(app, token, sessionId, "missing-cred", {
      content: "Apa ringkasan jadwal dan kegiatanku hari ini?"
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().provider_status).toBe("not_configured");
    expect(response.json().assistant_message.content).toContain("Ringkasan ruang kerjamu");
    expect(faux.state.callCount).toBe(0);
  });
});

describe("Unified capture wiring", () => {
  it("pauses on ask_user with option chips and resumes the capture with the answer", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall(
          "ask_user",
          {
            questions: [
              {
                prompt: "Presentasi SPK tanggal berapa?",
                options: ["Jumat 27 Nov", "Senin 30 Nov"],
                allow_custom: true
              }
            ]
          },
          { id: "tc_capture_ask" }
        )
      ),
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Presentasi SPK",
          start_at: "2026-12-18T02:00:00Z",
          end_at: "2026-12-18T03:00:00Z",
          kind: "fixed"
        })
      ),
      fauxAssistantMessage("Presentasi SPK sudah masuk jadwal.")
    ]);

    const created = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: auth(token, "capture-create"),
      payload: { text: "Saya ada presentasi SPK", timezone: TIMEZONE }
    });
    expect(created.statusCode).toBe(200);
    const createdBody = created.json();
    expect(createdBody.status).toBe("waiting_for_user");
    expect(createdBody.questions).toHaveLength(1);
    expect(createdBody.questions[0]).toMatchObject({
      question: "Presentasi SPK tanggal berapa?",
      options: ["Jumat 27 Nov", "Senin 30 Nov"]
    });

    const answered = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${createdBody.session_id}/answers`,
      headers: auth(token, "capture-answer"),
      payload: { answers: { [createdBody.questions[0].id]: "Jumat 27 Nov" } }
    });
    expect(answered.statusCode).toBe(200);
    expect(answered.json().status).toBe("completed");
    expect(answered.json().result.receipt.status).toBe("applied");
    expect(await commitments(app, token, "active")).toEqual([
      expect.objectContaining({ title: "Presentasi SPK" })
    ]);
  });

  it("returns PROVIDER_NOT_CONFIGURED when no AI provider is selected", async () => {
    context = await createTestApp();
    const { app } = context;
    const { token } = await registerAccount(app);
    const response = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: auth(token, "capture-no-provider"),
      payload: { text: "Buat catatan rapat besok", timezone: TIMEZONE }
    });
    expect(response.statusCode).toBe(412);
    expect(response.json().code).toBe("PROVIDER_NOT_CONFIGURED");
  });
});
