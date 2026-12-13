import type { Database } from "bun:sqlite";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type FauxProviderHandle
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { afterEach, describe, expect, it } from "vitest";
import { EncryptedCredentialStore } from "../src/ai/credential-store";
import { createEnvMasterKeyProtector } from "../src/ai/env-key-protector";
import { openDatabase } from "../src/db";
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
    models: [{ id: "faux-chat-1", name: "Faux Chat 1", contextWindow: 32_000 }],
    tokensPerSecond: 100_000
  });
  const models = builtinModels({ credentials });
  models.setProvider(faux.provider);
  return { credentials, faux, models };
}

async function setup() {
  const base = await createTestApp();
  const { credentials, faux, models } = createFauxRuntime(base.credentialsDir);
  await base.close();

  context = await createTestApp({
    credentials,
    models,
    clock: () => new Date(NOW)
  });
  const { app } = context;
  const { token } = await registerAccount(app);
  await app.inject({
    method: "PUT",
    url: "/v1/ai/credentials/faux-ai",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("uw-cred") },
    payload: { api_key: "sk-faux-unified-wiring-1234567890" }
  });
  await app.inject({
    method: "PUT",
    url: "/v1/ai/selection",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("uw-sel") },
    payload: { provider: "faux-ai", model: "faux-chat-1" }
  });
  return { app, token, faux };
}

function auth(token: string, key: string) {
  return { ...bearer(token), "idempotency-key": idempotencyKey(key) };
}

function createCapture(
  app: TestApp["app"],
  token: string,
  text: string,
  key: string,
  stream = false
) {
  return app.inject({
    method: "POST",
    url: `/v1/agent/capture-sessions${stream ? "?stream=true" : ""}`,
    headers: auth(token, key),
    payload: { text, timezone: TIMEZONE }
  });
}

function withDatabase<T>(work: (db: Database) => T): T {
  const db = openDatabase(context!.databasePath);
  try {
    return work(db);
  } finally {
    db.close();
  }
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

const askUserResponse = (toolCallId = "call_ask_wiring") =>
  fauxAssistantMessage(
    fauxToolCall(
      "ask_user",
      {
        questions: [
          {
            prompt: "Ujian selesai jam berapa?",
            options: ["17.00", "18.00"],
            allow_custom: true
          }
        ]
      },
      { id: toolCallId }
    )
  );

describe("unified wiring: Quick Prompt", () => {
  it("auto-applies a free event (kondangan) and can undo it", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Kondangan",
          start_at: "2026-12-13T02:00:00Z",
          end_at: "2026-12-13T04:00:00Z",
          kind: "fixed"
        })
      ),
      fauxAssistantMessage("Kondangan besok 09.00–11.00 sudah masuk jadwal. Bisa dibatalkan.")
    ]);

    const response = await createCapture(
      app,
      token,
      "Besok kondangan jam 9 sampai 11",
      "uw-kondangan"
    );
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe("completed");
    expect(body.result.receipt.status).toBe("applied");
    expect(body.result.receipt.undoable).toBe(true);
    const proposalId = body.result.receipt.proposal_id as string;
    expect(proposalId).toBeTruthy();

    withDatabase((db) => {
      expect(
        db.query("SELECT title, block_kind, status FROM commitments WHERE title = ?").get("Kondangan")
      ).toMatchObject({ title: "Kondangan", block_kind: "fixed", status: "active" });
    });

    const undo = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposalId}/undo`,
      headers: auth(token, "uw-kondangan-undo")
    });
    expect(undo.statusCode).toBe(200);

    withDatabase((db) => {
      expect(
        db.query("SELECT status FROM commitments WHERE title = ?").get("Kondangan")
      ).toMatchObject({ status: "cancelled" });
    });
  });

  it("pauses on ask_user, persists the pending tool call, and resumes with the answer", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([
      askUserResponse(),
      fauxAssistantMessage("Baik, ujian 17.00 sudah aku catat.")
    ]);

    const created = await createCapture(app, token, "Ujian SPK 4 Des", "uw-ask-create");
    expect(created.statusCode).toBe(200);
    const body = created.json();
    expect(body.status).toBe("waiting_for_user");
    expect(body.questions[0].question).toContain("selesai jam berapa");

    withDatabase((db) => {
      expect(
        db
          .query("SELECT pending_tool_call_id, pending_questions_json FROM agent_capture_sessions WHERE id = ?")
          .get(body.session_id)
      ).toMatchObject({ pending_tool_call_id: "call_ask_wiring" });
    });

    const answered = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${body.session_id}/answers`,
      headers: auth(token, "uw-ask-answer"),
      payload: { answers: { [body.questions[0].id]: "17.00" } }
    });
    expect(answered.statusCode).toBe(200);
    expect(answered.json().status).toBe("completed");
    expect(answered.json().result.text).toContain("17.00");

    withDatabase((db) => {
      expect(
        db
          .query("SELECT pending_tool_call_id FROM agent_capture_sessions WHERE id = ?")
          .get(body.session_id)
      ).toMatchObject({ pending_tool_call_id: null });
    });
  });

  it("streams ask_user and final events over SSE", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([askUserResponse("call_ask_stream")]);

    const streamed = await createCapture(app, token, "Ujian SPK 4 Des", "uw-stream", true);
    expect(streamed.statusCode).toBe(200);
    const events = parseSse(streamed.body);
    expect(events.some((event) => event.event === "ask_user")).toBe(true);
    const final = events.find((event) => event.event === "final");
    expect(final?.data).toMatchObject({ status: "waiting_for_user" });
  });

  it("previews a strategy plan, revises it with full context, then applies on confirm", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("propose_strategy_plan", {
          anchor_event: {
            title: "Ujian Basis Data",
            start_at: "2026-12-17T02:00:00Z",
            end_at: "2026-12-17T04:00:00Z"
          },
          blocks: [
            {
              title: "Belajar 1",
              start_at: "2026-12-13T05:00:00Z",
              end_at: "2026-12-13T06:00:00Z",
              reason: "Jam fokus siang"
            }
          ],
          summary: "Rencana Ujian Basis Data"
        })
      ),
      fauxAssistantMessage("Rencana menunggu persetujuanmu.")
    ]);

    const created = await createCapture(
      app,
      token,
      "Ujian Basis Data Kamis, susun rencana belajar",
      "uw-strategy-create"
    );
    const body = created.json();
    expect(body.status).toBe("waiting_for_confirmation");
    expect(body.proposal.unified.proposals[0].kind).toBe("strategy_plan");

    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("propose_strategy_plan", {
          anchor_event: {
            title: "Ujian Basis Data",
            start_at: "2026-12-17T02:00:00Z",
            end_at: "2026-12-17T04:00:00Z"
          },
          blocks: [
            {
              title: "Belajar 1",
              start_at: "2026-12-13T12:00:00Z",
              end_at: "2026-12-13T13:00:00Z",
              reason: "Malam lebih tenang"
            }
          ],
          summary: "Rencana Ujian Basis Data Revisi"
        })
      ),
      fauxAssistantMessage("Rencana sudah diperbarui.")
    ]);

    const revised = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${body.session_id}/revise`,
      headers: auth(token, "uw-strategy-revise"),
      payload: { instruction: "Geser blok belajar ke malam" }
    });
    expect(revised.statusCode).toBe(200);
    expect(revised.json().proposal.unified.proposals[0].title).toBe(
      "Rencana Ujian Basis Data Revisi"
    );

    const confirmed = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${body.session_id}/confirm`,
      headers: auth(token, "uw-strategy-confirm"),
      payload: { approved: true }
    });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json().status).toBe("completed");
    expect(confirmed.json().result.receipt.status).toBe("applied");

    withDatabase((db) => {
      const task = db.query("SELECT status, deadline FROM tasks LIMIT 1").get() as {
        status: string;
        deadline: string | null;
      };
      expect(task.status).toBe("scheduled");
      expect(task.deadline).not.toBeNull();
      const revision = db
        .query("SELECT sessions_json FROM plan_revisions WHERE status = 'active'")
        .get() as { sessions_json: string };
      expect(revision.sessions_json).toContain("Belajar 1");
    });
  });
});

