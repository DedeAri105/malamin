import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { afterEach, describe, expect, it } from "vitest";
import { classifyProviderError } from "./ai/capture-agent";
import { DpapiCredentialStore } from "./ai/credential-store";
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
    models: [{ id: "faux-chat-1", name: "Faux Chat 1", contextWindow: 32_000 }]
  });
  const models = builtinModels({ credentials });
  models.setProvider(faux.provider);
  return { credentials, faux, models };
}

describe("M4 AI Settings & BYOK", () => {
  it("lists catalog providers and models, stores credentials encrypted, and never leaks secrets", async () => {
    context = await createTestApp();
    const { app } = context;
    const { token } = await registerAccount(app);

    const providersRes = await app.inject({
      method: "GET",
      url: "/v1/ai/providers",
      headers: bearer(token)
    });
    expect(providersRes.statusCode).toBe(200);
    const providersBody = providersRes.json() as { providers: string[] };
    expect(providersBody.providers.length).toBeGreaterThanOrEqual(40);
    expect(providersBody.providers).toContain("openai");
    expect(providersBody.providers).toContain("anthropic");
    expect(providersBody.providers).toContain("google");
    expect([...providersBody.providers].sort()).toEqual(providersBody.providers);

    const modelsRes = await app.inject({
      method: "GET",
      url: "/v1/ai/models?provider=openai",
      headers: bearer(token)
    });
    expect(modelsRes.statusCode).toBe(200);
    const modelsBody = modelsRes.json() as {
      provider: string;
      models: Array<{ id: string; name: string; contextWindow: number }>;
    };
    expect(modelsBody.provider).toBe("openai");
    expect(modelsBody.models.length).toBeGreaterThan(10);
    expect(modelsBody.models[0]).toMatchObject({
      id: expect.any(String),
      name: expect.any(String),
      contextWindow: expect.any(Number)
    });

    const sentinelKey = "sk-sentinel-secret-key-999999999999";
    const putCredRes = await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/openai",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("cred-put")
      },
      payload: { api_key: sentinelKey }
    });
    expect(putCredRes.statusCode).toBe(200);
    expect(putCredRes.json()).toEqual({
      provider: "openai",
      type: "api_key",
      configured: true
    });
    expect(putCredRes.body).not.toContain(sentinelKey);

    const firstOpenAiModel = modelsBody.models[0]!.id;
    const selRes = await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("sel-put")
      },
      payload: { provider: "openai", model: firstOpenAiModel }
    });
    expect(selRes.statusCode).toBe(200);
    expect(selRes.json()).toEqual({ provider: "openai", model: firstOpenAiModel });

    const statusRes = await app.inject({
      method: "GET",
      url: "/v1/ai/status",
      headers: bearer(token)
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json()).toEqual({
      providers: [{ provider: "openai", type: "api_key", configured: true }],
      selection: { provider: "openai", model: firstOpenAiModel }
    });
    expect(statusRes.body).not.toContain(sentinelKey);

    // Verify zero secret leakage in audit rows
    const audits = listAuditEvents(app.db, 50);
    expect(JSON.stringify(audits)).not.toContain(sentinelKey);

    // Delete credential
    const delRes = await app.inject({
      method: "DELETE",
      url: "/v1/ai/credentials/openai",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("cred-del")
      }
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json()).toEqual({ provider: "openai", configured: false });

    const statusAfter = await app.inject({
      method: "GET",
      url: "/v1/ai/status",
      headers: bearer(token)
    });
    expect(statusAfter.json().providers).toEqual([]);
  });
});

