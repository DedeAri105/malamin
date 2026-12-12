import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyProviderError } from "../src/ai/capture-agent";
import { EncryptedCredentialStore } from "../src/ai/credential-store";
import { createEnvMasterKeyProtector } from "../src/ai/env-key-protector";
import { openDatabase } from "../src/db";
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

function createFauxRuntime(credentialsDir: string, tokensPerSecond = 100_000) {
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
    tokensPerSecond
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
    expect(selRes.json()).toMatchObject({ provider: "openai", model: firstOpenAiModel, mode: "auto" });

    const statusRes = await app.inject({
      method: "GET",
      url: "/v1/ai/status",
      headers: bearer(token)
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json()).toMatchObject({
      providers: [{ provider: "openai", type: "api_key", configured: true }],
      selection: { provider: "openai", model: firstOpenAiModel, reasoning: expect.any(Boolean) },
      mode: "auto",
      overrides: {},
      resolved_defaults: {
        quick: { maxTokens: expect.any(Number), thinkingLevel: expect.any(String) },
        chat: { maxTokens: expect.any(Number), thinkingLevel: expect.any(String) }
      }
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

  it("persists manual selection parameters and resolves effective defaults", async () => {
    context = await createTestApp();
    const { app } = context;
    const { token } = await registerAccount(app);

    const modelsRes = await app.inject({
      method: "GET",
      url: "/v1/ai/models?provider=openai",
      headers: bearer(token)
    });
    const modelsBody = modelsRes.json() as {
      models: Array<{ id: string; reasoning?: boolean }>;
    };
    expect(modelsBody.models.every((model) => typeof model.reasoning === "boolean")).toBe(true);
    const nonReasoning = modelsBody.models.find((model) => model.reasoning === false);
    expect(nonReasoning).toBeDefined();

    const initialStatus = await app.inject({
      method: "GET",
      url: "/v1/ai/status",
      headers: bearer(token)
    });
    expect(initialStatus.json()).toMatchObject({
      selection: null,
      mode: "auto",
      overrides: {},
      resolved_defaults: {
        quick: { thinkingLevel: "off", temperature: 0.2 },
        chat: { thinkingLevel: "off", temperature: 0.4 }
      }
    });

    const put = await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("sel-params") },
      payload: {
        provider: "openai",
        model: nonReasoning!.id,
        mode: "manual",
        overrides: { temperature: 1.1, max_output_tokens: 512, thinking_level: "high" }
      }
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({
      provider: "openai",
      model: nonReasoning!.id,
      mode: "manual",
      overrides: { temperature: 1.1, max_output_tokens: 512, thinking_level: "high" }
    });

    const status = await app.inject({
      method: "GET",
      url: "/v1/ai/status",
      headers: bearer(token)
    });
    const body = status.json();
    expect(body.mode).toBe("manual");
    expect(body.overrides).toEqual({
      temperature: 1.1,
      max_output_tokens: 512,
      thinking_level: "high"
    });
    expect(body.selection).toMatchObject({
      provider: "openai",
      model: nonReasoning!.id,
      reasoning: false
    });
    expect(body.resolved_defaults.quick).toMatchObject({
      maxTokens: 512,
      temperature: 1.1,
      thinkingLevel: "high"
    });
    expect(body.resolved_defaults.chat).toMatchObject({
      maxTokens: 512,
      temperature: 1.1,
      thinkingLevel: "high"
    });

    const putModelOnly = await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("sel-params-model") },
      payload: { provider: "openai", model: nonReasoning!.id }
    });
    expect(putModelOnly.statusCode).toBe(200);
    expect(putModelOnly.json()).toMatchObject({
      mode: "manual",
      overrides: { temperature: 1.1, max_output_tokens: 512, thinking_level: "high" }
    });
  });

  it("tests a configured model connection without exposing provider output or secrets", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    const completeSpy = vi.spyOn(models, "completeSimple");
    await tempBase.close();

    faux.setResponses([fauxAssistantMessage("OK")]);
    context = await createTestApp({ credentials, models });
    const { app } = context;
    const { token } = await registerAccount(app);
    const sentinelKey = "sk-faux-connection-secret-1234567890";

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("conn-cred") },
      payload: { api_key: sentinelKey }
    });

    const response = await app.inject({
      method: "POST",
      url: "/v1/ai/test-connection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("conn-test") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      provider: "faux-ai",
      model: "faux-chat-1",
      status: "connected",
      checked_at: expect.any(String)
    });
    expect(response.body).not.toContain(sentinelKey);
    expect(response.body).not.toContain("OK");
    expect(completeSpy).toHaveBeenCalledTimes(1);
    expect(completeSpy.mock.calls[0]?.[2]?.sessionId).toMatch(/^ais_/);
    expect(completeSpy.mock.calls[0]?.[2]?.identity).toMatchObject({
      userAgent: { custom: "MalamIn/1.0" },
      attribution: { name: "malamin" }
    });
  });

  it("returns an honest provider failure status from the connection test", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage("Upstream error", {
        stopReason: "error",
        errorMessage: "Provider 401 Unauthorized"
      })
    ]);
    context = await createTestApp({ credentials, models });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("fail-cred") },
      payload: { api_key: "sk-faux-invalid-1234567890" }
    });

    const response = await app.inject({
      method: "POST",
      url: "/v1/ai/test-connection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("fail-test") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      provider: "faux-ai",
      model: "faux-chat-1",
      status: "auth"
    });
    expect(response.body).not.toContain("401");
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
    expect(body.proposal).toBeNull();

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
    const streamSpy = vi.spyOn(models, "streamSimple");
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
              tags: ["Kuliah", "Sistem Terdistribusi", "kuliah"],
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
    expect(body.draft.tags).toEqual(["kuliah", "sistem terdistribusi"]);
    expect(body.draft).not.toHaveProperty("area_id");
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

    expect(streamSpy).toHaveBeenCalledTimes(2);
    const sessionIds = streamSpy.mock.calls.map((call) => call[2]?.sessionId);
    expect(sessionIds[0]).toMatch(/^ais_/);
    expect(new Set(sessionIds).size).toBe(1);
    for (const call of streamSpy.mock.calls) {
      expect(call[2]?.identity).toMatchObject({
        userAgent: { custom: "MalamIn/1.0" },
        attribution: { name: "malamin" }
      });
    }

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

  it("nudges the model once when turn 1 finishes with plain text and succeeds when turn 2 calls stage_task", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage("Baik, saya catat presentasi mata kuliah SPK untuk besok."),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Presentasi mata kuliah SPK",
              deadline: "2026-11-27T10:00:00Z",
              estimate_minutes: 60,
              priority: "high",
              energy_requirement: "high"
            },
            { id: "tc_nudge_stage" }
          ),
          fauxToolCall(
            "propose_preparation_plan",
            {
              steps: [
                {
                  title: "Susun poin utama presentasi SPK",
                  estimated_minutes: 30,
                  order: 1,
                  energy_requirement: "medium"
                },
                {
                  title: "Latihan penyampaian materi",
                  estimated_minutes: 30,
                  order: 2,
                  energy_requirement: "medium"
                }
              ]
            },
            { id: "tc_nudge_prep" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Draft dan langkah persiapan berhasil disusun.")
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("nudge-cred") },
      payload: { api_key: "sk-faux-nudge-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("nudge-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("nudge-cap") },
      payload: { text: "besok saya ada presentasi mata kuliah SPK", timezone: TEST_TIMEZONE }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.provider_status).toBe("used");
    expect(body.draft.title).toBe("Presentasi mata kuliah SPK");
    expect(body.proposal.source).toBe("ai_proposal");
    expect(body.proposal.steps).toHaveLength(2);
    expect(body.tools_used).toEqual(["stage_task", "propose_preparation_plan"]);
  });

  it("falls back honestly when the model finishes without producing a draft even after a nudge", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage("Saya bisa membantu menyusun presentasi."),
      fauxAssistantMessage("Masih menjawab tanpa memanggil tool.")
    ]);
    context = await createTestApp({ credentials, models });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("no-draft-cred") },
      payload: { api_key: "sk-faux-no-draft-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("no-draft-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("no-draft-cap") },
      payload: { text: "Presentasi etika 45 menit", timezone: TEST_TIMEZONE }
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      disposition: "draft_created",
      provider_status: "unavailable",
      provider_error: {
        code: "provider_error",
        message: expect.stringContaining("tanpa menyusun draft terstruktur")
      }
    });
    expect(res.json().draft.title).toContain("Presentasi etika");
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

  it("streams real activity and keeps a valid AI draft when finalization times out", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Presentasi Sistem Terdistribusi",
              tags: ["Kuliah", "Sistem Terdistribusi", "kuliah"],
              deadline: "2026-12-03T10:00:00Z",
              estimate_minutes: 60,
              priority: "high",
              energy_requirement: "high"
            },
            { id: "tc_stage_partial" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return fauxAssistantMessage([
          fauxToolCall(
            "propose_preparation_plan",
            {
              steps: [
                {
                  title: "Riset materi",
                  estimated_minutes: 20,
                  order: 1,
                  energy_requirement: "medium"
                }
              ]
            },
            { id: "tc_prep_partial" }
          )
        ]);
      }
    ]);

    context = await createTestApp({
      credentials,
      models,
      agentLimits: { timeoutMs: 250 }
    });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("partial-cred") },
      payload: { api_key: "sk-faux-partial-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("partial-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures?stream=true",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("partial-stream"),
        accept: "text/event-stream"
      },
      payload: {
        text: "Presentasi Sistem Terdistribusi butuh 60 menit",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(res.body).toContain("event: activity");
    expect(res.body).toContain("Menyusun draft kegiatan");
    expect(res.body).toContain("event: final");

    const finalFrame = res.body.split("event: final").at(-1) ?? "";
    const finalData = finalFrame.split("\n").find((line) => line.startsWith("data:"))?.slice(5).trim();
    expect(finalData).toBeTruthy();
    const body = JSON.parse(finalData!);
    expect(body.provider_status).toBe("partial");
    expect(body.provider_error.code).toBe("timeout");
    expect(body.draft.title).toBe("Presentasi Sistem Terdistribusi");
    expect(body.assumptions).not.toContain(
      "Provider AI sedang tidak tersedia; draf dibuat memakai ekstraksi deterministik lokal."
    );
  });

  it("falls back to a deterministic draft when the provider loops on resolve_time_window", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    const repeatedCall = () =>
      fauxToolCall(
        "resolve_time_window",
        { expression: "3 Des 2026", timezone: TEST_TIMEZONE },
        { id: `tc_loop_${crypto.randomUUID()}` }
      );
    faux.setResponses([
      fauxAssistantMessage([repeatedCall()], { stopReason: "toolUse" }),
      fauxAssistantMessage([repeatedCall()], { stopReason: "toolUse" }),
      fauxAssistantMessage([repeatedCall()], { stopReason: "toolUse" })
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("loop-cred") },
      payload: { api_key: "sk-faux-loop-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("loop-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("loop-cap") },
      payload: {
        text: 'Besok sore saya ada tugas bikin website Malamin untuk pengumpulan lomba deadline nya "3 Des 2026: Tutup Pendaftaran"',
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.provider_status).toBe("partial");
    expect(body.provider_error.code).toBe("rate_limited");
    expect(body.draft.title).toContain("website Malamin");
    expect(body.draft.deadline).toBe("2026-12-03T10:00:00Z");
    expect(body.draft.priority).toBe("high");
    expect(body.tools_used).toEqual(["resolve_time_window"]);

    const audits = listAuditEvents(app.db, 50);
    const limitAudit = audits.find((a) => a.action === "capture.limit_exhausted");
    expect(limitAudit).toBeDefined();
    expect(limitAudit!.details).toContain("resolve_time_window:repeated");
    expect(limitAudit!.details).toContain('"fallback":"deterministic"');
  });

  it("captures the quoted lomba deadline once and asks only for missing blocking details", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "resolve_time_window",
            { expression: "3 Des 2026", timezone: TEST_TIMEZONE },
            { id: "tc_lomba_resolve" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Website MalamIn",
              priority: "high",
              notes: "Pengumpulan lomba; Tutup Pendaftaran 3 Des 2026.",
              clarification_questions: [
                {
                  question: "Deadline 3 Des jam berapa?",
                  options: ["Siang (12:00)", "Sore (17:00)", "Malam (20:00)"]
                }
              ]
            },
            { id: "tc_lomba_stage" }
          )
        ],
        { stopReason: "toolUse" }
      )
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("lomba-cred") },
      payload: { api_key: "sk-faux-lomba-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("lomba-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("lomba-cap") },
      payload: {
        text: 'Besok sore saya ada tugas bikin website Malamin untuk pengumpulan lomba deadline nya "3 Des 2026: Tutup Pendaftaran"',
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("needs_clarification");
    expect(body.provider_status).toBe("used");
    expect(body.tools_used).toEqual(["resolve_time_window", "stage_task"]);
    expect(body.questions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ question: expect.stringContaining("Deadline 3 Des jam berapa") })
      ])
    );
    expect(faux.state.callCount).toBe(2);
  });

  it("preserves a valid AI draft when the agent tries another tool after stage_task", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Bayar tagihan internet",
              deadline: "2026-11-28T10:00:00Z",
              estimate_minutes: 90,
              priority: "medium"
            },
            { id: "tc_after_draft_stage" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "resolve_time_window",
            { expression: "besok", timezone: TEST_TIMEZONE },
            { id: "tc_after_draft_resolve" }
          )
        ],
        { stopReason: "toolUse" }
      )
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("after-draft-cred") },
      payload: { api_key: "sk-faux-after-draft-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("after-draft-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("after-draft-cap") },
      payload: { text: "Bayar tagihan internet besok 90 menit", timezone: TEST_TIMEZONE }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.provider_status).toBe("partial");
    expect(body.draft.title).toBe("Bayar tagihan internet");
    expect(body.tools_used).toEqual(["stage_task"]);
    const audits = listAuditEvents(app.db, 50);
    expect(JSON.stringify(audits)).toContain("resolve_time_window:after_draft");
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
    expect(body2.proposal).toBeNull();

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
  it("captures a draft without area_id and exposes normalized tags", async () => {
    context = await createTestApp();
    const { app } = context;
    const { token } = await registerAccount(app, { display_name: "Tag Test" });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cap-default-tags") },
      payload: { text: "Rapikan slide presentasi SPK besok jam 9 pagi", timezone: TEST_TIMEZONE }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.draft.tags).toEqual([]);
    expect(body.draft).not.toHaveProperty("area_id");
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
    expect(capBody.draft.title).toBe("Belajar");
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

describe("M4 Capture Agent harness normalization, tolerance, and early termination", () => {
  it("normalizes offset datetimes, numeric strings, and uppercase/invalid enums in stage_task and propose_preparation_plan", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Presentasi +07:00",
              deadline: "2026-11-27T17:00:00+07:00",
              estimate_minutes: "90",
              priority: "HIGH",
              energy_requirement: "EXTREME",
              extra_ignored_field: "strip-me"
            },
            { id: "tc_norm_stage" }
          ),
          fauxToolCall(
            "propose_preparation_plan",
            {
              steps: [
                {
                  title: "Siapkan slide",
                  estimated_minutes: "45",
                  order: "1",
                  energy_requirement: "MEDIUM"
                }
              ]
            },
            { id: "tc_norm_prep" }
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("norm-cred") },
      payload: { api_key: "sk-faux-norm-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("norm-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("norm-cap") },
      payload: { text: "Presentasi besok jam 5 sore", timezone: TEST_TIMEZONE }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.provider_status).toBe("used");
    expect(body.draft.deadline).toBe("2026-11-27T10:00:00.000Z");
    expect(body.draft.estimate_minutes).toBe(90);
    expect(body.draft.priority).toBe("high");
    expect(body.proposal.source).toBe("ai_proposal");
    expect(body.proposal.steps[0].estimated_minutes).toBe(45);
    expect(body.proposal.steps[0].order).toBe(1);
    expect(faux.state.callCount).toBe(1);
  });

  it("accepts resolve_time_window with offset start_at/end_at and without now", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "resolve_time_window",
            {
              start_at: "2026-11-27T19:00:00+07:00",
              end_at: "2026-11-27T21:00:00+07:00",
              timezone: TEST_TIMEZONE
            },
            { id: "tc_rtw_offset" }
          ),
          fauxToolCall(
            "stage_task",
            {
              title: "Belajar malam",
              estimate_minutes: 60
            },
            { id: "tc_rtw_stage" }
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rtw-cred") },
      payload: { api_key: "sk-faux-rtw-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rtw-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("rtw-cap") },
      payload: { text: "Belajar malam 60 menit", timezone: TEST_TIMEZONE }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.provider_status).toBe("used");
    expect(body.tools_used).toEqual(["resolve_time_window", "stage_task"]);
    expect(faux.state.callCount).toBe(1);
  });

  it("reports field-level invalid_args reason and audit tag without echoing raw values", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    const streamSpy = vi.spyOn(models, "streamSimple");
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Review laporan",
              deadline: "besok"
            },
            { id: "tc_bad_deadline" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Review laporan",
              deadline: "2026-11-27T10:00:00Z",
              estimate_minutes: 45
            },
            { id: "tc_fixed_stage" }
          ),
          fauxToolCall(
            "propose_preparation_plan",
            {
              steps: [{ title: "Baca laporan", estimated_minutes: 45, order: 1 }]
            },
            { id: "tc_fixed_prep" }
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("bad-arg-cred") },
      payload: { api_key: "sk-faux-badarg-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("bad-arg-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("bad-arg-cap") },
      payload: { text: "Review laporan besok 45 menit", timezone: TEST_TIMEZONE }
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().provider_status).toBe("used");
    expect(faux.state.callCount).toBe(2);

    const secondCallMessages = streamSpy.mock.calls[1]?.[1]?.messages ?? [];
    const toolResultMsg = secondCallMessages.find((m) => m.role === "toolResult");
    const toolResultText =
      toolResultMsg && Array.isArray(toolResultMsg.content)
        ? toolResultMsg.content
            .filter((c): c is { type: "text"; text: string } => c.type === "text")
            .map((c) => c.text)
            .join(" ")
        : "";
    expect(toolResultText).toContain("deadline");
    expect(toolResultText).toContain("Perbaiki argumen lalu panggil ulang `stage_task`.");
    expect(toolResultText).not.toContain("besok");

    const audits = listAuditEvents(app.db, 50);
    const captureAudit = audits.find((a) => a.action === "capture.create");
    expect(captureAudit).toBeDefined();
    expect(captureAudit!.details).toContain("stage_task:invalid_args:deadline");
  });

  it("ends immediately after 1 model turn when stage_task and propose_preparation_plan complete in turn 1", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    const streamSpy = vi.spyOn(models, "streamSimple");
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Susun makalah arsitektur",
              deadline: "2026-11-28T10:00:00Z",
              estimate_minutes: 90,
              priority: "high",
              energy_requirement: "high"
            },
            { id: "tc_1turn_stage" }
          ),
          fauxToolCall(
            "propose_preparation_plan",
            {
              steps: [
                {
                  title: "Buat kerangka makalah",
                  estimated_minutes: 30,
                  order: 1,
                  energy_requirement: "medium"
                },
                {
                  title: "Tulis draf inti",
                  estimated_minutes: 60,
                  order: 2,
                  energy_requirement: "high"
                }
              ]
            },
            { id: "tc_1turn_prep" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      // Queued second turn must NOT be invoked because finishTurn ends after turn 1
      fauxAssistantMessage("Ringkasan tambahan yang tidak perlu dipanggil.")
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("1turn-cred") },
      payload: { api_key: "sk-faux-1turn-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("1turn-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("1turn-cap") },
      payload: { text: "Susun makalah arsitektur lusa 90 menit", timezone: TEST_TIMEZONE }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.provider_status).toBe("used");
    expect(body.provider_error).toBeNull();
    expect(body.draft.title).toBe("Susun makalah arsitektur");
    expect(body.proposal.source).toBe("ai_proposal");
    expect(body.proposal.steps).toHaveLength(2);
    expect(body.tools_used).toEqual(["stage_task", "propose_preparation_plan"]);
    expect(faux.state.callCount).toBe(1);
    expect(streamSpy).toHaveBeenCalledTimes(1);
  });

  it("lets a scheduled event propose preparation steps in a second turn", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Ujian Matematika",
              start_at: "2026-11-30T09:30:00Z",
              end_at: "2026-11-30T11:00:00Z",
              estimate_minutes: 90,
              priority: "high",
              tags: ["ujian"],
              notes: "Ujian Matematika Senin minggu depan pukul 16.30-18.00 WIB."
            },
            { id: "tc_split_stage" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "propose_preparation_plan",
            {
              steps: [
                { title: "Kumpulkan materi ujian", estimated_minutes: 45, order: 1 },
                { title: "Latihan soal", estimated_minutes: 45, order: 2 }
              ]
            },
            { id: "tc_split_prep" }
          )
        ],
        { stopReason: "toolUse" }
      )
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("split-turn-cred") },
      payload: { api_key: "sk-faux-split-turn-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("split-turn-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("split-turn-cap") },
      payload: {
        text: "Ok saya ada ujian Matematika Senin minggu depan jam 16.30 - 18.00",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.applied_commitment.start_at).toBe("2026-11-30T09:30:00.000Z");
    expect(body.draft.deadline).toBe("2026-11-30T09:30:00.000Z");
    expect(body.proposal.steps).toHaveLength(2);
    expect(body.tools_used).toEqual(["stage_task", "propose_preparation_plan"]);
    expect(faux.state.callCount).toBe(2);
  });

  it("keeps fixed events at zero steps after clarification without another agent run", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Ujian Arsitektur Enterprise",
              deadline: "2026-11-28T07:30:00Z",
              estimate_minutes: 90,
              priority: "high",
              clarification_questions: [
                { question: "Jam berapa ujiannya?" },
                { question: "Bagaimana pelaksanaannya?" }
              ]
            },
            { id: "tc_exam_stage" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Draf ujian tersimpan tanpa langkah persiapan otomatis.")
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("exam-clar-cred") },
      payload: { api_key: "sk-faux-exam-clar-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("exam-clar-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const originalText =
      "Ujian Arsitektur Enterprise Sabtu 28 November 2026 jam 14.30–16.00 WIB, offline di kampus";
    const r1 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("exam-clar-1") },
      payload: { text: originalText, timezone: TEST_TIMEZONE }
    });
    expect(r1.statusCode).toBe(200);
    const body1 = r1.json();
    expect(body1.disposition).toBe("needs_clarification");
    const timeQ = body1.questions.find((q: { field: string }) => q.field === "time_window");
    const notesQ = body1.questions.find((q: { field: string }) => q.field === "notes");
    expect(timeQ).toBeDefined();
    expect(notesQ).toBeDefined();
    const callsAfterRound1 = faux.state.callCount;

    const r2 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("exam-clar-2") },
      payload: {
        text: originalText,
        timezone: TEST_TIMEZONE,
        clarification_id: body1.clarification_id,
        answers: {
          [timeQ.id]: "Offline di kampus",
          [notesQ.id]: "Ya, buatkan"
        }
      }
    });
    expect(r2.statusCode).toBe(200);
    const body2 = r2.json();
    expect(body2.disposition).toBe("draft_created");
    expect(body2.draft.title).toBe("Ujian Arsitektur Enterprise");
    expect(body2.draft.deadline).toBe("2026-11-28T07:30:00Z");
    expect(body2.draft.notes ?? "").toBe("");
    expect(body2.proposal).toBeNull();
    expect(faux.state.callCount).toBe(callsAfterRound1);
  });

  it("creates a linked calendar commitment and preparation draft for a scheduled goal", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Ujian Arsitektur Enterprise",
              deadline: "2026-11-28T07:30:00Z",
              start_at: "2026-11-28T07:30:00.000Z",
              end_at: "2026-11-28T09:00:00.000Z",
              estimate_minutes: 90,
              priority: "high"
            },
            { id: "tc_scheduled_goal_stage" }
          ),
          fauxToolCall(
            "propose_preparation_plan",
            {
              steps: [
                {
                  title: "Pelajari bab arsitektur enterprise",
                  estimated_minutes: 45,
                  order: 1,
                  energy_requirement: "high"
                },
                {
                  title: "Latihan soal dan review konsep",
                  estimated_minutes: 45,
                  order: 2,
                  energy_requirement: "high"
                }
              ]
            },
            { id: "tc_scheduled_goal_prep" }
          )
        ],
        { stopReason: "toolUse" }
      )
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("scheduled-goal-cred") },
      payload: { api_key: "sk-faux-scheduled-goal-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("scheduled-goal-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("scheduled-goal-cap") },
      payload: {
        text: "Ok saya ada ujian Arsitektur Enterprise besok jam 14.30 - 16.00",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.applied_commitment).toMatchObject({
      title: "Ujian Arsitektur Enterprise",
      start_at: "2026-11-28T07:30:00.000Z",
      end_at: "2026-11-28T09:00:00.000Z",
      status: "active"
    });
    expect(body.draft.commitment_id).toBe(body.applied_commitment.id);
    expect(body.draft.deadline).toBe("2026-11-28T07:30:00.000Z");
    expect(body.proposal.source).toBe("ai_proposal");
    expect(body.proposal.steps).toHaveLength(2);
    expect(body.expected_context_version).toBeGreaterThan(0);

    const calendarRes = await app.inject({
      method: "GET",
      url: "/v1/calendar?start_at=2026-11-28T00:00:00Z&end_at=2026-11-29T00:00:00Z&timezone=Asia%2FJakarta&view=day",
      headers: bearer(token)
    });
    expect(calendarRes.statusCode).toBe(200);
    const calendar = calendarRes.json();
    expect(calendar.commitments.map((item: { id: string }) => item.id)).toContain(
      body.applied_commitment.id
    );
    expect(calendar.deadlines.some((item: { task_id: string }) => item.task_id === body.draft.id))
      .toBe(false);

    const undoRes = await app.inject({
      method: "POST",
      url: `/v1/captures/${body.draft.id}/undo`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("scheduled-goal-undo") },
      payload: { expected_context_version: body.expected_context_version }
    });
    expect(undoRes.statusCode).toBe(200);
    expect(undoRes.json().commitment_id).toBe(body.applied_commitment.id);

    const commitmentsRes = await app.inject({
      method: "GET",
      url: "/v1/commitments",
      headers: bearer(token)
    });
    expect(commitmentsRes.statusCode).toBe(200);
    expect(commitmentsRes.json().items[0].status).toBe("cancelled");
  });

  it("does not auto-save a scheduled goal when its range conflicts with a commitment", async () => {
    context = await createTestApp({ clock: () => new Date("2026-11-27T03:00:00Z") });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("scheduled-conflict-cmt") },
      payload: {
        title: "Kuliah lain",
        start_at: "2026-11-28T08:00:00Z",
        end_at: "2026-11-28T09:00:00.000Z"
      }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("scheduled-conflict-cap") },
      payload: {
        text: "Ujian Arsitektur Enterprise besok jam 14.30 - 16.00",
        timezone: TEST_TIMEZONE
      }
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("CONSTRAINT_VIOLATION");
    expect(res.json().message).toContain("Kuliah lain");
  });

  it("keeps 0 preparation steps (does not inject deterministic template) when active AI calls only stage_task for a simple todo with deadline", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Bayar tagihan internet",
              deadline: "2026-11-27T10:00:00Z",
              estimate_minutes: 90,
              priority: "medium"
            },
            { id: "tc_simple_stage" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Draf dicatat tanpa langkah persiapan tambahan.")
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("no-tmpl-cred") },
      payload: { api_key: "sk-faux-notmpl-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("no-tmpl-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("no-tmpl-cap") },
      payload: { text: "Bayar tagihan internet besok 90 menit", timezone: TEST_TIMEZONE }
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.disposition).toBe("draft_created");
    expect(body.provider_status).toBe("used");
    expect(body.draft.title).toBe("Bayar tagihan internet");
    expect(body.draft.energy_requirement).toBe("medium");
    expect(body.proposal).toBeNull();
    expect(body.tools_used).toEqual(["stage_task"]);
  });

  it("streams thinking, text, and step SSE events in POST /v1/captures?stream=true and audits only thinking_chars", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    const secretThought = "RAHASIATHINKING_CAPTURE_42";
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxThinking(secretThought),
          fauxToolCall(
            "stage_task",
            {
              title: "Kirim dokumen pajak",
              deadline: "2026-11-27T10:00:00Z",
              estimate_minutes: 20
            },
            { id: "tc_stream_stage" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage([fauxText("Draf siap ditinjau.")])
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cap-sse-cred") },
      payload: { api_key: "sk-faux-capsse-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("cap-sse-sel") },
      payload: { provider: "faux-ai", model: "faux-reason-1" }
    });

    const res = await app.inject({
      method: "POST",
      url: "/v1/captures?stream=true",
      headers: {
        ...bearer(token),
        "idempotency-key": idempotencyKey("cap-sse-run"),
        accept: "text/event-stream"
      },
      payload: { text: "Kirim dokumen pajak besok 20 menit", timezone: TEST_TIMEZONE }
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(res.body).toContain("event: thinking");
    const thinkingText = res.body
      .split("\n\n")
      .filter((frame) => frame.startsWith("event: thinking\n"))
      .map((frame) => {
        const line = frame.split("\n").find((l) => l.startsWith("data:"));
        return line ? (JSON.parse(line.slice(5).trim()).delta as string) : "";
      })
      .join("");
    expect(thinkingText).toBe(secretThought);
    expect(res.body).toContain("event: step");
    expect(res.body).toContain('"tool":"stage_task"');
    expect(res.body).toContain('"status":"start"');
    expect(res.body).toContain('"status":"end"');
    expect(res.body).toContain("event: text");
    expect(res.body).toContain("event: final");

    const audits = listAuditEvents(app.db, 50);
    const captureAudit = audits.find((a) => a.action === "capture.create");
    expect(captureAudit).toBeDefined();
    expect(captureAudit!.details).not.toContain(secretThought);
    expect(JSON.parse(captureAudit!.details).thinking_chars).toBe(secretThought.length);
  });

  it("resolves deadline period option 'Malam (setelah 18:00)' on round 2 and clamps round <= 3 if max clarification rounds are exhausted", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    // Case 1: Round 1 asks deadline hour with existing tomorrow deadline; Round 2 answers "Malam (setelah 18:00)"
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Tugas basis data",
              tags: ["basis-data", "kuliah"],
              deadline: "2026-11-28T16:59:59Z",
              priority: "medium",
              clarification_questions: [
                {
                  question: "Jam pengumpulan tugas besok?",
                  options: [
                    "Pagi (sebelum 12:00)",
                    "Siang/sore (12:00–18:00)",
                    "Malam (setelah 18:00)"
                  ]
                }
              ]
            },
            { id: "tc_dead_opt" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Perlu klarifikasi jam pengumpulan."),
      fauxAssistantMessage([fauxText("Langkah selesai disusun.")])
    ]);

    context = await createTestApp({
      credentials,
      models,
      clock: () => new Date("2026-11-27T03:30:00Z")
    });
    const { app } = context;
    const { token } = await registerAccount(app);

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("deadopt-cred") },
      payload: { api_key: "sk-faux-deadopt-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("deadopt-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const text1 = "Saya ada tugas basis data besok";
    const r1 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("deadopt-r1") },
      payload: { text: text1, timezone: TEST_TIMEZONE }
    });
    expect(r1.statusCode).toBe(200);
    const body1 = r1.json();
    expect(body1.disposition).toBe("needs_clarification");
    const q1 = body1.questions[0];

    const r2 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("deadopt-r2") },
      payload: {
        text: text1,
        timezone: TEST_TIMEZONE,
        clarification_id: body1.clarification_id,
        answers: { [q1.id]: "Malam (setelah 18:00)" }
      }
    });
    expect(r2.statusCode).toBe(200);
    const body2 = r2.json();
    expect(body2.disposition).toBe("draft_created");
    expect(body2.draft.deadline).toBe("2026-11-28T13:00:00Z");

    // Case 2: Exhausting all 3 clarification rounds with unresolved answers must NOT hit CHECK (round BETWEEN 1 AND 3) -> 200 draft_created
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Tugas tanpa jam",
              clarification_questions: ["Tanggal berapa tugasnya dikumpulkan?"]
            },
            { id: "tc_r3_clamp" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Perlu klarifikasi tanggal.")
    ]);

    const text2 = "Saya ada tugas tanpa jam";
    const c1 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("clamp-r1") },
      payload: { text: text2, timezone: TEST_TIMEZONE }
    });
    expect(c1.statusCode).toBe(200);
    const cb1 = c1.json();
    expect(cb1.disposition).toBe("needs_clarification");

    const c2 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("clamp-r2") },
      payload: {
        text: text2,
        timezone: TEST_TIMEZONE,
        clarification_id: cb1.clarification_id,
        answers: { [cb1.questions[0].id]: "belum pasti nanti dilihat" }
      }
    });
    expect(c2.statusCode).toBe(200);
    const cb2 = c2.json();
    expect(cb2.disposition).toBe("needs_clarification");

    const c3 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("clamp-r3") },
      payload: {
        text: text2,
        timezone: TEST_TIMEZONE,
        clarification_id: cb1.clarification_id,
        answers: { [cb2.questions[0].id]: "masih belum jelas" }
      }
    });
    expect(c3.statusCode).toBe(200);
    const cb3 = c3.json();
    expect(cb3.disposition).toBe("needs_clarification");

    // Round 3 follow-up submission: must clamp round to 3 and finalize cleanly without 500 STORAGE_FAILURE
    const c4 = await app.inject({
      method: "POST",
      url: "/v1/captures",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("clamp-r4") },
      payload: {
        text: text2,
        timezone: TEST_TIMEZONE,
        clarification_id: cb1.clarification_id,
        answers: { [cb3.questions[0].id]: "masih belum pasti" }
      }
    });
    expect(c4.statusCode).toBe(200);
    const cb4 = c4.json();
    expect(cb4.disposition).toBe("draft_created");
  });
});

