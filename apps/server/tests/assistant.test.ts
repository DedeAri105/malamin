import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EncryptedCredentialStore } from "../src/ai/credential-store";
import { createEnvMasterKeyProtector } from "../src/ai/env-key-protector";
import {
  buildWorkspaceSnapshot,
  computeCalendarFreeSlotsReport,
  computeRescheduleProposal
} from "../src/ai/assistant-agent";
import {
  MALAMIN_ASSISTANT_SKILL,
  buildMalaminAssistantSystemPrompt
} from "../src/ai/skills/malamin-assistant.skill";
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

  it("blocks out-of-scope prompts before any model or tool call", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([fauxAssistantMessage("Should never run")]);
    context = await createTestApp({ credentials, models });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("oos-cred") },
      payload: { api_key: "sk-faux-oos-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("oos-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const sessionRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("oos-ses") },
      payload: {}
    });
    const sessionId = sessionRes.json().id as string;

    const msgRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("oos-msg") },
      payload: {
        content: "Kerjakan makalahku lalu submit tugas ke LMS",
        timezone: TEST_TIMEZONE
      }
    });
    expect(msgRes.statusCode).toBe(200);
    const body = msgRes.json();
    expect(body.provider_status).toBe("not_used");
    expect(body.tools_used).toEqual([]);
    expect(body.proposals).toEqual([]);
    expect(body.assistant_message.content).toContain("MalamIn");
    expect(faux.state.callCount).toBe(0);
  });

  it("stages diff approval cards via faux provider without touching DB until explicitly approved, and guards hash & context_version", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      // Turn 1: inspect workspace
      fauxAssistantMessage(
        [fauxToolCall("get_workspace_snapshot", {}, { id: "tc_snap" })],
        { stopReason: "toolUse" }
      ),
      // Turn 2: propose availability, commitment, and task draft
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_availability_update",
            {
              sleep_start: "23:30",
              sleep_end: "06:30",
              quiet_hours_start: "22:00",
              quiet_hours_end: "07:00"
            },
            { id: "tc_avl" }
          ),
          fauxToolCall(
            "propose_commitment_create",
            {
              title: "Rapat Himpunan",
              start_at: "2026-11-27T12:00:00Z",
              end_at: "2026-11-27T13:30:00Z"
            },
            { id: "tc_cmt" }
          ),
          fauxToolCall(
            "propose_task_draft",
            {
              title: "Siapkan slide SPK",
              tags: ["kuliah", "spk"],
              estimate_minutes: 60,
              priority: "high"
            },
            { id: "tc_tdr" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      // Turn 3: assistant text reply
      fauxAssistantMessage(
        "Saya sudah menyiapkan 3 kartu usulan perubahan di bawah. Tinjau diff lalu klik Setujui untuk menerapkan."
      )
    ]);

    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);

    // Seed a foreign account & proposal to verify cross-account proposal isolation
    app.db
      .prepare(
        `INSERT INTO users (id, display_name, pin_hash, timezone, onboarding_completed, version, created_at, updated_at)
         VALUES ('usr_foreign_prop', 'Akun Asing Prop', 'hash', 'Asia/Jakarta', 0, 1, '2026-11-26T03:00:00Z', '2026-11-26T03:00:00Z')`
      )
      .run();
    app.db
      .prepare(
        `INSERT INTO assistant_sessions (id, account_id, title, created_at, updated_at)
         VALUES ('asx_foreign_prop', 'usr_foreign_prop', 'Sesi Asing', '2026-11-26T03:00:00Z', '2026-11-26T03:00:00Z')`
      )
      .run();
    app.db
      .prepare(
        `INSERT INTO assistant_messages (id, session_id, account_id, role, content, created_at)
         VALUES ('ams_foreign_prop', 'asx_foreign_prop', 'usr_foreign_prop', 'assistant', 'Hi', '2026-11-26T03:00:00Z')`
      )
      .run();
    app.db
      .prepare(
        `INSERT INTO assistant_proposals
          (id, session_id, message_id, account_id, action_type, title, summary, payload_json, diff_json, proposal_hash, expected_context_version, created_at)
         VALUES ('apr_foreign', 'asx_foreign_prop', 'ams_foreign_prop', 'usr_foreign_prop', 'create_task_draft', 'T', 'S', '{}', '[]', 'sha256:abc', 1, '2026-11-26T03:00:00Z')`
      )
      .run();

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("faux-cred") },
      payload: { api_key: "sk-faux-asst-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("faux-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const sesRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("faux-ses") },
      payload: {}
    });
    const sessionId = sesRes.json().id as string;

    const msgRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("faux-msg") },
      payload: {
        content: "Atur tidur 23:30-06:30, tambah rapat himpunan besok malam, dan buat draf slide SPK 60 menit",
        timezone: TEST_TIMEZONE
      }
    });
    expect(msgRes.statusCode).toBe(200);
    const body = msgRes.json();
    expect(body.provider_status).toBe("used");
    expect(body.session.title).not.toBe("Sesi Baru");
    expect(body.tools_used).toEqual([
      "get_workspace_snapshot",
      "propose_availability_update",
      "propose_commitment_create",
      "propose_task_draft"
    ]);
    expect(body.proposals).toHaveLength(3);

    // DB must remain completely untouched before approval!
    const avlBefore = await app.inject({ method: "GET", url: "/v1/availability", headers: bearer(token) });
    expect(avlBefore.json()).toBeNull();
    const cmtBefore = await app.inject({ method: "GET", url: "/v1/commitments", headers: bearer(token) });
    expect(cmtBefore.json().items).toEqual([]);
    const tdrBefore = await app.inject({ method: "GET", url: "/v1/task-drafts", headers: bearer(token) });
    expect(tdrBefore.json().items).toEqual([]);

    const [avlProp, cmtProp, tdrProp] = body.proposals as Array<{
      id: string;
      action_type: string;
      proposal_hash: string;
      expected_context_version: number;
    }>;

    // Cross-account proposal isolation
    const foreignApprove = await app.inject({
      method: "POST",
      url: "/v1/assistant/proposals/apr_foreign/approve",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("foreign-app") },
      payload: { proposal_hash: "sha256:abc" }
    });
    expect(foreignApprove.statusCode).toBe(404);

    // Reject wrong proposal_hash with 409 APPROVAL_REQUIRED
    const badHashRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${avlProp!.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("bad-hash") },
      payload: { proposal_hash: "sha256:tampered" }
    });
    expect(badHashRes.statusCode).toBe(409);
    expect(badHashRes.json().code).toBe("APPROVAL_REQUIRED");

    // Approve availability proposal -> applies DB write and bumps context_version (1 -> 2)
    const appAvlRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${avlProp!.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("app-avl") },
      payload: { proposal_hash: avlProp!.proposal_hash }
    });
    expect(appAvlRes.statusCode, appAvlRes.body).toBe(200);
    expect(appAvlRes.json().proposal.status).toBe("approved");
    expect(appAvlRes.json().context_version).toBe(2);

    const avlAfter = await app.inject({ method: "GET", url: "/v1/availability", headers: bearer(token) });
    expect(avlAfter.json()).toMatchObject({ sleep_start: "23:30", sleep_end: "06:30" });

    // Stale expected_context_version on commitment proposal (still expects v1, now v2) -> 409 CONTEXT_VERSION_CONFLICT
    const staleCmtRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${cmtProp!.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("stale-cmt") },
      payload: { proposal_hash: cmtProp!.proposal_hash }
    });
    expect(staleCmtRes.statusCode).toBe(409);
    expect(staleCmtRes.json().code).toBe("CONTEXT_VERSION_CONFLICT");

    const cmtStillEmpty = await app.inject({ method: "GET", url: "/v1/commitments", headers: bearer(token) });
    expect(cmtStillEmpty.json().items).toEqual([]);

    // Reject task draft proposal -> status rejected, DB untouched
    const rejRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${tdrProp!.id}/reject`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rej-tdr") },
      payload: {}
    });
    expect(rejRes.statusCode).toBe(200);
    expect(rejRes.json().proposal.status).toBe("rejected");

    const tdrStillEmpty = await app.inject({ method: "GET", url: "/v1/task-drafts", headers: bearer(token) });
    expect(tdrStillEmpty.json().items).toEqual([]);

    // Audit trail recorded
    const audits = listAuditEvents(app.db, 50);
    expect(audits.some((a) => a.action === "assistant.proposal.approve")).toBe(true);
    expect(audits.some((a) => a.action === "assistant.proposal.reject")).toBe(true);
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

  it("streams SSE activity and final events when stream=true", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("get_workspace_snapshot", {}, { id: "tc_sse" })], {
        stopReason: "toolUse"
      }),
      fauxAssistantMessage("Jadwalmu masih longgar sore ini.")
    ]);

    context = await createTestApp({ credentials, models });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("sse-cred") },
      payload: { api_key: "sk-faux-sse-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("sse-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const sesRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("sse-ses") },
      payload: {}
    });
    const sessionId = sesRes.json().id as string;

    const sseRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages?stream=true`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("sse-msg") },
      payload: { content: "Cek jadwal saya sore ini", timezone: TEST_TIMEZONE }
    });
    expect(sseRes.statusCode).toBe(200);
    expect(sseRes.headers["content-type"]).toContain("text/event-stream");
    expect(sseRes.body).toContain("event: activity");
    expect(sseRes.body).toContain("event: final");
    expect(sseRes.body).toContain("Jadwalmu masih longgar sore ini.");
  });

  it("records the prompt token footprint of the last turn", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([fauxAssistantMessage("Jadwalmu masih longgar sore ini.")]);

    context = await createTestApp({ credentials, models });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("tokens-cred") },
      payload: { api_key: "sk-faux-tokens-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("tokens-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const sesRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("tokens-ses") },
      payload: {}
    });
    const sessionId = sesRes.json().id as string;

    const res = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("tokens-msg") },
      payload: { content: "Cek jadwal saya sore ini", timezone: TEST_TIMEZONE }
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.assistant_message.input_tokens).toBeGreaterThan(0);
    expect(body.assistant_message.context_window).toBeGreaterThan(0);
  });

  it("preserves and extracts clarification options from AI stage_task in POST /v1/captures", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Presentasi SPK",
              clarification_questions: [
                {
                  question: "Pilih tanggal presentasi yang dimaksud",
                  options: ["Jumat 27 Nov", "Senin 30 Nov"]
                },
                "Durasi 45 menit atau 60 menit?"
              ]
            },
            { id: "tc_cap_opts" }
          )
        ],
        { stopReason: "toolUse" }
      )
    ]);

    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("opt-cred") },
      payload: { api_key: "sk-faux-opts-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("opt-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("opt-cap") },
      payload: { text: "Saya ada presentasi SPK", timezone: TEST_TIMEZONE }
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("needs_clarification");
    expect(body.questions).toHaveLength(2);
    expect(body.questions[0]).toMatchObject({
      field: "deadline",
      options: ["Jumat 27 Nov", "Senin 30 Nov"]
    });
    expect(body.questions[1]).toMatchObject({
      field: "estimate_minutes",
      options: ["45 menit", "60 menit"]
    });
  });

  it("proposes and applies deterministic reschedule_plan when user asks Assistant to reschedule", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("get_workspace_snapshot", {}, { id: "tc_rs_snap" })], {
        stopReason: "toolUse"
      }),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_plan_reschedule",
            {
              window_start_at: "2026-11-27T02:00:00Z",
              window_end_at: "2026-11-29T10:00:00Z",
              distribution: "spread_days",
              reason: "Hari ini penuh komitmen"
            },
            { id: "tc_rs_prop" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Saya sudah menyiapkan usulan jadwal ulang di slot kosong.")
    ]);

    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rs-cred") },
      payload: { api_key: "sk-faux-rs-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rs-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const draftRes = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rs-draft") },
      payload: {
        title: "Presentasi SPK",
        estimate_minutes: 90,
        deadline: "2026-11-30T03:00:00Z"
      }
    });
    const draft = draftRes.json();
    await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draft.id}/stage`,
      headers: {
        ...bearer(token),
        "if-match": `"${draft.version}"`,
        "idempotency-key": idempotencyKey("rs-stage")
      }
    });

    const sesRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rs-ses") },
      payload: {}
    });
    const sessionId = sesRes.json().id as string;

    const msgRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rs-msg") },
      payload: {
        content: "Jadwal hari ini penuh, bantu jadwalkan ulang Presentasi SPK",
        timezone: TEST_TIMEZONE,
        execution_mode: "confirm_all"
      }
    });
    expect(msgRes.statusCode).toBe(200);
    const prop = msgRes.json().proposals[0];
    expect(prop).toBeDefined();
    expect(prop.action_type).toBe("reschedule_plan");

    // Before approve: no active plan revision
    const revBefore = await app.inject({
      method: "GET",
      url: "/v1/plan-revisions?status=active",
      headers: bearer(token)
    });
    expect(revBefore.json().items).toHaveLength(0);

    // Approve -> atomically creates active PlanRevision + Reminders
    const appRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${prop.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rs-app") },
      payload: { proposal_hash: prop.proposal_hash }
    });
    expect(appRes.statusCode).toBe(200);
    expect(appRes.json().applied_resource_id).toMatch(/^rev_/);

    const revAfter = await app.inject({
      method: "GET",
      url: "/v1/plan-revisions?status=active",
      headers: bearer(token)
    });
    expect(revAfter.json().items).toHaveLength(1);
    expect(revAfter.json().items[0].sessions.length).toBeGreaterThanOrEqual(1);

    const versions = app.db
      .query(
        `SELECT pc.context_version AS context_version,
                pr.context_version AS revision_version,
                a.expected_context_version AS approval_version
         FROM planning_contexts pc
         JOIN plan_revisions pr ON pr.account_id = pc.account_id AND pr.id = ?
         JOIN approvals a ON a.id = pr.approval_id`
      )
      .get(revAfter.json().items[0].id) as
      | { context_version: number; revision_version: number; approval_version: number }
      | null;
    if (!versions) throw new Error("plan revision not persisted");
    expect(versions.revision_version).toBe(versions.context_version);
    expect(versions.approval_version).toBe(versions.context_version);
  });

  it("exposes scheduled sessions in buildWorkspaceSnapshot, nudges once on empty text, and falls back honestly if text remains empty", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      // Run 1: Turn 1 inspects snapshot -> Turn 2 hits length with empty text -> Turn 3 nudge succeeds!
      fauxAssistantMessage([fauxToolCall("get_workspace_snapshot", {}, { id: "tc_emp_snap" })], {
        stopReason: "toolUse"
      }),
      fauxAssistantMessage("", { stopReason: "length" }),
      fauxAssistantMessage("Jadwal SPK kamu Jumat malam bentrok dengan agenda makan; saya sarankan menggesernya ke Sabtu pagi."),
      // Run 2: Turn 1 returns empty text with stopReason "length" -> Turn 2 nudge STILL returns empty text -> honest fallback!
      fauxAssistantMessage("", { stopReason: "length" }),
      fauxAssistantMessage("", { stopReason: "length" })
    ]);

    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-27T01:00:00Z")
    });
    const { app } = context;
    const { token, body: regBody } = await registerAccount(app);
    const accountId = regBody.account.id;

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("emp-cred") },
      payload: { api_key: "sk-faux-emp-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("emp-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    // Seed task + active plan revision so buildWorkspaceSnapshot has scheduled sessions
    const draftRes = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("emp-tdr") },
      payload: {
        title: "Tugas SPK",
        estimate_minutes: 60,
        deadline: "2026-11-28T10:00:00Z"
      }
    });
    const draft = draftRes.json();
    const stageRes = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draft.id}/stage`,
      headers: {
        ...bearer(token),
        "if-match": `"${draft.version}"`,
        "idempotency-key": idempotencyKey("emp-stage")
      }
    });
    const taskId = stageRes.json().id as string;

    const planDraftRes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("emp-pln") },
      payload: {
        task_ids: [taskId],
        window: {
          start_at: "2026-11-27T12:00:00Z",
          end_at: "2026-11-27T15:00:00Z",
          timezone: TEST_TIMEZONE
        },
        current_energy: "medium"
      }
    });
    const planDraft = planDraftRes.json();
    const approvePlanRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planDraft.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("emp-dec") },
      payload: {
        decision: "approve",
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version
      }
    });
    await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planDraft.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("emp-apply") },
      payload: {
        draft_id: planDraft.id,
        plan_hash: planDraft.plan_hash,
        expected_context_version: planDraft.expected_context_version,
        approval_token: approvePlanRes.json().approval.approval_token
      }
    });

    const snapshot = buildWorkspaceSnapshot(app.db, accountId, "2026-11-27T01:00:00Z");
    expect(snapshot.active_plan_revision).not.toBeNull();
    expect(snapshot.active_plan_revision!.sessions.length).toBeGreaterThanOrEqual(1);
    expect(snapshot.active_plan_revision!.sessions[0]).toMatchObject({
      task_id: taskId,
      title: expect.stringContaining("Tugas SPK"),
      start_at: expect.any(String),
      end_at: expect.any(String)
    });

    const sesRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("emp-ses") },
      payload: {}
    });
    const sessionId = sesRes.json().id as string;

    // Run 1: Empty text after tool use recovers cleanly via single follow-up nudge
    const run1Res = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("emp-msg1") },
      payload: {
        content: "Cek jadwal SPK hari Jumat dong",
        timezone: TEST_TIMEZONE
      }
    });
    expect(run1Res.statusCode).toBe(200);
    expect(run1Res.json().provider_status).toBe("used");
    expect(run1Res.json().assistant_message.content).toContain("Sabtu pagi");

    // Run 2: Repeated empty/truncated text never returns generic filler with provider_status="used"
    const run2Res = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("emp-msg2") },
      payload: {
        content: "Apa ringkasan jadwal saya?",
        timezone: TEST_TIMEZONE
      }
    });
    expect(run2Res.statusCode).toBe(200);
    const body2 = run2Res.json();
    expect(body2.provider_status).toBe("unavailable");
    expect(body2.provider_error).toMatchObject({ code: "provider_error" });
    expect(body2.assistant_message.content).not.toBe(
      "Ada hal lain dalam jadwal atau kegiatanmu yang ingin kita bahas?"
    );
    expect(body2.assistant_message.content).toContain("Ringkasan ruang kerjamu");
  });

  it("replaces the last pair only after successful regeneration and rejects non-last or approved messages with 409", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      // Turn 1: initial answer with a pending proposal
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_task_draft",
            { title: "Draf Awal", estimate_minutes: 30 },
            { id: "tc_retry_1" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Jawaban pertama."),
      // Turn 2: retried answer for the same user prompt
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_task_draft",
            { title: "Draf Ulang", estimate_minutes: 45 },
            { id: "tc_retry_2" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Jawaban ulang yang lebih jelas."),
      // Turn 3: another message pair so Turn 2 is no longer last
      fauxAssistantMessage("Pesan berikutnya.")
    ]);

    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ret-cred") },
      payload: { api_key: "sk-faux-retry-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ret-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const sesRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ret-ses") },
      payload: {}
    });
    const sessionId = sesRes.json().id as string;

    const m1 = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ret-m1") },
      payload: {
        content: "Buatkan draf tugas audit",
        timezone: TEST_TIMEZONE,
        execution_mode: "confirm_all"
      }
    });
    expect(m1.statusCode).toBe(200);
    const m1Body = m1.json();
    const firstAssistantId = m1Body.assistant_message.id as string;
    const firstProposalId = m1Body.proposals[0].id as string;

    // Retry last assistant message with pending proposal -> succeeds & uses original user prompt
    const retryRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ret-m1-retry") },
      payload: {
        content: "Teks ini harus diabaikan saat retry",
        timezone: TEST_TIMEZONE,
        execution_mode: "confirm_all",
        retry_of_message_id: firstAssistantId
      }
    });
    expect(retryRes.statusCode).toBe(200);
    const retryBody = retryRes.json();
    expect(retryBody.user_message.content).toBe("Buatkan draf tugas audit");
    expect(retryBody.assistant_message.content).toBe("Jawaban ulang yang lebih jelas.");
    expect(retryBody.proposals).toHaveLength(1);
    expect(retryBody.proposals[0].title).toContain("Draf Ulang");

    const detailAfterRetry = (
      await app.inject({
        method: "GET",
        url: `/v1/assistant/sessions/${sessionId}`,
        headers: bearer(token)
      })
    ).json();
    expect(detailAfterRetry.messages).toHaveLength(2);
    expect(detailAfterRetry.proposals.some((p: { id: string }) => p.id === firstProposalId)).toBe(
      false
    );

    // Approve the new proposal -> retrying that message now returns 409
    const approveRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${retryBody.proposals[0].id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ret-approve") },
      payload: { proposal_hash: retryBody.proposals[0].proposal_hash }
    });
    expect(approveRes.statusCode).toBe(200);

    const retryApprovedRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ret-approved-409") },
      payload: {
        content: "Coba ulang",
        timezone: TEST_TIMEZONE,
        retry_of_message_id: retryBody.assistant_message.id
      }
    });
    expect(retryApprovedRes.statusCode).toBe(409);

    // Add a second turn, then retrying Turn 1's user/assistant message fails with 409 (not last)
    const m2 = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ret-m2") },
      payload: { content: "Cek agenda besok", timezone: TEST_TIMEZONE }
    });
    expect(m2.statusCode).toBe(200);

    const retryNonLast = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ret-nonlast") },
      payload: {
        content: "Coba ulang",
        timezone: TEST_TIMEZONE,
        retry_of_message_id: retryBody.assistant_message.id
      }
    });
    expect(retryNonLast.statusCode).toBe(409);

    const retryUserRole = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ret-userrole") },
      payload: {
        content: "Coba ulang",
        timezone: TEST_TIMEZONE,
        retry_of_message_id: m2.json().user_message.id
      }
    });
    expect(retryUserRole.statusCode).toBe(409);

    const audits = listAuditEvents(app.db, 50);
    expect(audits.some((a) => a.action === "assistant.message.retry")).toBe(true);
  });

  it("filters legacy filler assistant messages from buildHistoryMessages while preserving user/assistant alternation", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    const streamSpy = vi.spyOn(models, "streamSimple");
    await tempBase.close();

    faux.setResponses([fauxAssistantMessage("Ringkasan tugasmu sudah rapi.")]);

    context = await createTestApp({ credentials, models });
    const { app } = context;
    const { token, body: regBody } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("flt-cred") },
      payload: { api_key: "sk-faux-filter-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("flt-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const sesRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("flt-ses") },
      payload: {}
    });
    const sessionId = sesRes.json().id as string;

    // Seed old user + legacy filler assistant + normal user + normal assistant
    app.db
      .prepare(
        `INSERT INTO assistant_messages (id, session_id, account_id, role, content, created_at)
         VALUES
           ('ams_f_u1', ?, ?, 'user', 'Pesan lama tanpa jawaban berguna', '2026-11-26T01:00:00Z'),
           ('ams_f_a1', ?, ?, 'assistant', 'Ada hal lain dalam jadwal atau kegiatanmu yang ingin kita bahas?', '2026-11-26T01:00:01Z'),
           ('ams_f_u2', ?, ?, 'user', 'Apa jadwal saya?', '2026-11-26T01:01:00Z'),
           ('ams_f_a2', ?, ?, 'assistant', 'Jadwalmu kosong hari ini.', '2026-11-26T01:01:01Z')`
      )
      .run(
        sessionId,
        regBody.account.id,
        sessionId,
        regBody.account.id,
        sessionId,
        regBody.account.id,
        sessionId,
        regBody.account.id
      );

    const msgRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("flt-msg") },
      payload: { content: "Cek lagi dong", timezone: TEST_TIMEZONE }
    });
    expect(msgRes.statusCode).toBe(200);

    const sentMessages = streamSpy.mock.calls[0]?.[1]?.messages ?? [];
    const serialized = JSON.stringify(sentMessages);
    expect(serialized).not.toContain("Ada hal lain dalam jadwal atau kegiatanmu yang ingin kita bahas?");
    expect(serialized).not.toContain("Pesan lama tanpa jawaban berguna");

    const roles = sentMessages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => m.role);
    expect(roles).toEqual(["user", "assistant", "user"]);
  });

  it("streams thinking, text, and step events via SSE without persisting thinking text in SQLite or audit logs", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    const secretThinking = "PROSES_BERPIKIR_RAHASIA_12345";
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxThinking(secretThinking),
          fauxToolCall("get_workspace_snapshot", {}, { id: "tc_sse_think" })
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage([fauxText("Jadwalmu masih tersedia pukul 14:00.")])
    ]);

    context = await createTestApp({ credentials, models });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("thk-cred") },
      payload: { api_key: "sk-faux-thk-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("thk-sel") },
      payload: { provider: "faux-ai", model: "faux-reason-1" }
    });

    const sesRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("thk-ses") },
      payload: {}
    });
    const sessionId = sesRes.json().id as string;

    const sseRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages?stream=true`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("thk-msg") },
      payload: { content: "Kapan saya bisa kerja?", timezone: TEST_TIMEZONE }
    });
    expect(sseRes.statusCode).toBe(200);
    expect(sseRes.body).toContain("event: thinking");
    const thinkingText = sseRes.body
      .split("\n\n")
      .filter((frame) => frame.startsWith("event: thinking\n"))
      .map((frame) => {
        const line = frame.split("\n").find((l) => l.startsWith("data:"));
        return line ? (JSON.parse(line.slice(5).trim()).delta as string) : "";
      })
      .join("");
    expect(thinkingText).toBe(secretThinking);
    expect(sseRes.body).toContain("event: step");
    expect(sseRes.body).toContain('"tool":"get_workspace_snapshot"');
    expect(sseRes.body).toContain('"status":"start"');
    expect(sseRes.body).toContain('"status":"end"');
    expect(sseRes.body).toContain("event: text");
    expect(sseRes.body).toContain("event: final");

    // Thinking text must NEVER be persisted in assistant_messages or audit_events
    const storedMsgs = app.db
      .query("SELECT content FROM assistant_messages WHERE session_id = ?")
      .all(sessionId) as Array<{ content: string }>;
    expect(JSON.stringify(storedMsgs)).not.toContain(secretThinking);

    const audits = listAuditEvents(app.db, 50);
    const msgAudit = audits.find((a) => a.action === "assistant.message");
    expect(msgAudit).toBeDefined();
    expect(msgAudit!.details).not.toContain(secretThinking);
    expect(JSON.parse(msgAudit!.details).thinking_chars).toBe(secretThinking.length);
  });

  it("produces schedule_diff on reschedule_plan, revises via POST /revise with pinned_sessions, and approves the revised proposal", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("get_workspace_snapshot", {}, { id: "tc_rev_snap" })], {
        stopReason: "toolUse"
      }),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_plan_reschedule",
            {
              window_start_at: "2026-11-27T02:00:00Z",
              window_end_at: "2026-11-28T10:00:00Z",
              distribution: "auto",
              reason: "Cari slot kosong baru"
            },
            { id: "tc_rev_prop" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Saya sudah menyiapkan usulan perubahan jadwal.")
    ]);

    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rev-cred") },
      payload: { api_key: "sk-faux-rev-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rev-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const draftRes = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rev-tdr") },
      payload: {
        title: "Presentasi Arsitektur",
        estimate_minutes: 60,
        deadline: "2026-11-30T10:00:00Z"
      }
    });
    const tdr = draftRes.json();
    const taskRes = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${tdr.id}/stage`,
      headers: {
        ...bearer(token),
        "if-match": `"${tdr.version}"`,
        "idempotency-key": idempotencyKey("rev-stg")
      }
    });
    const taskId = taskRes.json().id as string;

    const sesRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rev-ses") },
      payload: {}
    });
    const sessionId = sesRes.json().id as string;

    const msgRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rev-msg") },
      payload: {
        content: "Tolong atur ulang jadwal presentasi",
        timezone: TEST_TIMEZONE,
        execution_mode: "confirm_all"
      }
    });
    expect(msgRes.statusCode).toBe(200);
    const oldProp = msgRes.json().proposals[0];
    expect(oldProp.action_type).toBe("reschedule_plan");
    expect(oldProp.title).toBe("Usulan jadwal baru");
    expect(oldProp.summary.toLowerCase()).not.toContain("sesi");
    expect(JSON.stringify(oldProp.diff).toLowerCase()).not.toContain("sesi");
    expect(oldProp.schedule_diff).not.toBeNull();
    expect(oldProp.schedule_diff.changes.length).toBeGreaterThanOrEqual(1);
    expect(oldProp.schedule_diff.changes[0]).toMatchObject({
      task_id: taskId,
      preparation_step_id: null,
      change: "added"
    });

    // Revise with invalid override -> 422
    const badRevise = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${oldProp.id}/revise`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rev-bad") },
      payload: {
        proposal_hash: oldProp.proposal_hash,
        session_overrides: [
          {
            task_id: taskId,
            preparation_step_id: "step_nonexistent",
            start_at: "2026-11-29T03:00:00Z"
          }
        ]
      }
    });
    expect(badRevise.statusCode).toBe(422);

    // Revise with valid pinned session outside initial window -> old proposal expired, new pending proposal created
    const pinnedStartAt = "2026-11-29T03:00:00Z";
    const reviseRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${oldProp.id}/revise`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rev-ok") },
      payload: {
        proposal_hash: oldProp.proposal_hash,
        session_overrides: [
          {
            task_id: taskId,
            preparation_step_id: null,
            start_at: pinnedStartAt
          }
        ]
      }
    });
    expect(reviseRes.statusCode).toBe(200);
    const newProp = reviseRes.json().proposal;
    expect(newProp.id).not.toBe(oldProp.id);
    expect(newProp.status).toBe("pending");
    expect(newProp.message_id).toBe(oldProp.message_id);
    expect(newProp.proposal_hash).not.toBe(oldProp.proposal_hash);
    expect(newProp.schedule_diff.changes[0].after.start_at).toBe(pinnedStartAt);

    // Old proposal must now be expired and cannot be approved
    const approveOld = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${oldProp.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rev-app-old") },
      payload: { proposal_hash: oldProp.proposal_hash }
    });
    expect(approveOld.statusCode).toBe(409);

    // Approve new revised proposal -> active PlanRevision keeps pinned start_at and expanded window
    const approveNew = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${newProp.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rev-app-new") },
      payload: { proposal_hash: newProp.proposal_hash }
    });
    expect(approveNew.statusCode).toBe(200);

    const activeRev = (
      await app.inject({
        method: "GET",
        url: "/v1/plan-revisions?status=active",
        headers: bearer(token)
      })
    ).json().items[0];
    expect(activeRev.sessions[0].start_at).toBe(pinnedStartAt);
    expect(Date.parse(activeRev.window.end_at)).toBeGreaterThanOrEqual(
      Date.parse("2026-11-29T04:00:00Z")
    );
  });

  it("preserves existing active revision sessions of other tasks when rescheduling only a specific task_ids subset", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prs-cred") },
      payload: { api_key: "sk-faux-prs-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prs-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    // 1. Create & stage Task A, then schedule and apply Plan Revision #1 containing Task A
    const draftARes = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prs-tdr-a") },
      payload: {
        title: "Belajar Matematika",
        estimate_minutes: 60,
        deadline: "2026-11-28T10:00:00Z"
      }
    });
    const draftA = draftARes.json();
    const taskARes = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draftA.id}/stage`,
      headers: {
        ...bearer(token),
        "if-match": `"${draftA.version}"`,
        "idempotency-key": idempotencyKey("prs-stg-a")
      }
    });
    const taskAId = taskARes.json().id as string;

    const planDraftRes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prs-pln-a") },
      payload: {
        task_ids: [taskAId],
        preparation_steps: [],
        window: {
          start_at: "2026-11-27T02:00:00Z",
          end_at: "2026-11-27T08:00:00Z",
          timezone: TEST_TIMEZONE
        }
      }
    });
    expect(planDraftRes.statusCode).toBe(201);
    const planDraftA = planDraftRes.json();

    const decARes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planDraftA.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prs-dec-a") },
      payload: {
        decision: "approve",
        plan_hash: planDraftA.plan_hash,
        expected_context_version: planDraftA.expected_context_version
      }
    });
    expect(decARes.statusCode).toBe(200);

    const applyARes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${planDraftA.id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prs-app-a") },
      payload: {
        draft_id: planDraftA.id,
        plan_hash: planDraftA.plan_hash,
        expected_context_version: planDraftA.expected_context_version,
        approval_token: decARes.json().approval.approval_token
      }
    });
    expect(applyARes.statusCode).toBe(201);

    const rev1 = (
      await app.inject({
        method: "GET",
        url: "/v1/plan-revisions?status=active",
        headers: bearer(token)
      })
    ).json().items[0];
    expect(rev1.revision_number).toBe(1);
    expect(rev1.sessions.length).toBeGreaterThanOrEqual(1);
    const taskASessionsBefore = rev1.sessions as Array<{
      task_id: string;
      start_at: string;
      end_at: string;
      title: string;
    }>;
    expect(taskASessionsBefore.every((s) => s.task_id === taskAId)).toBe(true);

    // 2. Create & stage Task B (still draft/unscheduled)
    const draftBRes = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prs-tdr-b") },
      payload: {
        title: "Review Makalah",
        estimate_minutes: 60,
        deadline: "2026-11-28T10:00:00Z"
      }
    });
    const draftB = draftBRes.json();
    const taskBRes = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draftB.id}/stage`,
      headers: {
        ...bearer(token),
        "if-match": `"${draftB.version}"`,
        "idempotency-key": idempotencyKey("prs-stg-b")
      }
    });
    const taskBId = taskBRes.json().id as string;

    // 3. Faux AI reschedules ONLY Task B in the same window
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("get_workspace_snapshot", {}, { id: "tc_prs_snap" })], {
        stopReason: "toolUse"
      }),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_plan_reschedule",
            {
              task_ids: [taskBId],
              window_start_at: "2026-11-27T02:00:00Z",
              window_end_at: "2026-11-27T08:00:00Z",
              distribution: "auto",
              reason: "Tambahkan Review Makalah ke slot kosong"
            },
            { id: "tc_prs_prop" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage(
        "Usulan jadwal untuk Review Makalah sudah siap tanpa menggeser jadwal Belajar Matematika."
      )
    ]);

    const sesRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prs-ses") },
      payload: {}
    });
    const sessionId = sesRes.json().id as string;

    const msgRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prs-msg") },
      payload: {
        content: "Jadwalkan Review Makalah besok pagi tanpa mengubah jadwal Belajar Matematika",
        timezone: TEST_TIMEZONE,
        execution_mode: "confirm_all"
      }
    });
    expect(msgRes.statusCode).toBe(200);
    const prop = msgRes.json().proposals[0];
    expect(prop).toBeDefined();
    expect(prop.action_type).toBe("reschedule_plan");
    expect(prop.summary).toContain(`${taskASessionsBefore.length} jadwal tidak berubah`);
    expect(prop.summary.toLowerCase()).not.toContain("dihapus");

    // Verify 1: schedule_diff marks Task A unchanged, 0 removed, Task B added, and no overlap
    const changes = prop.schedule_diff.changes as Array<{
      task_id: string;
      change: string;
      before: { start_at: string; end_at: string } | null;
      after: { start_at: string; end_at: string } | null;
    }>;
    expect(changes.filter((c) => c.change === "removed")).toHaveLength(0);
    const changesA = changes.filter((c) => c.task_id === taskAId);
    const changesB = changes.filter((c) => c.task_id === taskBId);
    expect(changesA).toHaveLength(taskASessionsBefore.length);
    for (const [idx, sA] of taskASessionsBefore.entries()) {
      expect(changesA[idx]).toMatchObject({
        task_id: taskAId,
        change: "unchanged",
        before: { start_at: sA.start_at, end_at: sA.end_at },
        after: { start_at: sA.start_at, end_at: sA.end_at }
      });
    }
    expect(changesB.length).toBeGreaterThanOrEqual(1);
    for (const cB of changesB) {
      expect(cB).toMatchObject({
        task_id: taskBId,
        change: "added",
        before: null
      });
      expect(cB.after).not.toBeNull();
      const bStart = Date.parse(cB.after!.start_at);
      const bEnd = Date.parse(cB.after!.end_at);
      for (const sA of taskASessionsBefore) {
        const aStart = Date.parse(sA.start_at);
        const aEnd = Date.parse(sA.end_at);
        expect(bStart < aEnd && bEnd > aStart).toBe(false);
      }
    }

    // Verify 2: Approving preserves Task A's intact session AND includes Task B's new session
    const approveRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${prop.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prs-app") },
      payload: { proposal_hash: prop.proposal_hash }
    });
    expect(approveRes.statusCode).toBe(200);

    const rev2 = (
      await app.inject({
        method: "GET",
        url: "/v1/plan-revisions?status=active",
        headers: bearer(token)
      })
    ).json().items[0];
    expect(rev2.revision_number).toBe(2);
    expect(rev2.task_ids).toEqual(expect.arrayContaining([taskAId, taskBId]));
    expect(rev2.sessions).toHaveLength(taskASessionsBefore.length + changesB.length);
    const sessionsAAfter = rev2.sessions.filter((s: { task_id: string }) => s.task_id === taskAId);
    const sessionsBAfter = rev2.sessions.filter((s: { task_id: string }) => s.task_id === taskBId);
    expect(sessionsAAfter).toHaveLength(taskASessionsBefore.length);
    for (const [idx, sA] of taskASessionsBefore.entries()) {
      expect(sessionsAAfter[idx]).toMatchObject({
        task_id: taskAId,
        start_at: sA.start_at,
        end_at: sA.end_at
      });
    }
    expect(sessionsBAfter).toHaveLength(changesB.length);
    for (const [idx, cB] of changesB.entries()) {
      expect(sessionsBAfter[idx]).toMatchObject({
        task_id: taskBId,
        start_at: cB.after!.start_at,
        end_at: cB.after!.end_at
      });
    }
  });

  it("moves only explicitly selected sessions and preserves the rest of the same task", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prt-cred") },
      payload: { api_key: "sk-faux-prt-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prt-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const draftRes = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prt-draft") },
      payload: {
        title: "Ujian SPK",
        estimate_minutes: 90,
        deadline: "2026-11-30T10:00:00Z"
      }
    });
    const draft = draftRes.json();
    const taskRes = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draft.id}/stage`,
      headers: {
        ...bearer(token),
        "if-match": `"${draft.version}"`,
        "idempotency-key": idempotencyKey("prt-stage")
      }
    });
    const taskId = taskRes.json().id as string;

    const planRes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prt-plan") },
      payload: {
        task_ids: [taskId],
        preparation_steps: [
          {
            id: "stp_prt_1",
            task_id: taskId,
            title: "Review materi SPK",
            estimated_minutes: 90,
            order: 1,
            energy_requirement: "medium"
          },
          {
            id: "stp_prt_2",
            task_id: taskId,
            title: "Ringkas poin penting",
            estimated_minutes: 30,
            order: 2,
            energy_requirement: "medium"
          }
        ],
        window: {
          start_at: "2026-11-27T02:00:00Z",
          end_at: "2026-11-27T08:00:00Z",
          timezone: TEST_TIMEZONE
        },
        planning_mode: "deterministic",
        distribution: "same_day"
      }
    });
    expect(planRes.statusCode).toBe(201);
    const plan = planRes.json();
    const decision = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${plan.id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prt-dec") },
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prt-apply") },
      payload: {
        draft_id: plan.id,
        plan_hash: plan.plan_hash,
        expected_context_version: plan.expected_context_version,
        approval_token: decision.json().approval.approval_token
      }
    });
    expect(applied.statusCode).toBe(201);

    const rev1 = (
      await app.inject({
        method: "GET",
        url: "/v1/plan-revisions?status=active",
        headers: bearer(token)
      })
    ).json().items[0];
    const sessionsBefore = rev1.sessions as Array<{
      id: string;
      task_id: string;
      preparation_step_id: string | null;
      start_at: string;
      end_at: string;
    }>;
    expect(sessionsBefore).toHaveLength(3);
    const movedBefore = sessionsBefore.filter(
      (session) => session.preparation_step_id === "stp_prt_1"
    );
    expect(movedBefore).toHaveLength(2);
    const movedIds = movedBefore.map((session) => session.id);
    const preservedBefore = sessionsBefore.find(
      (session) => session.preparation_step_id === "stp_prt_2"
    )!;

    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("get_workspace_snapshot", {}, { id: "tc_prt_snap" })], {
        stopReason: "toolUse"
      }),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_plan_reschedule",
            {
              task_ids: [taskId],
              session_ids: movedIds,
              window_start_at: "2026-11-29T07:00:00Z",
              window_end_at: "2026-11-29T12:00:00Z",
              distribution: "same_day",
              reason: "Pindahkan hanya dua sesi pagi ke Minggu sore"
            },
            { id: "tc_prt_prop" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Dua sesi dipindahkan; sesi lainnya tetap.")
    ]);

    const sessionRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prt-session") },
      payload: {}
    });
    const messageRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionRes.json().id}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prt-message") },
      payload: {
        content:
          "09.00 dan 09.35 pindahkan ke Minggu sore. Sesi lain jangan diubah.",
        timezone: TEST_TIMEZONE,
        execution_mode: "confirm_all"
      }
    });
    expect(messageRes.statusCode).toBe(200);
    const proposal = messageRes.json().proposals[0];
    expect(proposal.action_type).toBe("reschedule_plan");
    expect(proposal.summary).toContain("2 jadwal digeser");
    expect(proposal.summary).toContain("1 jadwal tidak berubah");
    expect(proposal.summary).not.toContain("dihapus");
    expect(proposal.schedule_diff.changes).toHaveLength(3);
    expect(
      proposal.schedule_diff.changes.filter((change: { change: string }) => change.change === "moved")
    ).toHaveLength(2);
    expect(
      proposal.schedule_diff.changes.filter(
        (change: { change: string }) => change.change === "unchanged"
      )
    ).toHaveLength(1);

    const approve = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("prt-approve") },
      payload: { proposal_hash: proposal.proposal_hash }
    });
    expect(approve.statusCode).toBe(200);

    const rev2 = (
      await app.inject({
        method: "GET",
        url: "/v1/plan-revisions?status=active",
        headers: bearer(token)
      })
    ).json().items[0];
    const sessionsAfter = rev2.sessions as Array<{
      preparation_step_id: string | null;
      start_at: string;
      end_at: string;
    }>;
    expect(sessionsAfter).toHaveLength(3);
    const preservedAfter = sessionsAfter.find(
      (session) => session.preparation_step_id === preservedBefore.preparation_step_id
    );
    expect(preservedAfter).toMatchObject({
      start_at: preservedBefore.start_at,
      end_at: preservedBefore.end_at
    });
    const movedAfter = sessionsAfter.filter(
      (session) => session.preparation_step_id !== preservedBefore.preparation_step_id
    );
    expect(movedAfter).toHaveLength(2);
    const durationOf = (session: { start_at: string; end_at: string }) =>
      (Date.parse(session.end_at) - Date.parse(session.start_at)) / 60_000;
    expect(movedAfter.map(durationOf).sort((a, b) => a - b)).toEqual(
      movedBefore.map(durationOf).sort((a, b) => a - b)
    );
    for (const session of movedAfter) {
      expect(Date.parse(session.start_at)).toBeGreaterThanOrEqual(
        Date.parse("2026-11-29T07:00:00Z")
      );
      expect(Date.parse(session.end_at)).toBeLessThanOrEqual(Date.parse("2026-11-29T12:00:00Z"));
    }
  });

  it("exposes MalamIn skill prompt, today context, preparation_steps, get_calendar_free_slots tool, and reschedules into empty calendar hours when evening routine is full", async () => {
    const promptText = buildMalaminAssistantSystemPrompt();
    expect(promptText).toContain(MALAMIN_ASSISTANT_SKILL.id);
    for (const toolName of MALAMIN_ASSISTANT_SKILL.allowlistedTools) {
      expect(promptText).toContain(toolName);
    }
    expect(promptText.toLowerCase()).toContain("weekly_windows");
    expect(promptText.toLowerCase()).toContain("slot kalender kosong");

    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-27T04:00:00Z") // Fri 27 Nov 11:00 WIB
    });
    const { app } = context;
    const { token, body: regBody } = await registerAccount(app);
    const accountId = regBody.account.id as string;

    // Configure narrow evening availability (20:00-22:00, Mon 20:00-21:00; sleep 22:00-07:00)
    const availRes = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("skl-avl"),
        "if-none-match": "*"
      },
      payload: {
        timezone: TEST_TIMEZONE,
        sleep_start: "22:00",
        sleep_end: "07:00",
        quiet_hours_start: "22:00",
        quiet_hours_end: "07:00",
        weekly_windows: [
          { day: 0, start: "20:00", end: "22:00" },
          { day: 1, start: "20:00", end: "21:00" },
          { day: 2, start: "20:00", end: "22:00" },
          { day: 3, start: "20:00", end: "22:00" },
          { day: 4, start: "20:00", end: "22:00" },
          { day: 5, start: "20:00", end: "22:00" },
          { day: 6, start: "20:00", end: "22:00" }
        ]
      }
    });
    expect(availRes.statusCode).toBe(200);

    // Seed an existing scheduled task occupying Fri & Sat & Mon evenings
    const draftARes = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-tdr-a") },
      payload: {
        title: "Tugas SPK",
        estimate_minutes: 90,
        deadline: "2026-12-03T10:00:00Z"
      }
    });
    const taskARes = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draftARes.json().id}/stage`,
      headers: {
        ...bearer(token),
        "if-match": `"${draftARes.json().version}"`,
        "idempotency-key": idempotencyKey("skl-stg-a")
      }
    });
    const taskAId = taskARes.json().id as string;

    const plnARes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-pln-a") },
      payload: {
        task_ids: [taskAId],
        preparation_steps: [],
        window: {
          start_at: "2026-11-27T04:00:00Z",
          end_at: "2026-11-29T16:00:00Z",
          timezone: TEST_TIMEZONE
        }
      }
    });
    expect(plnARes.statusCode).toBe(201);
    const decARes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${plnARes.json().id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-dec-a") },
      payload: {
        decision: "approve",
        plan_hash: plnARes.json().plan_hash,
        expected_context_version: plnARes.json().expected_context_version
      }
    });
    const applyARes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${plnARes.json().id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-app-a") },
      payload: {
        draft_id: plnARes.json().id,
        plan_hash: plnARes.json().plan_hash,
        expected_context_version: plnARes.json().expected_context_version,
        approval_token: decARes.json().approval.approval_token
      }
    });
    expect(applyARes.statusCode).toBe(201);

    // Block Sat 20:00-22:00 & Mon 20:00-21:00 with commitments so evening slots before Tue are mostly full
    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-cmt-sat") },
      payload: {
        title: "Acara Sabtu Malam",
        start_at: "2026-11-28T13:00:00Z",
        end_at: "2026-11-28T15:00:00Z"
      }
    });
    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-cmt-mon") },
      payload: {
        title: "Rapat Senin Malam",
        start_at: "2026-11-30T13:00:00Z",
        end_at: "2026-11-30T14:00:00Z"
      }
    });

    // Seed Target Task B: 120m across 3 steps, deadline Tue 1 Dec 13:00 WIB
    const draftBRes = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-tdr-b") },
      payload: {
        title: "Tugas mata kuliah basis data",
        estimate_minutes: 120,
        priority: "high",
        deadline: "2026-12-01T06:00:00Z"
      }
    });
    const taskBRes = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draftBRes.json().id}/stage`,
      headers: {
        ...bearer(token),
        "if-match": `"${draftBRes.json().version}"`,
        "idempotency-key": idempotencyKey("skl-stg-b")
      }
    });
    const taskBId = taskBRes.json().id as string;

    const prepBRes = await app.inject({
      method: "POST",
      url: "/v1/preparation-proposals",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-prp-b") },
      payload: {
        task_id: taskBId,
        source: "template",
        steps: [
          { title: "Kumpulkan bahan", estimated_minutes: 30, order: 1 },
          { title: "Kerjakan inti", estimated_minutes: 60, order: 2 },
          { title: "Tinjau dan rapikan", estimated_minutes: 30, order: 3 }
        ]
      }
    });
    expect(prepBRes.statusCode).toBe(201);
    await app.inject({
      method: "POST",
      url: `/v1/preparation-proposals/${prepBRes.json().id}/confirm`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-prp-conf") },
      payload: { steps: prepBRes.json().steps }
    });

    // 1. Check buildWorkspaceSnapshot includes today & preparation_steps
    const snapshot = buildWorkspaceSnapshot(app.db, accountId, "2026-11-27T04:00:00Z");
    expect(snapshot.today).toMatchObject({
      local_date: "2026-11-27",
      timezone: TEST_TIMEZONE
    });
    expect(snapshot.today.sessions.length).toBeGreaterThanOrEqual(1);
    const snapTaskB = snapshot.tasks.find((t) => t.id === taskBId)!;
    expect(snapTaskB.preparation_steps).toHaveLength(3);

    // 2. Check computeCalendarFreeSlotsReport exposes both free_routine_slots and free_calendar_slots
    const report = computeCalendarFreeSlotsReport({
      db: app.db,
      accountId,
      timezone: TEST_TIMEZONE,
      nowIso: "2026-11-27T04:00:00Z",
      days: 5
    });
    expect(report.days).toHaveLength(5);
    const saturday = report.days.find((d) => d.date === "2026-11-28")!;
    expect(saturday.free_routine_slots).toHaveLength(0);
    expect(saturday.free_calendar_slots.some((s) => s.minutes >= 60)).toBe(true);

    // 3. Check computeRescheduleProposal succeeds for Task B & preserves Task A
    const computed = computeRescheduleProposal({
      db: app.db,
      accountId,
      timezone: TEST_TIMEZONE,
      nowIso: "2026-11-27T04:00:00Z",
      tasks: [
        {
          id: taskBId,
          title: "Tugas mata kuliah basis data",
          deadline: "2026-12-01T06:00:00Z",
          estimate_minutes: 120,
          progress: 0,
          priority: "high"
        }
      ],
      preparationSteps: snapTaskB.preparation_steps.map((s) => ({
        id: s.id,
        task_id: taskBId,
        title: s.title,
        estimated_minutes: s.estimated_minutes,
        order: s.order,
        energy_requirement: "medium" as const
      })),
      windowStartAt: "2026-11-27T04:00:00Z",
      windowEndAt: "2026-12-01T06:00:00Z",
      distribution: "auto"
    });
    expect(computed.ok).toBe(true);
    if (computed.ok) {
      expect(computed.sessionCount).toBeGreaterThanOrEqual(3);
      const diff = computed.proposal.payload.schedule_diff as {
        changes: Array<{ task_id: string; change: string }>;
      };
      expect(diff.changes.some((c) => c.task_id === taskAId && c.change === "unchanged")).toBe(true);
    }

    // 4. Verify assistant tool call flow can invoke get_calendar_free_slots + propose_plan_reschedule
    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-cred") },
      payload: { api_key: "sk-faux-skl-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall("get_workspace_snapshot", {}, { id: "tc_skl_snap" }),
          fauxToolCall("get_calendar_free_slots", { days: 5 }, { id: "tc_skl_free" })
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_plan_reschedule",
            {
              task_ids: [taskBId],
              window_start_at: "2026-11-27T04:00:00Z",
              window_end_at: "2026-12-01T06:00:00Z",
              distribution: "auto",
              reason: "Jadwalkan Tugas Basis Data ke slot kalender kosong sebelum tenggat"
            },
            { id: "tc_skl_resched" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Kartu usulan jadwal untuk Tugas mata kuliah basis data sudah siap.")
    ]);

    const sesRes = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-ses") },
      payload: {}
    });
    const sessionId = sesRes.json().id as string;

    const msgRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("skl-msg") },
      payload: {
        content: "Tolong buatkan planning untuk Tugas mata kuliah basis data",
        timezone: TEST_TIMEZONE
      }
    });
    expect(msgRes.statusCode).toBe(200);
    expect(msgRes.json().proposals).toHaveLength(1);
    expect(msgRes.json().proposals[0].action_type).toBe("reschedule_plan");
  });

  it("includes few-shot examples and priority stacking rubric in skill prompt, and allows high tasks to stack over low preserved sessions", async () => {
    const promptText = buildMalaminAssistantSystemPrompt();
    expect(promptText).toContain("CONTOH TRAJEKTORI TOOL (FEW-SHOT)");
    expect(promptText).toContain("RUBRIK PRIORITAS & PENUMPUKAN FLEKSIBEL");
    expect(promptText).toContain("Main game");

    context = await createTestApp({
      clock: () => new Date("2026-11-27T00:00:00Z")
    });
    const { app } = context;
    const { token, body: regBody } = await registerAccount(app);
    const accountId = regBody.account.id as string;

    await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("ovr-avl"),
        "if-none-match": "*"
      },
      payload: {
        timezone: TEST_TIMEZONE,
        sleep_start: "22:00",
        sleep_end: "07:00",
        quiet_hours_start: "22:00",
        quiet_hours_end: "07:00",
        weekly_windows: [{ day: 5, start: "09:00", end: "15:00" }]
      }
    });

    // Block 07:00-10:00 and 11:00-15:00 WIB so only 10:00-11:00 is left
    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ovr-cmt-1") },
      payload: {
        title: "Blok Pagi",
        start_at: "2026-11-27T00:00:00Z",
        end_at: "2026-11-27T03:00:00Z"
      }
    });
    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ovr-cmt-2") },
      payload: {
        title: "Blok Siang",
        start_at: "2026-11-27T04:00:00Z",
        end_at: "2026-11-27T08:00:00Z"
      }
    });

    // Create & schedule low-priority "Main game" at 10:00-10:50 WIB
    const draftLowRes = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ovr-tdr-low") },
      payload: {
        title: "Main game",
        estimate_minutes: 50,
        priority: "low",
        deadline: "2026-11-27T08:00:00Z"
      }
    });
    const taskLowRes = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draftLowRes.json().id}/stage`,
      headers: {
        ...bearer(token),
        "if-match": `"${draftLowRes.json().version}"`,
        "idempotency-key": idempotencyKey("ovr-stg-low")
      }
    });
    const lowTaskId = taskLowRes.json().id as string;

    const plnLowRes = await app.inject({
      method: "POST",
      url: "/v1/plans/drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ovr-pln-low") },
      payload: {
        task_ids: [lowTaskId],
        preparation_steps: [],
        window: {
          start_at: "2026-11-27T00:00:00Z",
          end_at: "2026-11-27T08:00:00Z",
          timezone: TEST_TIMEZONE
        }
      }
    });
    expect(plnLowRes.statusCode).toBe(201);
    expect(plnLowRes.json().sessions).toHaveLength(1);
    const decLowRes = await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${plnLowRes.json().id}/decision`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ovr-dec-low") },
      payload: {
        decision: "approve",
        plan_hash: plnLowRes.json().plan_hash,
        expected_context_version: plnLowRes.json().expected_context_version
      }
    });
    expect(decLowRes.statusCode).toBe(200);
    await app.inject({
      method: "POST",
      url: `/v1/plans/drafts/${plnLowRes.json().id}/apply`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ovr-app-low") },
      payload: {
        draft_id: plnLowRes.json().id,
        plan_hash: plnLowRes.json().plan_hash,
        expected_context_version: plnLowRes.json().expected_context_version,
        approval_token: decLowRes.json().approval.approval_token
      }
    });

    // Stage high-priority task -> computeRescheduleProposal stacks over Main game and emits warning
    const draftHighRes = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("ovr-tdr-high") },
      payload: {
        title: "Laporan Basis Data",
        estimate_minutes: 45,
        priority: "high",
        deadline: "2026-11-27T05:00:00Z"
      }
    });
    const taskHighRes = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draftHighRes.json().id}/stage`,
      headers: {
        ...bearer(token),
        "if-match": `"${draftHighRes.json().version}"`,
        "idempotency-key": idempotencyKey("ovr-stg-high")
      }
    });
    const highTaskId = taskHighRes.json().id as string;

    const computed = computeRescheduleProposal({
      db: app.db,
      accountId,
      timezone: TEST_TIMEZONE,
      nowIso: "2026-11-27T00:00:00Z",
      tasks: [
        {
          id: highTaskId,
          title: "Laporan Basis Data",
          deadline: "2026-11-27T05:00:00Z",
          estimate_minutes: 45,
          progress: 0,
          priority: "high"
        }
      ],
      preparationSteps: [],
      windowStartAt: "2026-11-27T00:00:00Z",
      windowEndAt: "2026-11-27T08:00:00Z",
      distribution: "auto"
    });
    expect(computed.ok).toBe(true);
    if (computed.ok) {
      expect(computed.warnings.some((w) => w.includes("Main game"))).toBe(true);
      expect(computed.proposedSessions[0]!.title).toBe("Laporan Basis Data");
    }
  });
});