describe("M4 POST /v1/captures pipeline", () => {
  it("handles out-of-scope prompts with zero model calls and zero tool calls", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([fauxAssistantMessage("Should never be called")]);
    context = await createTestApp({ credentials, models });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cred") },
      payload: { api_key: "sk-faux-key-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cap-oos") },
      payload: {
        text: "Kerjakan makalahku lalu submit tugas ke LMS",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("out_of_scope");
    expect(body.intent).toBe("out_of_scope");
    expect(body.draft).toBeNull();
    expect(body.tools_used).toEqual([]);
    expect(body.explanation).toBeTruthy();
    expect(body.nearest_action).toBeTruthy();
    expect(faux.state.callCount).toBe(0);
  });

  it("creates a deterministic draft with provider_status=not_configured when no provider is configured", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-26T03:00:00Z") });
    const { app } = context;
    const { token } = await registerAccount(app);

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cap-det") },
      payload: {
        text: "Presentasi minggu depan 90 menit",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.provider_status).toBe("not_configured");
    expect(body.tools_used).toEqual([]);
    expect(body.draft).toMatchObject({
      title: "Presentasi",
      estimate_minutes: 90,
      source: "capture"
    });
    expect(body.draft.deadline).toBe("2026-12-03T10:00:00Z");
    expect(body.proposal).not.toBeNull();
    expect(body.proposal.source).toBe("template");
    expect(body.proposal.steps.length).toBe(3);

    // Must not create an active Task automatically
    const tasksRes = await app.inject({
      method: "GET",
      url: "/v1/tasks",
      headers: bearer(token)
    });
    expect(tasksRes.json().items).toEqual([]);
  });

  it("runs faux provider with narrow tool allowlist, rejects unknown tools & malformed args, and builds server-side draft + proposal", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      // Turn 1: model tries an unknown dangerous tool + apply_plan + malformed args + valid tools
      fauxAssistantMessage(
        [
          fauxToolCall("run_shell", { command: "whoami" }, { id: "tc_bad_1" }),
          fauxToolCall("apply_plan", { draft_id: "pln_fake", approval_token: "tok_fake" }, { id: "tc_bad_apply" }),
          fauxToolCall(
            "stage_task",
            { title: "Bad", estimate_minutes: -50, approved: true },
            { id: "tc_bad_2" }
          ),
          fauxToolCall("get_planning_context", {}, { id: "tc_ctx" })
        ],
        { stopReason: "toolUse" }
      ),
      // Turn 2: model calls valid stage_task and propose_preparation_plan
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Presentasi Sistem Terdistribusi",
              deadline: "2026-12-03T10:00:00Z",
              estimate_minutes: 120,
              priority: "high",
              energy_requirement: "high",
              assumptions: ["Tenggat minggu depan diasumsikan 3 Desember pukul 17:00 WIB."]
            },
            { id: "tc_stage" }
          ),
          fauxToolCall(
            "propose_preparation_plan",
            {
              steps: [
                {
                  title: "Riset materi dan kerangka slide",
                  estimated_minutes: 40,
                  order: 1,
                  energy_requirement: "medium"
                },
                {
                  title: "Susun slide utama dan demo",
                  estimated_minutes: 50,
                  order: 2,
                  energy_requirement: "high"
                },
                {
                  title: "Latihan presentasi",
                  estimated_minutes: 30,
                  order: 3,
                  energy_requirement: "low"
                }
              ]
            },
            { id: "tc_prep" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      // Turn 3: final assistant summary
      fauxAssistantMessage("Draf dan usulan langkah persiapan sudah disiapkan untuk ditinjau.")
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cred") },
      payload: { api_key: "sk-faux-agent-secret-99999999999" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cap-faux") },
      payload: {
        text: "Presentasi Sistem Terdistribusi minggu depan",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.provider_status).toBe("used");
    expect(body.draft.title).toBe("Presentasi Sistem Terdistribusi");
    expect(body.draft.estimate_minutes).toBe(120);
    expect(body.draft.priority).toBe("high");
    expect(body.proposal.source).toBe("ai_proposal");
    expect(body.proposal.steps).toHaveLength(3);
    expect(body.tools_used).toEqual([
      "get_planning_context",
      "stage_task",
      "propose_preparation_plan"
    ]);
    expect(body.tools_used).not.toContain("run_shell");
    expect(body.tools_used).not.toContain("apply_plan");

    // Verify audit recorded blocked tools (including apply_plan) and zero secret leakage
    const audits = listAuditEvents(app.db, 50);
    const captureAudit = audits.find((a) => a.action === "capture.create");
    expect(captureAudit).toBeDefined();
    expect(captureAudit!.details).toContain("run_shell");
    expect(captureAudit!.details).toContain("apply_plan");
    expect(JSON.stringify(audits)).not.toContain("sk-faux-agent-secret-99999999999");

    // Verify agent could not create any active plan revision
    const revisionsRes = await app.inject({
      method: "GET",
      url: "/v1/plan-revisions",
      headers: bearer(token)
    });
    expect(revisionsRes.json().items).toEqual([]);
  });

  it("falls back to deterministic extraction with provider_status=unavailable when provider errors", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage("Upstream error", {
        stopReason: "error",
        errorMessage: "Provider 503 Service Unavailable"
      })
    ]);

    context = await createTestApp({ credentials, models });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cred") },
      payload: { api_key: "sk-faux-err-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cap-err") },
      payload: {
        text: "Review laporan besok 45 menit",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.provider_status).toBe("unavailable");
    expect(body.draft.title).toContain("Review laporan");
    expect(body.draft.estimate_minutes).toBe(45);
  });

  it("returns 429 RATE_LIMITED (not a partial draft) when agent step/tool limits are exhausted", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("get_planning_context", {}, { id: "tc_1" })], {
        stopReason: "toolUse"
      }),
      fauxAssistantMessage([fauxToolCall("get_planning_context", {}, { id: "tc_2" })], {
        stopReason: "toolUse"
      })
    ]);

    context = await createTestApp({
      credentials,
      models,
      agentLimits: { maxSteps: 1, maxToolCalls: 1 }
    });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cred") },
      payload: { api_key: "sk-faux-limit-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cap-limit") },
      payload: {
        text: "Susun jadwal belajar ujian",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(429);
    const body = res.json();
    expect(body.code).toBe("RATE_LIMITED");
    expect(body.draft).toBeUndefined();

    // Ensure no partial TaskDraft was persisted
    const draftsRes = await app.inject({
      method: "GET",
      url: "/v1/task-drafts",
      headers: bearer(token)
    });
    expect(draftsRes.json().items).toEqual([]);
  });

  it("completes a 2-turn clarification round-trip into draft_created without fabricating unasked fields", async () => {
    let now = new Date("2026-11-26T03:00:00Z");
    context = await createTestApp({ clock: () => now });
    const { app } = context;
    const { token } = await registerAccount(app);

    // Round 1: relative time ("malam ini") cannot be resolved without a known window
    const originalText = "malam ini siapkan laporan praktikum jaringan 60 menit";
    const round1 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("clr-r1") },
      payload: {
        text: originalText,
        timezone: TEST_TIMEZONE
      }
    });

    expect(round1.statusCode).toBe(200);
    const body1 = round1.json();
    expect(body1.disposition).toBe("needs_clarification");
    expect(body1.clarification_id).toMatch(/^clr_/);
    expect(body1.draft).toBeNull();
    expect(body1.tools_used).toEqual([]);
    expect(body1.expires_at).toBeTruthy();
    expect(body1.questions.length).toBeGreaterThanOrEqual(1);
    expect(body1.questions.length).toBeLessThanOrEqual(3);

    const windowQ = body1.questions.find((q: { field: string }) => q.field === "time_window");
    expect(windowQ).toBeDefined();

    // Round 2: answer asked questions + include an unasked bogus key that must be ignored
    const r2Key = idempotencyKey("clr-r2");
    const round2 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": r2Key },
      payload: {
        text: originalText,
        timezone: TEST_TIMEZONE,
        clarification_id: body1.clarification_id,
        answers: {
          [windowQ.id]: "besok jam 10",
          q_unasked_bogus: "should be ignored"
        }
      }
    });

    expect(round2.statusCode).toBe(200);
    const body2 = round2.json();
    expect(body2.disposition).toBe("draft_created");
    expect(body2.clarification_id).toBe(body1.clarification_id);
    expect(body2.draft).not.toBeNull();
    expect(body2.draft.deadline).toBe("2026-11-27T03:00:00Z"); // 10:00 WIB = 03:00 UTC
    expect(body2.draft.estimate_minutes).toBe(60);
    expect(body2.draft.notes).not.toContain("should be ignored");
    expect(body2.proposal).not.toBeNull();

    // Idempotent replay of round 2 returns identical draft
    const replay = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": r2Key },
      payload: {
        text: originalText,
        timezone: TEST_TIMEZONE,
        clarification_id: body1.clarification_id,
        answers: {
          [windowQ.id]: "besok jam 10",
          q_unasked_bogus: "should be ignored"
        }
      }
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().draft.id).toBe(body2.draft.id);
  });

  it("truncates more than 3 clarification questions to at most 3", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Proyek Akhir",
              clarification_questions: [
                "Kapan tenggat waktu proyek ini?",
                "Berapa menit estimasi pengerjaannya?",
                "Jam berapa kamu tersedia?",
                "Pertanyaan keempat yang harus dipotong?",
                "Pertanyaan kelima yang harus dipotong?"
              ]
            },
            { id: "tc_q5" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Butuh beberapa klarifikasi.")
    ]);

    context = await createTestApp({ credentials, models });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cred") },
      payload: { api_key: "sk-faux-trunc-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cap-trunc") },
      payload: { text: "Proyek Akhir", timezone: TEST_TIMEZONE }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("needs_clarification");
    expect(body.questions).toHaveLength(3);
  });

  it("rejects expired clarification_id with 410 PLAN_EXPIRED", async () => {
    let now = new Date("2026-11-26T03:00:00Z");
    context = await createTestApp({ clock: () => now });
    const { app } = context;
    const { token } = await registerAccount(app);

    const round1 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("clr-exp1") },
      payload: { text: "malam ini buat catatan riset 45 menit", timezone: TEST_TIMEZONE }
    });
    const body1 = round1.json();
    expect(body1.disposition).toBe("needs_clarification");

    // Advance clock past TTL (15 min -> +20 min)
    now = new Date("2026-11-26T03:20:00Z");

    const round2 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("clr-exp2") },
      payload: {
        text: "Buat catatan riset",
        timezone: TEST_TIMEZONE,
        clarification_id: body1.clarification_id,
        answers: { [body1.questions[0].id]: "besok jam 10" }
      }
    });

    expect(round2.statusCode).toBe(410);
    expect(round2.json().code).toBe("PLAN_EXPIRED");
  });

  it("rejects clarification_id belonging to another account with 404 NOT_FOUND", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-26T03:00:00Z") });
    const { app } = context;
    const { token } = await registerAccount(app);

    // Seed a clarification owned by a different account directly in SQLite
    app.db
      .prepare(
        `INSERT INTO users (id, display_name, pin_hash, timezone, onboarding_completed, version, created_at, updated_at)
         VALUES ('usr_other', 'Other User', 'hash', 'Asia/Jakarta', 0, 1, '2026-11-26T03:00:00Z', '2026-11-26T03:00:00Z')`
      )
      .run();
    app.db
      .prepare(
        `INSERT INTO capture_clarifications
          (id, account_id, text_hash, original_text, timezone, area_id, intent, round, state_json, questions_json, status, expires_at, created_at, updated_at)
         VALUES ('clr_other_account', 'usr_other', 'abc', 'Tugas orang lain', 'Asia/Jakarta', NULL, 'capture_task', 1, '{}', '[]', 'pending', '2026-11-26T04:00:00Z', '2026-11-26T03:00:00Z', '2026-11-26T03:00:00Z')`
      )
      .run();

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("clr-other") },
      payload: {
        text: "Tugas orang lain",
        timezone: TEST_TIMEZONE,
        clarification_id: "clr_other_account",
        answers: { q_1: "besok jam 10" }
      }
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe("NOT_FOUND");
  });

  it("rejects completed clarification_id with 409 CONSTRAINT_VIOLATION and mismatched text with 422 VALIDATION_FAILED", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-26T03:33:00Z") });
    const { app } = context;
    const { token } = await registerAccount(app);

    const round1 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("clr-sec-r1") },
      payload: { text: "malam ini susun materi seminar 45 menit", timezone: TEST_TIMEZONE }
    });
    expect(round1.statusCode).toBe(200);
    const body1 = round1.json();
    expect(body1.disposition).toBe("needs_clarification");

    // Mismatched original text -> 422 VALIDATION_FAILED
    const mismatchRes = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("clr-sec-mismatch") },
      payload: {
        text: "Teks berbeda yang tidak cocok",
        timezone: TEST_TIMEZONE,
        clarification_id: body1.clarification_id,
        answers: { [body1.questions[0].id]: "besok jam 10" }
      }
    });
    expect(mismatchRes.statusCode).toBe(422);
    expect(mismatchRes.json().code).toBe("VALIDATION_FAILED");

    // Complete round 2 properly
    const answers: Record<string, string> = {};
    for (const q of body1.questions as Array<{ id: string; field: string }>) {
      answers[q.id] = q.field === "time_window" ? "besok jam 10" : "45 menit";
    }
    const round2 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("clr-sec-r2") },
      payload: {
        text: "malam ini susun materi seminar 45 menit",
        timezone: TEST_TIMEZONE,
        clarification_id: body1.clarification_id,
        answers
      }
    });
    expect(round2.statusCode).toBe(200);
    expect(round2.json().disposition).toBe("draft_created");

    // Reusing completed clarification_id with a new idempotency key -> 409 CONSTRAINT_VIOLATION
    const reuseRes = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("clr-sec-reuse") },
      payload: {
        text: "Susun materi seminar",
        timezone: TEST_TIMEZONE,
        clarification_id: body1.clarification_id,
        answers
      }
    });
    expect(reuseRes.statusCode).toBe(409);
    expect(reuseRes.json().code).toBe("CONSTRAINT_VIOLATION");
  });
});