describe("unified wiring: Chat", () => {
  it("escalates a paused Quick Prompt into Chat and resumes the pending ask_user there", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([askUserResponse("call_ask_escalate")]);

    const created = await createCapture(app, token, "Ujian SPK 4 Des", "uw-escalate-create");
    const body = created.json();
    expect(body.status).toBe("waiting_for_user");

    const escalated = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${body.session_id}/escalate`,
      headers: auth(token, "uw-escalate")
    });
    expect(escalated.statusCode).toBe(201);
    const assistantSessionId = escalated.json().assistant_session_id as string;

    withDatabase((db) => {
      expect(
        db
          .query("SELECT pending_tool_call_id FROM assistant_sessions WHERE id = ?")
          .get(assistantSessionId)
      ).toMatchObject({ pending_tool_call_id: "call_ask_escalate" });
    });

    faux.setResponses([fauxAssistantMessage("Oke, ujian Kamis 17.00 sudah dicatat.")]);
    const chat = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${assistantSessionId}/messages`,
      headers: auth(token, "uw-chat-resume"),
      payload: { content: "17.00", timezone: TIMEZONE }
    });
    expect(chat.statusCode).toBe(200);
    expect(chat.json().provider_status).toBe("used");

    withDatabase((db) => {
      expect(
        db
          .query("SELECT pending_tool_call_id FROM assistant_sessions WHERE id = ?")
          .get(assistantSessionId)
      ).toMatchObject({ pending_tool_call_id: null });
    });
  });

  it("keeps out-of-scope requests at zero tool calls on both endpoints", async () => {
    const { app, token, faux } = await setup();

    faux.setResponses([
      fauxAssistantMessage(
        "MalamIn tidak mengerjakan soal. Aku bisa membantu menjadwalkan belajarnya."
      )
    ]);
    const quick = await createCapture(
      app,
      token,
      "Tulis seluruh jawaban soal kalkulus",
      "uw-oos-quick"
    );
    expect(quick.statusCode).toBe(200);
    expect(quick.json().status).toBe("completed");
    expect(quick.json().result.receipts).toEqual([]);
    expect(quick.json().result.applied_changes).toEqual([]);

    const escalated = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${quick.json().session_id}/escalate`,
      headers: auth(token, "uw-oos-escalate")
    });
    expect(escalated.statusCode).toBe(201);
    const assistantSessionId = escalated.json().assistant_session_id as string;

    faux.setResponses([
      fauxAssistantMessage(
        "MalamIn tidak mengerjakan soal. Aku bisa membantu menjadwalkan belajarnya."
      )
    ]);
    const chat = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${assistantSessionId}/messages`,
      headers: auth(token, "uw-oos-chat"),
      payload: { content: "Kerjakan soal kalkulus ini", timezone: TIMEZONE }
    });
    expect(chat.statusCode).toBe(200);
    expect(chat.json().tools_used).toEqual([]);
    expect(chat.json().proposals).toEqual([]);

    withDatabase((db) => {
      expect(db.query("SELECT COUNT(*) AS count FROM commitments").get()).toEqual({ count: 0 });
      expect(db.query("SELECT COUNT(*) AS count FROM tasks").get()).toEqual({ count: 0 });
    });
  });
});