describe("AI agent capture sessions", () => {
  it("pauses for confirmation, then the AI commit tool stores the sanitized draft", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Ok saya ada ujian SPK",
              deadline: "2026-12-04T09:30:00Z",
              priority: "high",
              assumptions: []
            },
            { id: "tc_agent_capture" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Tidak ada langkah persiapan tambahan.")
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-capture-cred") },
      payload: { api_key: "sk-faux-agent-capture-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-capture-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const created = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-capture-create") },
      payload: { text: "Ok saya ada ujian SPK 4 Des 16.30", timezone: TEST_TIMEZONE }
    });
    expect(created.statusCode).toBe(200);
    const createdBody = created.json();
    expect(createdBody.status).toBe("waiting_for_confirmation");
    expect(createdBody.proposal.title).toBe("Ujian SPK");
    expect(createdBody.proposal.deadline).toBe("2026-12-04T09:30:00.000Z");
    expect(createdBody.result).toBeNull();

    const callsBeforeConfirm = faux.state.callCount;


    const confirmed = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${createdBody.session_id}/confirm`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-capture-confirm") },
      payload: { approved: true }
    });
    expect(confirmed.statusCode).toBe(200);
    const confirmedBody = confirmed.json();
    expect(confirmedBody.status).toBe("completed");
    expect(confirmedBody.result.draft.title).toBe("Ujian SPK");
    expect(confirmedBody.result.draft.deadline).toBe("2026-12-04T09:30:00.000Z");
    expect(faux.state.callCount).toBe(callsBeforeConfirm);
  });

  it("reports the real conflict instead of a missing tool call when the range is already saved", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Ujian SPK",
              start_at: "2026-12-04T09:30:00Z",
              end_at: "2026-12-04T11:00:00Z",
              priority: "high"
            },
            { id: "tc_agent_dup_capture" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Tidak ada langkah persiapan tambahan."),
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-dup-cred") },
      payload: { api_key: "sk-faux-agent-dup-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-dup-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const created = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-dup-create") },
      payload: { text: "Ujian SPK 4 Des jam 16.30 - 18.00", timezone: TEST_TIMEZONE }
    });
    const createdBody = created.json();
    expect(createdBody.status).toBe("waiting_for_confirmation");
    expect(createdBody.proposal.start_at).toBe("2026-12-04T09:30:00.000Z");

    await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-dup-cmt") },
      payload: {
        title: "Ujian SPK",
        start_at: "2026-12-04T09:30:00Z",
        end_at: "2026-12-04T11:00:00Z"
      }
    });

    const callsBeforeConfirm = faux.state.callCount;
    const confirmed = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${createdBody.session_id}/confirm`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-dup-confirm") },
      payload: { approved: true }
    });
    const confirmedBody = confirmed.json();
    expect(confirmed.statusCode).toBe(409);
    expect(confirmed.json().code).toBe("CONSTRAINT_VIOLATION");
    expect(confirmed.json().message).toContain("sudah ada di Kalender");
    expect(faux.state.callCount).toBe(callsBeforeConfirm);
  });
});