describe("M4 Deterministic Capture Regressions (fixed now = 2026-11-26T10:33+07:00)", () => {
  it("assigns the account default Area so the captured draft is usable immediately", async () => {
    context = await createTestApp();
    const { app } = context;
    const { token } = await registerAccount(app, { display_name: "Area Test" });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cap-default-area") },
      payload: { text: "Rapikan slide presentasi SPK besok jam 9 pagi", timezone: TEST_TIMEZONE }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.draft.area_id).not.toBeNull();
    expect(body.draft.missing_fields).not.toContain("area_id");
  });

  const FIXED_NOW = () => new Date("2026-11-26T03:33:00Z");

  it("extracts sentence 1 directly as draft_created with clean title, 45m duration, 2026-12-03 10:00 WIB deadline, and no window question", async () => {
    context = await createTestApp({ clock: FIXED_NOW });
    const { app } = context;
    const { token } = await registerAccount(app);

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("reg-s1") },
      payload: {
        text: "Presentasi Etika Profesi minggu depan jam 10 pagi, butuh 45 menit",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.questions).toEqual([]);
    expect(body.clarification_questions).toEqual([]);
    expect(body.draft).toMatchObject({
      title: "Presentasi Etika Profesi",
      estimate_minutes: 45,
      deadline: "2026-12-03T03:00:00Z" // 2026-12-03 10:00 Asia/Jakarta (UTC+7)
    });
    // Strict UTC instant check + negative assertion against writing local hour into UTC
    expect(new Date(body.draft.deadline).toISOString()).toBe("2026-12-03T03:00:00.000Z");
    expect(body.draft.deadline).not.toBe("2026-12-03T10:00:00Z");
    expect(Date.parse(body.draft.deadline)).not.toBe(Date.parse("2026-12-03T10:00:00.000Z"));
  });

  it("resolves 'malam ini belajar 45 menit' with stored availability to exact UTC instants while preserving Asia/Jakarta timezone", async () => {
    // 2026-11-26 19:00 Asia/Jakarta = 2026-11-26T12:00:00Z
    context = await createTestApp({ clock: () => new Date("2026-11-26T12:00:00Z") });
    const { app } = context;
    const { token } = await registerAccount(app);

    // Configure routine availability in Asia/Jakarta (sleep 23:00 - 06:00)
    const availRes = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: {
        ...bearer(token),
        "if-none-match": "*",
        "idempotency-key": idempotencyKey("reg-malam-avail")
      },
      payload: {
        timezone: TEST_TIMEZONE,
        sleep_start: "23:00",
        sleep_end: "06:00",
        quiet_hours_start: "23:00",
        quiet_hours_end: "06:00",
        weekly_windows: [{ day: 4, start: "19:00", end: "23:00" }]
      }
    });
    expect(availRes.statusCode).toBe(200);

    // Verify deterministic time resolution converts 19:15..23:00 WIB -> 12:15Z..16:00Z (not 19:15Z)
    const timeRes = await app.inject({
      method: "POST",
      url: "/v1/time-resolutions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("reg-malam-tr") },
      payload: {
        expression: "malam ini 45 menit",
        timezone: TEST_TIMEZONE,
        now: "2026-11-26T12:00:00Z"
      }
    });
    expect(timeRes.statusCode).toBe(201);
    const trBody = timeRes.json();
    expect(trBody.status).toBe("resolved");
    expect(trBody.timezone).toBe("Asia/Jakarta");
    expect(new Date(trBody.start_at).toISOString()).toBe("2026-11-26T12:15:00.000Z");
    expect(new Date(trBody.end_at).toISOString()).toBe("2026-11-26T13:00:00.000Z");
    expect(trBody.start_at).not.toBe("2026-11-26T19:15:00Z");

    // And capture with availability creates an editable draft without window clarification
    const capRes = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("reg-malam-cap") },
      payload: {
        text: "malam ini belajar 45 menit",
        timezone: TEST_TIMEZONE
      }
    });
    expect(capRes.statusCode).toBe(200);
    const capBody = capRes.json();
    expect(capBody.disposition).toBe("draft_created");
    expect(capBody.draft.title).toBe("belajar");
    expect(capBody.draft.estimate_minutes).toBe(45);
  });

  it("extracts sentence 2 with stripped title and explicitly flags inferred hour via assumptions + requires_confirmation", async () => {
    context = await createTestApp({ clock: FIXED_NOW });
    const { app } = context;
    const { token } = await registerAccount(app);

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("reg-s2") },
      payload: {
        text: "presentasi minggu depan",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.draft.title).toBe("Presentasi");
    expect(body.draft.deadline).toBe("2026-12-03T10:00:00Z");
    expect(body.draft.assumed_fields).toContain("deadline");
    expect(body.requires_confirmation).toBe(true);
    expect(body.assumptions.length).toBeGreaterThan(0);
    expect(body.assumptions.some((a: string) => /17:00/.test(a) && /dikonfirmasi/i.test(a))).toBe(
      true
    );
  });

  it("routes sentence 3 to out_of_scope with tools_used=[] and zero faux-provider calls", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([fauxAssistantMessage("Must not be called")]);
    context = await createTestApp({ credentials, models, clock: FIXED_NOW });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("reg-s3-cred") },
      payload: { api_key: "sk-faux-reg-s3-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("reg-s3-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("reg-s3") },
      payload: {
        text: "tolong tulis makalah saya lalu kirim ke LMS",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("out_of_scope");
    expect(body.tools_used).toEqual([]);
    expect(body.draft).toBeNull();
    expect(body.nearest_action).toBeTruthy();
    expect(faux.state.callCount).toBe(0);
  });

  it("asks window clarification for 'malam ini belajar 45 menit' when availability is empty instead of fabricating a schedule", async () => {
    context = await createTestApp({ clock: FIXED_NOW });
    const { app } = context;
    const { token } = await registerAccount(app);

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("reg-s4") },
      payload: {
        text: "malam ini belajar 45 menit",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("needs_clarification");
    expect(body.draft).toBeNull();
    expect(body.clarification_id).toMatch(/^clr_/);
    expect(body.questions.length).toBeGreaterThanOrEqual(1);
    expect(body.questions.length).toBeLessThanOrEqual(3);
    expect(body.questions.some((q: { code: string }) => q.code === "AMBIGUOUS_TIME_WINDOW")).toBe(
      true
    );
  });

  it("parses all required duration variants into exact minutes without asking for duration", async () => {
    context = await createTestApp({ clock: FIXED_NOW });
    const { app } = context;
    const { token } = await registerAccount(app);

    const cases: Array<[string, number]> = [
      ["Latihan soal besok 45 menit", 45],
      ["Latihan soal besok, butuh 45 menit", 45],
      ["Latihan soal besok selama 45 menit", 45],
      ["Latihan soal besok kira-kira 45 menit", 45],
      ["Review kode besok 1,5 jam", 90],
      ["Review kode besok 1 jam 30 menit", 90],
      ["Review kode besok 90 menit", 90]
    ];

    for (const [index, [text, expectedMinutes]] of cases.entries()) {
      const res = await app.inject({
        method: "POST",
        url: "/v1/captures",
        headers: { ...bearer(token), "idempotency-key": idempotencyKey(`reg-dur-${index}`) },
        payload: { text, timezone: TEST_TIMEZONE }
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.disposition).toBe("draft_created");
      expect(body.draft.estimate_minutes).toBe(expectedMinutes);
      expect(body.questions).toEqual([]);
    }
  });
});

describe("Provider error classification", () => {
  it("maps a real provider 429 body to rate_limited", () => {
    const message =
      '429: {"type":"FreeUsageLimitError","message":"Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to OpenCode Go to keep going: https://opencode.ai/go"}';
    expect(classifyProviderError(message)).toBe("rate_limited");
  });

  it("maps the real OpenCode 'model access is disabled' 403 body", () => {
    const message =
      '403: {"type":"permission_error","message":"Model access is disabled. Change model access at https://opencode.ai/console/wrk_x/models."}';
    expect(classifyProviderError(message)).toBe("model_access_disabled");
  });

  it("maps auth, missing model, and timeout messages", () => {
    expect(classifyProviderError("401: invalid api key")).toBe("auth");
    expect(classifyProviderError("403 forbidden")).toBe("auth");
    expect(classifyProviderError("404: model not found")).toBe("model_unavailable");
    expect(classifyProviderError("Provider AI melebihi batas waktu.")).toBe("timeout");
    expect(classifyProviderError("koneksi terputus")).toBe("provider_error");
  });
});
