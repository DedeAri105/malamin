import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { afterEach, describe, expect, it } from "vitest";
import { DpapiCredentialStore } from "./ai/credential-store";
import { buildWorkspaceSnapshot } from "./ai/assistant-agent";
import { listAuditEvents } from "./repositories/platform";
import {
  bearer,
  createTestApp,
  idempotencyKey,
  registerAccount,
  TEST_TIMEZONE,
  type TestApp
} from "./test-support";

let context: TestApp | null = null;

afterEach(async () => {
  if (context) await context.close();
  context = null;
});

function createFauxRuntime(credentialsDir: string) {
  const credentials = new DpapiCredentialStore(credentialsDir);
  const faux = fauxProvider({
    provider: "faux-ai",
    models: [{ id: "faux-chat-1", name: "Faux Chat 1", contextWindow: 32_000 }],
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
    expect(appAvlRes.statusCode).toBe(200);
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
        timezone: TEST_TIMEZONE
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
});