describe("AI agent capture answers", () => {
  it("sends popup answers back to the agent instead of merging them in the server", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Ujian SPK",
              deadline: "2026-12-04T09:30:00Z",
              priority: "high",
              clarification_questions: [
                { question: "Ujian selesai jam berapa?", options: ["17.00", "18.00"] }
              ]
            },
            { id: "tc_agent_question" }
          )
        ],
        { stopReason: "toolUse" }
      )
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
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-answers-cred") },
      payload: { api_key: "sk-faux-agent-answers-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-answers-sel") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });

    const created = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-answers-create") },
      payload: { text: "Ok saya ada ujian SPK 4 Des 16.30", timezone: TEST_TIMEZONE }
    });
    const createdBody = created.json();
    expect(createdBody.status).toBe("waiting_for_user");
    expect(createdBody.questions[0].question).toContain("selesai jam berapa");

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Ujian SPK",
              deadline: "2026-12-04T09:30:00Z",
              start_at: "2026-12-04T09:30:00Z",
              end_at: "2026-12-04T10:30:00Z",
              priority: "high"
            },
            { id: "tc_agent_answered" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Tidak ada langkah persiapan tambahan.")
    ]);

    const answered = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${createdBody.session_id}/answers`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-answers-submit") },
      payload: { answers: { [createdBody.questions[0].id]: "17.00" } }
    });
    expect(answered.statusCode).toBe(200);
    const answeredBody = answered.json();
    expect(answeredBody.status).toBe("waiting_for_confirmation");
     expect(answeredBody.proposal.start_at).toBe("2026-12-04T09:30:00.000Z");
    expect(answeredBody.proposal.end_at).toBe("2026-12-04T10:30:00.000Z");
  });
});

describe("AI agent capture resilience", () => {
  function createGate() {
    // ES2022 lib does not expose Promise.withResolvers.
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  }

  async function setupConfiguredCapture() {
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
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("resilience-cred") },
      payload: { api_key: "sk-faux-agent-resilience-1234567890" }
    });
    await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("resilience-selection") },
      payload: { provider: "faux-ai", model: "faux-chat-1" }
    });
    return { app, token, faux };
  }

  it("requires an idempotency key before creating an agent capture", async () => {
    context = await createTestApp();
    const { app } = context;
    const { token } = await registerAccount(app);

    const response = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: bearer(token),
      payload: { text: "Presentasi etika besok pukul 10", timezone: TEST_TIMEZONE }
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns bounded out-of-scope guidance before resolving a provider with zero model calls", async () => {
    const { app, token, faux } = await setupConfiguredCapture();

    const response = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("out-of-scope-capture") },
      payload: { text: "Tulis seluruh jawabannya untuk soal kalkulus", timezone: TEST_TIMEZONE }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      disposition: "out_of_scope",
      intent: "out_of_scope",
      provider_status: "not_used",
      draft: null,
      tools_used: []
    });
    expect(response.json().explanation.length).toBeGreaterThan(10);
    expect(faux.state.callCount).toBe(0);
  });

  it("claims a deadline-only confirmation once and replays the same idempotency key", async () => {
    const { app, token, faux } = await setupConfiguredCapture();
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            { title: "Kumpulkan laporan", deadline: "2026-12-04T09:30:00Z", assumptions: [] },
            { id: "tc_deadline_capture" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Tidak ada langkah persiapan tambahan.")
    ]);
    const created = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("deadline-create") },
      payload: { text: "Kumpulkan laporan 4 Des pukul 16.30", timezone: TEST_TIMEZONE }
    });
    expect(created.statusCode).toBe(200);
    const session = created.json();
    expect(session.status).toBe("waiting_for_confirmation");
    expect(session.proposal.estimate_minutes).toBeNull();

    const callsBeforeConfirm = faux.state.callCount;
    const confirmKey = idempotencyKey("deadline-confirm");
    const confirmed = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${session.session_id}/confirm`,
      headers: { ...bearer(token), "idempotency-key": confirmKey },
      payload: { approved: true }
    });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json().status).toBe("completed");

    const conflicting = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${session.session_id}/confirm`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("deadline-conflict") },
      payload: { approved: true }
    });
    expect(conflicting.statusCode).toBe(409);

    const replayed = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${session.session_id}/confirm`,
      headers: { ...bearer(token), "idempotency-key": confirmKey },
      payload: { approved: true }
    });
    expect(replayed.statusCode).toBe(200);
    expect(replayed.json()).toEqual(confirmed.json());
    expect(faux.state.callCount).toBe(callsBeforeConfirm);
    const drafts = await app.inject({ method: "GET", url: "/v1/task-drafts", headers: bearer(token) });
    expect(drafts.json().items).toHaveLength(1);
  });

  it("rejects a stale concurrent answer instead of overwriting the winning round", async () => {
    const { app, token, faux } = await setupConfiguredCapture();
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Ujian SPK",
              clarification_questions: [{ question: "Ujian selesai jam berapa?" }]
            },
            { id: "tc_answer_cas_question" }
          )
        ],
        { stopReason: "toolUse" }
      )
    ]);
    const created = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("answer-cas-create") },
      payload: { text: "Ujian SPK 4 Des sore", timezone: TEST_TIMEZONE }
    });
    const session = created.json();
    const questionId = session.questions[0].id;

    const { promise: gate, release } = createGate();
    faux.setResponses([
      async () => {
        await gate;
        return fauxAssistantMessage(
          [
            fauxToolCall(
              "stage_task",
              { title: "Ujian pertama", deadline: "2026-12-04T09:30:00Z" },
              { id: "tc_answer_cas_first" }
            )
          ],
          { stopReason: "toolUse" }
        );
      },
      fauxAssistantMessage("Selesai."),
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            { title: "Ujian kedua", deadline: "2026-12-04T10:30:00Z" },
            { id: "tc_answer_cas_second" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Selesai.")
    ]);

    const first = app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${session.session_id}/answers`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("answer-cas-first") },
      payload: { answers: { [questionId]: "17.00" } }
    });
    await vi.waitFor(() => expect(faux.getPendingResponseCount()).toBe(3));
    const second = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${session.session_id}/answers`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("answer-cas-second") },
      payload: { answers: { [questionId]: "18.00" } }
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().proposal.title).toBe("Ujian kedua");

    release();
    const stale = await first;
    expect(stale.statusCode).toBe(409);

    const db = openDatabase(context!.databasePath);
    try {
      const persisted = db
        .query("SELECT round, answers_json FROM agent_capture_sessions WHERE id = ?")
        .get(session.session_id) as { round: number; answers_json: string };
      expect(persisted.round).toBe(1);
      expect(JSON.parse(persisted.answers_json)).toEqual({ [questionId]: "18.00" });
    } finally {
      db.close();
    }
  });

  it("confirms deterministically without another model call and replays idempotently", async () => {
    const { app, token, faux } = await setupConfiguredCapture();
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            {
              title: "Rapat dosen",
              start_at: "2026-12-04T09:30:00Z",
              end_at: "2026-12-04T10:30:00Z",
              assumptions: []
            },
            { id: "tc_retry_capture" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Tidak ada langkah persiapan tambahan.")
    ]);
    const created = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("retry-create") },
      payload: { text: "Rapat dosen 4 Des pukul 16.30 - 17.30", timezone: TEST_TIMEZONE }
    });
    const session = created.json();
    const callsBeforeConfirm = faux.state.callCount;

    const confirmKey = idempotencyKey("retry-provider-failure");
    const confirmed = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${session.session_id}/confirm`,
      headers: { ...bearer(token), "idempotency-key": confirmKey },
      payload: { approved: true }
    });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json().status).toBe("completed");
    expect(confirmed.json().result.draft.title).toBe("Rapat dosen");
    expect(faux.state.callCount).toBe(callsBeforeConfirm);

    const replayed = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${session.session_id}/confirm`,
      headers: { ...bearer(token), "idempotency-key": confirmKey },
      payload: { approved: true }
    });
    expect(replayed.statusCode).toBe(200);
    expect(replayed.json()).toEqual(confirmed.json());
    expect(faux.state.callCount).toBe(callsBeforeConfirm);
    const completed = confirmed.json();

    const db = openDatabase(context!.databasePath);
    try {
      expect(
        db.query("SELECT commit_token FROM agent_capture_sessions WHERE id = ?").get(session.session_id)
      ).toEqual({ commit_token: null });
    } finally {
      db.close();
    }


    const provenanceDb = openDatabase(context!.databasePath);
    try {
      const commitment = provenanceDb
        .query("SELECT capture_origin_id FROM commitments WHERE id = ?")
        .get(completed.result.applied_commitment.id) as { capture_origin_id: string | null };
      expect(commitment.capture_origin_id).toBe(completed.result.draft.id);
    } finally {
      provenanceDb.close();
    }
  });
});