describe("M4.5 Smart Auto + Undo", () => {
  async function createAssistantSession(token: string, prefix: string): Promise<string> {
    const response = await context!.app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey(`${prefix}-session`) },
      payload: {}
    });
    expect(response.statusCode).toBe(201);
    return response.json().id as string;
  }

  it("auto-applies an explicit free Sunday block without a deadline and supports Undo", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-27T03:00:00Z") });
    const { app } = context;
    const { token } = await registerAccount(app);
    const sessionId = await createAssistantSession(token, "smart-direct");

    const messageRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("smart-direct-msg") },
      payload: {
        content: "Saya ingin bermain game hari Minggu jam 10 sampai jam 1 siang",
        timezone: TEST_TIMEZONE,
        execution_mode: "smart_auto"
      }
    });
    expect(messageRes.statusCode).toBe(200);
    const proposal = messageRes.json().proposals[0] as {
      id: string;
      action_type: string;
      status: string;
      auto_applied: boolean;
      can_undo: boolean;
      applied_resource_id: string;
    };
    expect(proposal.action_type).toBe("schedule_direct_block");
    expect(proposal.status).toBe("approved");
    expect(proposal.auto_applied).toBe(true);
    expect(proposal.can_undo).toBe(true);

    const calendarRes = await app.inject({
      method: "GET",
      url: "/v1/calendar?start_at=2026-11-29T00:00:00Z&end_at=2026-11-30T00:00:00Z&timezone=Asia/Jakarta&view=day",
      headers: bearer(token)
    });
    expect(calendarRes.statusCode).toBe(200);
    expect(calendarRes.json().sessions).toEqual([
      expect.objectContaining({
        title: "Bermain game",
        start_at: "2026-11-29T03:00:00Z",
        end_at: "2026-11-29T06:00:00Z"
      })
    ]);
    const taskRow = app.db
      .query("SELECT deadline, status FROM tasks WHERE account_id = (SELECT id FROM users LIMIT 1) AND title = 'Bermain game'")
      .get() as { deadline: string | null; status: string };
    expect(taskRow).toMatchObject({ deadline: null, status: "scheduled" });

    const undoRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/undo`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("smart-direct-undo") },
      payload: {}
    });
    expect(undoRes.statusCode).toBe(200);
    expect(undoRes.json().proposal.status).toBe("reverted");
    expect(undoRes.json().proposal.can_undo).toBe(false);

    const calendarAfterUndo = await app.inject({
      method: "GET",
      url: "/v1/calendar?start_at=2026-11-29T00:00:00Z&end_at=2026-11-30T00:00:00Z&timezone=Asia/Jakarta&view=day",
      headers: bearer(token)
    });
    expect(calendarAfterUndo.json().sessions).toEqual([]);
  });

  it("removes a newly created routine when its approved proposal is undone", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-27T03:00:00Z") });
    const { app } = context;
    const { token } = await registerAccount(app);
    const sessionId = await createAssistantSession(token, "undo-routine");
    const response = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("undo-routine-msg") },
      payload: {
        content: "Atur tidur 23:00 bangun 06:30 jam tenang 22:00-07:00",
        timezone: TEST_TIMEZONE,
        execution_mode: "confirm_all"
      }
    });
    const proposal = response.json().proposals[0] as { id: string; proposal_hash: string };
    const approve = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("undo-routine-approve") },
      payload: { proposal_hash: proposal.proposal_hash }
    });
    expect(approve.statusCode).toBe(200);
    const undo = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/undo`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("undo-routine-undo") },
      payload: {}
    });
    expect(undo.statusCode).toBe(200);
    const availability = await app.inject({
      method: "GET",
      url: "/v1/availability",
      headers: bearer(token)
    });
    expect(availability.json()).toBeNull();
  });

  it("keeps direct blocks pending in confirm_all mode and rejects duplicate approval", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-27T03:00:00Z") });
    const { app } = context;
    const { token } = await registerAccount(app);
    const sessionId = await createAssistantSession(token, "confirm-direct");

    const messageRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("confirm-direct-msg") },
      payload: {
        content: "Main game hari Minggu jam 10 sampai jam 1 siang",
        timezone: TEST_TIMEZONE,
        execution_mode: "confirm_all"
      }
    });
    const proposal = messageRes.json().proposals[0] as {
      id: string;
      status: string;
      auto_applied: boolean;
      proposal_hash: string;
    };
    expect(proposal.status).toBe("pending");
    expect(proposal.auto_applied).toBe(false);

    const approveRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("confirm-direct-approve") },
      payload: { proposal_hash: proposal.proposal_hash }
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().proposal.status).toBe("approved");

    const duplicate = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("confirm-direct-approve-again") },
      payload: { proposal_hash: proposal.proposal_hash }
    });
    expect(duplicate.statusCode).toBe(409);
  });

  it("keeps an entire batch pending when two staged blocks overlap each other", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "schedule_direct_block",
            {
              title: "Main game",
              start_at: "2026-11-29T03:00:00Z",
              end_at: "2026-11-29T06:00:00Z",
              priority: "low"
            },
            { id: "tc_batch_direct_1" }
          ),
          fauxToolCall(
            "schedule_direct_block",
            {
              title: "Nonton film",
              start_at: "2026-11-29T04:00:00Z",
              end_at: "2026-11-29T05:00:00Z",
              priority: "low"
            },
            { id: "tc_batch_direct_2" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Ada dua blok yang bertabrakan dalam satu giliran.")
    ]);
    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-27T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("batch-cred") },
      payload: { api_key: "sk-faux-batch-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("batch-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });
    const sessionId = await createAssistantSession(token, "batch-overlap");
    const response = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("batch-overlap-msg") },
      payload: {
        content: "Main game dan nonton film hari Minggu sore",
        timezone: TEST_TIMEZONE,
        execution_mode: "smart_auto"
      }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().proposals).toHaveLength(2);
    for (const proposal of response.json().proposals as Array<{ status: string; auto_applied: boolean }>) {
      expect(proposal.status).toBe("pending");
      expect(proposal.auto_applied).toBe(false);
    }
    const calendar = await app.inject({
      method: "GET",
      url: "/v1/calendar?start_at=2026-11-29T00:00:00Z&end_at=2026-11-30T00:00:00Z&timezone=Asia/Jakarta&view=day",
      headers: bearer(token)
    });
    expect(calendar.json().sessions).toEqual([]);
  });

  it("requires approval for a conflicting direct block and refuses stale Undo", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-27T03:00:00Z") });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("smart-conflict-cmt") },
      payload: {
        title: "Kompit",
        start_at: "2026-11-29T03:30:00Z",
        end_at: "2026-11-29T05:00:00Z"
      }
    });
    const sessionId = await createAssistantSession(token, "smart-conflict");
    const conflictRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("smart-conflict-msg") },
      payload: {
        content: "Main game hari Minggu jam 10 sampai jam 1 siang",
        timezone: TEST_TIMEZONE,
        execution_mode: "smart_auto"
      }
    });
    const conflictProposal = conflictRes.json().proposals[0] as { status: string; auto_applied: boolean };
    expect(conflictProposal.status).toBe("pending");
    expect(conflictProposal.auto_applied).toBe(false);

    const freeSessionId = await createAssistantSession(token, "smart-stale-undo");
    const freeRes = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${freeSessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("smart-free-msg") },
      payload: {
        content: "Olahraga hari Minggu jam 7 sampai jam 8 pagi",
        timezone: TEST_TIMEZONE,
        execution_mode: "smart_auto"
      }
    });
    const freeProposal = freeRes.json().proposals[0] as { id: string; status: string };
    expect(freeProposal.status).toBe("approved");

    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("smart-stale-commitment") },
      payload: {
        title: "Rapat setelah auto-apply",
        start_at: "2026-11-30T01:00:00Z",
        end_at: "2026-11-30T02:00:00Z"
      }
    });
    const staleUndo = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${freeProposal.id}/undo`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("smart-stale-undo") },
      payload: {}
    });
    expect(staleUndo.statusCode).toBe(409);
    expect(staleUndo.json().code).toBe("CONTEXT_VERSION_CONFLICT");
  });
});

describe("MalamIn assistant audit regressions", () => {
  async function configureFaux(app: TestApp["app"], token: string, prefix: string): Promise<void> {
    const credential = await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey(`${prefix}-cred`) },
      payload: { api_key: `sk-faux-${prefix}-1234567890` }
    });
    expect(credential.statusCode).toBe(200);
    const selection = await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey(`${prefix}-sel`) },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });
    expect(selection.statusCode).toBe(200);
  }

  async function createSession(app: TestApp["app"], token: string, prefix: string): Promise<string> {
    const response = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey(`${prefix}-session`) },
      payload: {}
    });
    expect(response.statusCode).toBe(201);
    return response.json().id as string;
  }

  async function createTask(
    app: TestApp["app"],
    token: string,
    prefix: string,
    title: string
  ): Promise<string> {
    const draft = await app.inject({
      method: "POST",
      url: "/v1/task-drafts",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey(`${prefix}-draft`) },
      payload: { title, estimate_minutes: 60 }
    });
    expect(draft.statusCode).toBe(201);
    const staged = await app.inject({
      method: "POST",
      url: `/v1/task-drafts/${draft.json().id}/stage`,
      headers: {
        ...bearer(token),
        "if-match": `"v${draft.json().version}"`,
        "idempotency-key": idempotencyKey(`${prefix}-stage`)
      },
      payload: {}
    });
    expect(staged.statusCode).toBe(201);
    return staged.json().id as string;
  }

  async function sendMessage(
    app: TestApp["app"],
    token: string,
    sessionId: string,
    prefix: string,
    payload: Record<string, unknown>
  ) {
    return app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey(`${prefix}-message`) },
      payload: { timezone: TEST_TIMEZONE, ...payload }
    });
  }

  it("does not persist a replacement, fall back, or auto-apply after an SSE socket abort", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();
    faux.setResponses([
      fauxAssistantMessage("Jawaban pertama."),
      fauxAssistantMessage("Jawaban berikutnya.")
    ]);

    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-27T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    const cancelledSessionId = await createSession(app, token, "cancel");
    const initial = await sendMessage(app, token, cancelledSessionId, "cancel-initial", {
      content: "Main game hari Minggu jam 10 sampai jam 1 siang",
      execution_mode: "confirm_all"
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json().proposals[0].status).toBe("pending");
    const originalAssistantId = initial.json().assistant_message.id as string;
    const originalProposalId = initial.json().proposals[0].id as string;
    await configureFaux(app, token, "cancel");
    const followUpSessionId = await createSession(app, token, "cancel-follow-up");

    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const originalStream = models.streamSimple.bind(models);
    let streamCalls = 0;
    vi.spyOn(models, "streamSimple").mockImplementation((...args) => {
      streamCalls += 1;
      if (streamCalls === 1) markStarted();
      return originalStream(...args);
    });

    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const cancellationKey = idempotencyKey("cancel-stream");
    const controller = new AbortController();
    const request = fetch(
      `${address}/v1/assistant/sessions/${cancelledSessionId}/messages?stream=true`,
      {
        method: "POST",
        headers: {
          ...bearer(token),
          "content-type": "application/json",
          "idempotency-key": cancellationKey
        },
        body: JSON.stringify({
          content: "Main game hari Minggu jam 10 sampai jam 1 siang",
          timezone: TEST_TIMEZONE,
          execution_mode: "smart_auto",
          retry_of_message_id: originalAssistantId
        }),
        signal: controller.signal
      }
    );
    await started;
    controller.abort();
    await request.catch(() => undefined);

    const followUp = await sendMessage(app, token, followUpSessionId, "cancel-follow-up", {
      content: "Cek jadwal saya"
    });
    expect(followUp.statusCode).toBe(200);

    const counts = app.db
      .query(
        `SELECT
          (SELECT COUNT(*) FROM assistant_messages WHERE session_id = ?) AS messages,
          (SELECT COUNT(*) FROM assistant_proposals WHERE session_id = ?) AS proposals,
          (SELECT COUNT(*) FROM plan_revisions WHERE account_id = (SELECT account_id FROM assistant_sessions WHERE id = ?)) AS revisions`
      )
      .get(cancelledSessionId, cancelledSessionId, cancelledSessionId) as {
      messages: number;
      proposals: number;
      revisions: number;
    };
    expect(counts).toEqual({ messages: 2, proposals: 1, revisions: 0 });
    const preserved = (
      await app.inject({
        method: "GET",
        url: `/v1/assistant/sessions/${cancelledSessionId}`,
        headers: bearer(token)
      })
    ).json();
    expect(preserved.messages[1].id).toBe(originalAssistantId);
    expect(preserved.proposals).toEqual([
      expect.objectContaining({ id: originalProposalId, status: "pending" })
    ]);
    const idempotencyRecords = app.db
      .query("SELECT COUNT(*) AS count FROM idempotency_keys WHERE key = ?")
      .get(cancellationKey) as { count: number };
    expect(idempotencyRecords.count).toBe(0);
  });

  it("preserves the previous pair and pending proposal when regeneration hits a limit", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();
    context = await createTestApp({
      credentials,
      models,
      agentLimits: { maxToolCalls: 0 },
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    const sessionId = await createSession(app, token, "retry-limit");

    const initial = await sendMessage(app, token, sessionId, "retry-limit-initial", {
      content: "Buatkan draf tugas audit",
      execution_mode: "confirm_all"
    });
    expect(initial.statusCode).toBe(200);
    const initialBody = initial.json();
    const originalAssistantId = initialBody.assistant_message.id as string;
    const originalProposalId = initialBody.proposals[0].id as string;

    await configureFaux(app, token, "retry-limit");
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("get_workspace_snapshot", {}, { id: "tc_retry_limit" })], {
        stopReason: "toolUse"
      })
    ]);
    const streamSpy = vi.spyOn(models, "streamSimple");
    const retry = await sendMessage(app, token, sessionId, "retry-limit-failed", {
      content: "Teks ini diabaikan",
      execution_mode: "confirm_all",
      retry_of_message_id: originalAssistantId
    });
    expect(retry.statusCode).toBe(429);

    const detail = (
      await app.inject({
        method: "GET",
        url: `/v1/assistant/sessions/${sessionId}`,
        headers: bearer(token)
      })
    ).json();
    expect(detail.messages).toHaveLength(2);
    expect(detail.messages[1].id).toBe(originalAssistantId);
    expect(detail.proposals).toEqual([
      expect.objectContaining({ id: originalProposalId, status: "pending" })
    ]);
    const sentMessages = streamSpy.mock.calls[0]?.[1]?.messages ?? [];
    expect(JSON.stringify(sentMessages)).not.toContain(initialBody.assistant_message.content);
  });

  it("keeps warning PINNED_CONFLICT out of Smart Auto but allows manual approval", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();
    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    await configureFaux(app, token, "pinned-warning");

    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pinned-warning-cmt") },
      payload: {
        title: "Rapat bentrok",
        start_at: "2026-11-29T03:30:00Z",
        end_at: "2026-11-29T05:00:00Z"
      }
    });
    const taskId = await createTask(app, token, "pinned-warning", "Presentasi");
    const sessionId = await createSession(app, token, "pinned-warning");
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_plan_reschedule",
            {
              task_ids: [taskId],
              window_start_at: "2026-11-29T02:00:00Z",
              window_end_at: "2026-11-29T06:00:00Z",
              session_overrides: [
                { task_id: taskId, preparation_step_id: null, start_at: "2026-11-29T03:00:00Z" }
              ]
            },
            { id: "tc_pinned_warning" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Jadwal pilihanmu sudah disiapkan untuk ditinjau.")
    ]);

    const message = await sendMessage(app, token, sessionId, "pinned-warning", {
      content: "Jadwalkan presentasi pada waktu pilihan saya",
      execution_mode: "smart_auto"
    });
    expect(message.statusCode).toBe(200);
    const proposal = message.json().proposals[0] as {
      id: string;
      action_type: string;
      status: string;
      auto_applied: boolean;
      proposal_hash: string;
    };
    expect(proposal.action_type).toBe("reschedule_plan");
    expect(proposal.status).toBe("pending");
    expect(proposal.auto_applied).toBe(false);

    const approval = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("pinned-warning-approve") },
      payload: { proposal_hash: proposal.proposal_hash }
    });
    expect(approval.statusCode).toBe(200);
    const revisions = (
      await app.inject({
        method: "GET",
        url: "/v1/plan-revisions?status=active",
        headers: bearer(token)
      })
    ).json().items as Array<{ sessions: Array<{ start_at: string }> }>;
    expect(revisions[0]!.sessions[0]!.start_at).toBe("2026-11-29T03:00:00Z");
  });

  it("blocks Smart Auto during stored sleep hours but not during quiet hours", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();
    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-27T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("sleep-availability") },
      payload: {
        timezone: TEST_TIMEZONE,
        sleep_start: "22:00",
        sleep_end: "07:00",
        quiet_hours_start: "20:00",
        quiet_hours_end: "23:00",
        weekly_windows: []
      }
    });
    await configureFaux(app, token, "sleep");
    const sessionId = await createSession(app, token, "sleep");
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "schedule_direct_block",
            {
              title: "Kerja malam",
              start_at: "2026-11-28T14:00:00Z",
              end_at: "2026-11-28T15:00:00Z"
            },
            { id: "tc_quiet_only" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Blok di jam tenang sudah dipasang."),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "schedule_direct_block",
            {
              title: "Main saat tidur",
              start_at: "2026-11-28T16:00:00Z",
              end_at: "2026-11-28T17:00:00Z"
            },
            { id: "tc_sleep_overlap" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Blok ini perlu persetujuan karena berbatuan dengan jam tidur.")
    ]);

    const quietOnly = await sendMessage(app, token, sessionId, "sleep-quiet", {
      content: "Kerja malam pada 21:00",
      execution_mode: "smart_auto"
    });
    expect(quietOnly.statusCode).toBe(200);
    expect(quietOnly.json().proposals[0].status).toBe("approved");

    const sleepOverlap = await sendMessage(app, token, sessionId, "sleep-overlap", {
      content: "Main game pada 23:00",
      execution_mode: "smart_auto"
    });
    expect(sleepOverlap.statusCode).toBe(200);
    expect(sleepOverlap.json().proposals[0].status).toBe("pending");
    const sessions = (
      await app.inject({
        method: "GET",
        url: "/v1/calendar?start_at=2026-11-28T00:00:00Z&end_at=2026-11-30T00:00:00Z&timezone=Asia/Jakarta&view=day",
        headers: bearer(token)
      })
    ).json().sessions as Array<{ title: string }>;
    expect(sessions.map((session) => session.title)).toEqual(["Kerja malam"]);
  });

  it("rechecks commitments when a direct block is applied", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();
    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    await configureFaux(app, token, "direct-recheck");
    const sessionId = await createSession(app, token, "direct-recheck");
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "schedule_direct_block",
            {
              title: "Main game",
              start_at: "2026-11-29T03:00:00Z",
              end_at: "2026-11-29T04:00:00Z"
            },
            { id: "tc_direct_recheck" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Blok jadwal sudah disiapkan.")
    ]);

    const message = await sendMessage(app, token, sessionId, "direct-recheck", {
      content: "Main game hari Minggu jam 10 sampai jam 11",
      execution_mode: "confirm_all"
    });
    expect(message.statusCode).toBe(200);
    const proposal = message.json().proposals[0] as {
      id: string;
      status: string;
      proposal_hash: string;
    };
    expect(proposal.status).toBe("pending");
    app.db
      .prepare(
        `INSERT INTO commitments
          (id, account_id, title, start_at, end_at, source, status, version, created_at, updated_at)
         VALUES ('cmt_direct_recheck', (SELECT id FROM users LIMIT 1), 'Rapat baru',
          '2026-11-29T03:30:00Z', '2026-11-29T04:30:00Z', 'manual', 'active', 1,
          '2026-11-26T03:00:00Z', '2026-11-26T03:00:00Z')`
      )
      .run();
    const approval = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${proposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("direct-recheck-approve") },
      payload: { proposal_hash: proposal.proposal_hash }
    });
    expect(approval.statusCode).toBe(409);
    expect(approval.json().code).toBe("APPROVAL_REQUIRED");
    const revisions = app.db
      .query("SELECT COUNT(*) AS count FROM plan_revisions WHERE account_id = (SELECT id FROM users LIMIT 1)")
      .get() as { count: number };
    expect(revisions.count).toBe(0);
  });

  it("keeps a Smart Auto batch pending when a reschedule session overlaps a direct block", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();
    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    await configureFaux(app, token, "reschedule-batch");
    const taskId = await createTask(app, token, "reschedule-batch", "Presentasi");
    const sessionId = await createSession(app, token, "reschedule-batch");
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "schedule_direct_block",
            {
              title: "Main game",
              start_at: "2026-11-29T03:00:00Z",
              end_at: "2026-11-29T04:00:00Z"
            },
            { id: "tc_batch_reschedule_direct" }
          ),
          fauxToolCall(
            "propose_plan_reschedule",
            {
              task_ids: [taskId],
              window_start_at: "2026-11-29T02:00:00Z",
              window_end_at: "2026-11-29T06:00:00Z",
              session_overrides: [
                { task_id: taskId, preparation_step_id: null, start_at: "2026-11-29T03:30:00Z" }
              ]
            },
            { id: "tc_batch_reschedule_plan" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Dua usulan ini bertabrakan sehingga perlu ditinjau.")
    ]);

    const message = await sendMessage(app, token, sessionId, "reschedule-batch", {
      content: "Main game dan jadwalkan presentasi",
      execution_mode: "smart_auto"
    });
    expect(message.statusCode).toBe(200);
    const proposals = message.json().proposals as Array<{ status: string; auto_applied: boolean }>;
    expect(proposals).toHaveLength(2);
    for (const proposal of proposals) {
      expect(proposal.status).toBe("pending");
      expect(proposal.auto_applied).toBe(false);
    }
    const sessions = (
      await app.inject({
        method: "GET",
        url: "/v1/calendar?start_at=2026-11-29T00:00:00Z&end_at=2026-11-30T00:00:00Z&timezone=Asia/Jakarta&view=day",
        headers: bearer(token)
      })
    ).json().sessions as Array<{ title: string }>;
    expect(sessions).toEqual([]);
  });

  it("requires approval for commitment-update overlap and rechecks it at apply", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();
    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    await configureFaux(app, token, "commitment-update");

    const createCommitment = async (title: string, startAt: string, endAt: string, prefix: string) => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/commitments",
        headers: { ...bearer(token), "idempotency-key": idempotencyKey(prefix) },
        payload: { title, start_at: startAt, end_at: endAt }
      });
      expect(response.statusCode).toBe(201);
      return response.json() as { id: string; version: number };
    };
    const first = await createCommitment(
      "Rapat A",
      "2026-11-29T03:00:00Z",
      "2026-11-29T04:00:00Z",
      "commitment-a"
    );
    const second = await createCommitment(
      "Rapat B",
      "2026-11-29T05:00:00Z",
      "2026-11-29T06:00:00Z",
      "commitment-b"
    );
    const sessionId = await createSession(app, token, "commitment-update");
    const third = await createCommitment(
      "Rapat C",
      "2026-11-29T08:00:00Z",
      "2026-11-29T09:00:00Z",
      "commitment-c"
    );
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_commitment_update",
            {
              commitment_id: second.id,
              start_at: "2026-11-29T03:30:00Z",
              end_at: "2026-11-29T04:30:00Z"
            },
            { id: "tc_commitment_overlap" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Perubahan komitmen perlu ditinjau."),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_commitment_update",
            {
              commitment_id: third.id,
              start_at: "2026-11-29T10:00:00Z",
              end_at: "2026-11-29T11:00:00Z"
            },
            { id: "tc_commitment_recheck" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Komitmen bebas bentrok sudah disiapkan.")
    ]);

    const overlapping = await sendMessage(app, token, sessionId, "commitment-overlap", {
      content: "Pindahkan rapat B",
      execution_mode: "smart_auto"
    });
    expect(overlapping.statusCode).toBe(200);
    const overlapProposal = overlapping.json().proposals[0] as {
      id: string;
      status: string;
      proposal_hash: string;
      diff: Array<{ field: string }>;
    };
    expect(overlapProposal.status).toBe("pending");
    expect(overlapProposal.diff.some((item) => item.field === "conflicts")).toBe(true);
    const overlapApproval = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${overlapProposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("commitment-overlap-approve") },
      payload: { proposal_hash: overlapProposal.proposal_hash }
    });
    expect(overlapApproval.statusCode).toBe(200);

    const recheck = await sendMessage(app, token, sessionId, "commitment-recheck", {
      content: "Pindahkan rapat C ke jam 10",
      execution_mode: "smart_auto"
    });
    expect(recheck.statusCode).toBe(200);
    const recheckProposal = recheck.json().proposals[0] as {
      id: string;
      status: string;
      proposal_hash: string;
    };
    expect(recheckProposal.status).toBe("pending");
    app.db
      .prepare(
        `UPDATE commitments SET start_at = '2026-11-29T10:30:00Z', end_at = '2026-11-29T11:30:00Z'
         WHERE account_id = (SELECT id FROM users LIMIT 1) AND id = ?`
      )
      .run(first.id);
    const rejected = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${recheckProposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("commitment-recheck-approve") },
      payload: { proposal_hash: recheckProposal.proposal_hash }
    });
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json().code).toBe("APPROVAL_REQUIRED");
  });

  it("shows sleep conflicts for commitment create and update before approval", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();
    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    await configureFaux(app, token, "commitment-sleep");

    const availability = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("commitment-sleep-availability"),
        "if-none-match": "*"
      },
      payload: {
        timezone: TEST_TIMEZONE,
        sleep_start: "23:00",
        sleep_end: "06:00",
        quiet_hours_start: "22:00",
        quiet_hours_end: "06:00",
        weekly_windows: []
      }
    });
    expect(availability.statusCode).toBe(200);

    const existing = await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("commitment-sleep-existing") },
      payload: {
        title: "Rapat Pagi",
        start_at: "2026-11-27T02:00:00Z",
        end_at: "2026-11-27T03:00:00Z"
      }
    });
    expect(existing.statusCode).toBe(201);

    const sessionId = await createSession(app, token, "commitment-sleep");
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_commitment_create",
            {
              title: "Rapat Malam",
              start_at: "2026-11-26T20:00:00Z",
              end_at: "2026-11-26T21:00:00Z"
            },
            { id: "tc_commitment_sleep_create" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Komitmen baru bertabrakan dengan jam tidur."),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_commitment_update",
            {
              commitment_id: existing.json().id,
              start_at: "2026-11-26T20:00:00Z",
              end_at: "2026-11-26T21:00:00Z"
            },
            { id: "tc_commitment_sleep_update" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Perubahan komitmen bertabrakan dengan jam tidur.")
    ]);

    const created = await sendMessage(app, token, sessionId, "commitment-sleep-create", {
      content: "Buat komitmen rapat malam",
      execution_mode: "smart_auto"
    });
    expect(created.statusCode).toBe(200);
    const createProposal = created.json().proposals[0] as { status: string; diff: unknown };
    expect(createProposal.status).toBe("pending");
    expect(JSON.stringify(createProposal.diff)).toContain("jam tidur");

    const updated = await sendMessage(app, token, sessionId, "commitment-sleep-update", {
      content: "Pindahkan rapat pagi ke malam",
      execution_mode: "smart_auto"
    });
    expect(updated.statusCode).toBe(200);
    const updateProposal = updated.json().proposals[0] as { status: string; diff: unknown };
    expect(updateProposal.status).toBe("pending");
    expect(JSON.stringify(updateProposal.diff)).toContain("jam tidur");
  });

  it("rejects Undo when an updated task or created draft has changed", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();
    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    await configureFaux(app, token, "stale-resource");
    const taskId = await createTask(app, token, "stale-task", "Tugas lama");
    const sessionId = await createSession(app, token, "stale-resource");
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_task_update",
            { task_id: taskId, title: "Tugas baru" },
            { id: "tc_stale_task" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Nama kegiatan sudah diperbarui."),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_task_draft",
            { title: "Draf baru", estimate_minutes: 30 },
            { id: "tc_stale_draft" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Draf baru sudah disiapkan.")
    ]);

    const taskMessage = await sendMessage(app, token, sessionId, "stale-task-message", {
      content: "Ubah nama kegiatan",
      execution_mode: "confirm_all"
    });
    const taskProposal = taskMessage.json().proposals[0] as {
      id: string;
      proposal_hash: string;
    };
    const taskApproval = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${taskProposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("stale-task-approve") },
      payload: { proposal_hash: taskProposal.proposal_hash }
    });
    expect(taskApproval.statusCode).toBe(200);
    const taskBeforeEdit = await app.inject({
      method: "GET",
      url: `/v1/tasks/${taskId}`,
      headers: bearer(token)
    });
    const taskEdit = await app.inject({
      method: "PATCH",
      url: `/v1/tasks/${taskId}`,
      headers: {
        ...bearer(token),
        "if-match": `"v${taskBeforeEdit.json().version}"`,
        "idempotency-key": idempotencyKey("stale-task-edit")
      },
      payload: { notes: "Catatan pengguna setelah Undo snapshot" }
    });
    expect(taskEdit.statusCode).toBe(200);
    const staleTaskUndo = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${taskProposal.id}/undo`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("stale-task-undo") },
      payload: {}
    });
    expect(staleTaskUndo.statusCode).toBe(409);
    expect(staleTaskUndo.json().code).toBe("CONTEXT_VERSION_CONFLICT");
    expect(taskEdit.json()).toMatchObject({
      title: "Tugas baru",
      notes: "Catatan pengguna setelah Undo snapshot"
    });

    const draftMessage = await sendMessage(app, token, sessionId, "stale-draft-message", {
      content: "Buatkan draf kegiatan baru",
      execution_mode: "confirm_all"
    });
    const draftProposal = draftMessage.json().proposals[0] as {
      id: string;
      proposal_hash: string;
    };
    const draftApproval = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${draftProposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("stale-draft-approve") },
      payload: { proposal_hash: draftProposal.proposal_hash }
    });
    expect(draftApproval.statusCode).toBe(200);
    const draftId = draftApproval.json().applied_resource_id as string;
    const draftEdit = await app.inject({
      method: "PATCH",
      url: `/v1/task-drafts/${draftId}`,
      headers: {
        ...bearer(token),
        "if-match": '"v1"',
        "idempotency-key": idempotencyKey("stale-draft-edit")
      },
      payload: { notes: "Catatan draf yang harus dipertahankan" }
    });
    expect(draftEdit.statusCode).toBe(200);
    const staleDraftUndo = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${draftProposal.id}/undo`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("stale-draft-undo") },
      payload: {}
    });
    expect(staleDraftUndo.statusCode).toBe(409);
    expect(staleDraftUndo.json().code).toBe("CONTEXT_VERSION_CONFLICT");
    const draftAfter = await app.inject({
      method: "GET",
      url: `/v1/task-drafts/${draftId}`,
      headers: bearer(token)
    });
    expect(draftAfter.statusCode).toBe(200);
    expect(draftAfter.json().notes).toBe("Catatan draf yang harus dipertahankan");
  });

  it("rejects reschedule and direct-block Undo after the created revision stops being active", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-27T03:00:00Z") });
    const { app } = context;
    const { token } = await registerAccount(app);
    const sessionId = await createSession(app, token, "stale-revision");

    const directMessage = await sendMessage(app, token, sessionId, "stale-direct", {
      content: "Main game hari Minggu jam 10 sampai jam 1 siang",
      execution_mode: "smart_auto"
    });
    const directProposal = directMessage.json().proposals[0] as {
      id: string;
      status: string;
      applied_resource_id: string;
    };
    expect(directProposal.status).toBe("approved");
    app.db
      .prepare(
        `UPDATE plan_revisions SET status = 'superseded', superseded_at = created_at
         WHERE account_id = (SELECT id FROM users LIMIT 1) AND id = ?`
      )
      .run(directProposal.applied_resource_id);
    const staleDirectUndo = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${directProposal.id}/undo`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("stale-direct-undo") },
      payload: {}
    });
    expect(staleDirectUndo.statusCode).toBe(409);
    expect(staleDirectUndo.json().code).toBe("CONTEXT_VERSION_CONFLICT");
    app.db
      .prepare(
        `UPDATE plan_revisions SET status = 'active', superseded_at = NULL
         WHERE account_id = (SELECT id FROM users LIMIT 1) AND id = ?`
      )
      .run(directProposal.applied_resource_id);

    await createTask(app, token, "stale-reschedule", "Presentasi");
    const rescheduleMessage = await sendMessage(app, token, sessionId, "stale-reschedule", {
      content: "Jadwalkan ulang presentasi",
      execution_mode: "confirm_all"
    });
    const rescheduleProposal = rescheduleMessage.json().proposals[0] as {
      id: string;
      action_type: string;
      proposal_hash: string;
    };
    expect(rescheduleProposal.action_type).toBe("reschedule_plan");
    const rescheduleApproval = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${rescheduleProposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("stale-reschedule-approve") },
      payload: { proposal_hash: rescheduleProposal.proposal_hash }
    });
    expect(rescheduleApproval.statusCode).toBe(200);
    const createdRevisionId = rescheduleApproval.json().applied_resource_id as string;
    app.db
      .prepare(
        `UPDATE plan_revisions SET status = 'superseded', superseded_at = created_at
         WHERE account_id = (SELECT id FROM users LIMIT 1) AND id = ?`
      )
      .run(createdRevisionId);
    const staleRescheduleUndo = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${rescheduleProposal.id}/undo`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("stale-reschedule-undo") },
      payload: {}
    });
    expect(staleRescheduleUndo.statusCode).toBe(409);
    expect(staleRescheduleUndo.json().code).toBe("CONTEXT_VERSION_CONFLICT");
  });

  it("restores preparation-step and reminder state instead of deriving fresh reminders on Undo", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();
    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-26T03:00:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);
    await configureFaux(app, token, "undo-state");
    const taskA = await createTask(app, token, "undo-state-a", "Tugas A");
    const taskB = await createTask(app, token, "undo-state-b", "Tugas B");
    const preparation = await app.inject({
      method: "POST",
      url: "/v1/preparation-proposals",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("undo-state-preparation") },
      payload: {
        task_id: taskB,
        steps: [{ title: "Siapkan materi", estimated_minutes: 15, order: 1 }]
      }
    });
    expect(preparation.statusCode).toBe(201);
    const stepId = preparation.json().steps[0].id as string;
    const sessionId = await createSession(app, token, "undo-state");
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_plan_reschedule",
            {
              task_ids: [taskA],
              window_start_at: "2026-11-28T02:00:00Z",
              window_end_at: "2026-11-28T04:00:00Z"
            },
            { id: "tc_undo_state_first" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Jadwal A sudah disiapkan."),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_plan_reschedule",
            {
              task_ids: [taskB],
              window_start_at: "2026-11-29T02:00:00Z",
              window_end_at: "2026-11-29T04:00:00Z"
            },
            { id: "tc_undo_state_second" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Jadwal B sudah disiapkan.")
    ]);

    const firstMessage = await sendMessage(app, token, sessionId, "undo-state-first", {
      content: "Jadwalkan tugas A",
      execution_mode: "confirm_all"
    });
    const firstProposal = firstMessage.json().proposals[0] as {
      id: string;
      proposal_hash: string;
    };
    const firstApproval = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${firstProposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("undo-state-first-approve") },
      payload: { proposal_hash: firstProposal.proposal_hash }
    });
    expect(firstApproval.statusCode).toBe(200);
    const firstRevisionId = firstApproval.json().applied_resource_id as string;
    const oldReminder = app.db
      .query(
        `SELECT id FROM reminders
         WHERE account_id = (SELECT id FROM users LIMIT 1) AND revision_id = ? AND status = 'scheduled'
         LIMIT 1`
      )
      .get(firstRevisionId) as { id: string };
    expect(oldReminder).toBeDefined();
    app.db
      .prepare("UPDATE reminders SET status = 'snoozed', retry_count = 3 WHERE id = ?")
      .run(oldReminder.id);

    const secondMessage = await sendMessage(app, token, sessionId, "undo-state-second", {
      content: "Jadwalkan tugas B",
      execution_mode: "confirm_all"
    });
    const secondProposal = secondMessage.json().proposals[0] as {
      id: string;
      proposal_hash: string;
    };
    const secondApproval = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${secondProposal.id}/approve`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("undo-state-second-approve") },
      payload: { proposal_hash: secondProposal.proposal_hash }
    });
    expect(secondApproval.statusCode).toBe(200);
    const secondRevisionId = secondApproval.json().applied_resource_id as string;
    const scheduledStep = app.db
      .query("SELECT status, needs_confirmation FROM preparation_steps WHERE id = ?")
      .get(stepId) as { status: string; needs_confirmation: number };
    expect(scheduledStep).toEqual({ status: "scheduled", needs_confirmation: 0 });
    app.db
      .prepare(
        `UPDATE reminders SET status = 'snoozed', retry_count = 7
         WHERE account_id = (SELECT id FROM users LIMIT 1) AND revision_id = ?`
      )
      .run(secondRevisionId);

    const undo = await app.inject({
      method: "POST",
      url: `/v1/assistant/proposals/${secondProposal.id}/undo`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("undo-state-undo") },
      payload: {}
    });
    expect(undo.statusCode).toBe(200);
    const activeRevision = (
      await app.inject({
        method: "GET",
        url: "/v1/plan-revisions?status=active",
        headers: bearer(token)
      })
    ).json().items[0] as { id: string };
    expect(activeRevision.id).toBe(firstRevisionId);
    const restoredStep = app.db
      .query("SELECT status, needs_confirmation FROM preparation_steps WHERE id = ?")
      .get(stepId) as { status: string; needs_confirmation: number };
    expect(restoredStep).toEqual({ status: "proposed", needs_confirmation: 1 });
    const restoredTask = app.db
      .query("SELECT status FROM tasks WHERE id = ?")
      .get(taskB) as { status: string };
    expect(restoredTask.status).toBe("draft");
    const restoredReminder = app.db
      .query("SELECT status, retry_count FROM reminders WHERE id = ?")
      .get(oldReminder.id) as { status: string; retry_count: number };
    expect(restoredReminder).toEqual({ status: "snoozed", retry_count: 3 });
    const remainingNewReminders = app.db
      .query(
        `SELECT COUNT(*) AS count FROM reminders
         WHERE account_id = (SELECT id FROM users LIMIT 1) AND revision_id = ? AND status != 'cancelled'`
      )
      .get(secondRevisionId) as { count: number };
    expect(remainingNewReminders.count).toBe(0);
  });
});


