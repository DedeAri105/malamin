import {
  fauxAssistantMessage,
  fauxText,
  fauxThinking,
  fauxToolCall
} from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "vitest";
import { classifyProviderError, sanitizeAgentMessages } from "../src/ai/agent-helpers";
import { createAiRuntime } from "../src/ai/catalog";
import { EncryptedCredentialStore } from "../src/ai/credential-store";
import { createEnvMasterKeyProtector } from "../src/ai/env-key-protector";
import { openDatabase } from "../src/db";
import { listAuditEvents } from "../src/repositories/platform";
import {
  bearer,
  idempotencyKey,
  registerAccount,
  TEST_MASTER_KEY,
  TEST_TIMEZONE,
  type TestApp
} from "./support";
import { useTestApp } from "./helpers/app";
import { createFauxRuntime } from "./helpers/faux";

let context: TestApp | null = null;
const createTestApp = useTestApp();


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
    expect(providersBody.providers).toContain("opencode-go");
    expect(providersBody.providers).toContain("openai");
    expect(providersBody.providers).toContain("anthropic");
    expect(providersBody.providers).toContain("google");
    expect(providersBody.providers).toContain("openrouter");
    expect(providersBody.providers).toContain("groq");
    expect(providersBody.providers).toContain("deepseek");
    expect(providersBody.providers).toContain("mistral");
    expect(providersBody.providers).toContain("xai");
    expect(providersBody.providers).toContain("custom-openai");
    expect(providersBody.providers).not.toContain("amazon-bedrock");
    expect(providersBody.providers).not.toContain("azure");
    expect(providersBody.providers).not.toContain("github-copilot");
    expect(providersBody.providers).not.toContain("openai-codex");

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

  it("caches credential presence per provider and re-reads after invalidation", async () => {
    context = await createTestApp();
    const credentials = new EncryptedCredentialStore(
      context.credentialsDir,
      createEnvMasterKeyProtector(TEST_MASTER_KEY)
    );
    await credentials.modify("openai", async () => ({
      type: "api_key",
      key: "sk-cache-test"
    }));
    const readSpy = vi.spyOn(credentials, "read");
    const runtime = createAiRuntime({ credentials });
    readSpy.mockClear();

    expect(await runtime.hasConfiguredCredential("openai")).toBe(true);
    expect(await runtime.hasConfiguredCredential("openai")).toBe(true);
    expect(readSpy).toHaveBeenCalledTimes(1);

    runtime.invalidateConfiguredCredential("openai");
    expect(await runtime.hasConfiguredCredential("openai")).toBe(true);
    expect(readSpy).toHaveBeenCalledTimes(2);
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

  it("classifies local runtime TypeErrors as internal_error, never provider review", () => {
    expect(
      classifyProviderError("undefined is not an object (evaluating 'block.name.length')")
    ).toBe("internal_error");
    expect(classifyProviderError("Cannot read properties of undefined (reading 'id')")).toBe(
      "internal_error"
    );
    expect(classifyProviderError("x is not a function")).toBe("internal_error");
  });

  it("drops toolCall blocks that lost their name/id together with orphan toolResults", () => {
    const repaired = sanitizeAgentMessages([
      {
        role: "assistant",
        content: [
          { type: "toolCall", id: "tc_ok", name: "upsert_event", arguments: { title: "X" } },
          { type: "toolCall", id: "tc_broken", arguments: {} },
          { type: "toolCall", name: "resolve_time", arguments: {} },
          { type: "text" }
        ]
      },
      {
        role: "toolResult",
        toolCallId: "tc_ok",
        toolName: "upsert_event",
        content: [{ type: "text", text: "ok" }],
        isError: false
      },
      {
        role: "toolResult",
        toolCallId: "tc_broken",
        toolName: "upsert_event",
        content: [{ type: "text", text: "orphan" }],
        isError: false
      },
      { role: "user", content: "halo" },
      "bukan pesan",
      { content: [{ type: "text", text: "tanpa role" }] }
    ]) as unknown as Array<Record<string, unknown>>;

    // assistant (2 blok bertahan) + toolResult valid + user; orphan & rusak dibuang
    expect(repaired).toHaveLength(3);
    const blocks = repaired[0]!.content as Array<Record<string, unknown>>;
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ type: "toolCall", name: "upsert_event", id: "tc_ok" });
    expect(blocks[1]).toMatchObject({ type: "text", text: "" });
    expect(repaired[1]).toMatchObject({ role: "toolResult", toolCallId: "tc_ok" });
    expect(repaired[2]).toMatchObject({ role: "user", content: "halo" });
  });

  it("strips historical thinking/reasoning blocks and reasoning metadata while preserving text and toolCall", () => {
    const repaired = sanitizeAgentMessages([
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "rahasia", thinkingSignature: "sig-1", signature: "x" },
          { type: "reasoning", text: "reasoning block" },
          { type: "redacted_thinking", data: "opaque" },
          {
            type: "text",
            text: "Saya cek jadwalmu.",
            reasoning_details: [{ type: "reasoning.encrypted", data: "enc" }],
            thinkingSignature: "legacy-sig"
          },
          {
            type: "toolCall",
            id: "tc_history_ok",
            name: "get_schedule_context",
            arguments: { window_days: 7 },
            thinking: "legacy-block-thinking",
            reasoning_details: [{ type: "reasoning.text", text: "trace" }]
          }
        ],
        reasoning: "level trace",
        reasoning_details: [{ type: "reasoning.summary", summary: "old" }],
        thinking: "old thinking",
        thinkingSignature: "msg-sig"
      },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "hanya reasoning" },
          { type: "redacted_thinking", data: "opaque-only" }
        ],
        reasoning_details: [{ type: "reasoning.encrypted", data: "only" }]
      },
      {
        role: "assistant",
        content: "Balasan teks lama",
        reasoning_details: [{ type: "reasoning.text", text: "old" }],
        thinking: "old"
      },
      {
        role: "user",
        content: "Halo",
        reasoning_details: [{ type: "reasoning.text", text: "user noise" }]
      }
    ]) as unknown as Array<Record<string, unknown>>;

    expect(repaired).toHaveLength(3);
    const assistant = repaired[0]!;
    expect(assistant).not.toHaveProperty("reasoning");
    expect(assistant).not.toHaveProperty("reasoning_details");
    expect(assistant).not.toHaveProperty("thinking");
    expect(assistant).not.toHaveProperty("thinkingSignature");
    const blocks = assistant.content as Array<Record<string, unknown>>;
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({ type: "text", text: "Saya cek jadwalmu." });
    expect(blocks[1]).toEqual({
      type: "toolCall",
      id: "tc_history_ok",
      name: "get_schedule_context",
      arguments: { window_days: 7 }
    });
    for (const block of blocks) {
      expect(block).not.toHaveProperty("reasoning");
      expect(block).not.toHaveProperty("reasoning_details");
      expect(block).not.toHaveProperty("thinking");
      expect(block).not.toHaveProperty("thinkingSignature");
    }
    expect(repaired[1]).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "Balasan teks lama" }]
    });
    expect(repaired[2]).toEqual({ role: "user", content: "Halo" });
  });

  it("normalizes legacy assistant string content and incomplete toolResult fields", () => {
    const repaired = sanitizeAgentMessages([
      { role: "assistant", content: "Balasan teks lama" },
      { role: "assistant", content: "   " },
      {
        role: "assistant",
        content: [{ type: "toolCall", id: "tc_bad", arguments: {} }]
      },
      { role: "toolResult", toolCallId: "tc_bad" },
      {
        role: "assistant",
        content: [{ type: "toolCall", id: "tc_ok", name: "resolve_time", arguments: {} }]
      },
      {
        role: "toolResult",
        toolCallId: "tc_ok",
        content: "ok",
        reasoning_details: [{ type: "reasoning.text", text: "trace" }]
      }
    ]) as unknown as Array<Record<string, unknown>>;

    expect(repaired).toHaveLength(3);
    expect(repaired[0]).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "Balasan teks lama" }]
    });
    expect(repaired[1]).toEqual({
      role: "assistant",
      content: [
        { type: "toolCall", id: "tc_ok", name: "resolve_time", arguments: {} }
      ]
    });
    expect(repaired[2]).toEqual({
      role: "toolResult",
      toolCallId: "tc_ok",
      toolName: "resolve_time",
      content: [{ type: "text", text: "ok" }],
      isError: false
    });
    expect(repaired[2]).not.toHaveProperty("reasoning_details");
  });
});

describe("AI agent capture sessions", () => {
  it("pauses for confirmation on a strategy plan, then applies it deterministically", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("propose_strategy_plan", {
          anchor_event: {
            title: "Ujian SPK",
            start_at: "2026-12-04T09:30:00Z",
            end_at: "2026-12-04T11:00:00Z"
          },
          blocks: [
            {
              title: "Belajar SPK",
              start_at: "2026-12-03T05:00:00Z",
              end_at: "2026-12-03T06:00:00Z",
              reason: "Latihan soal"
            }
          ],
          summary: "Rencana Ujian SPK"
        })
      ),
      fauxAssistantMessage("Rencana menunggu persetujuan.")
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
      payload: { text: "Ujian SPK 4 Des 16.30", timezone: TEST_TIMEZONE }
    });
    expect(created.statusCode).toBe(200);
    const createdBody = created.json();
    expect(createdBody.status).toBe("waiting_for_confirmation");
    expect(createdBody.proposal.unified.proposals[0].kind).toBe("strategy_plan");
    expect(createdBody.result.receipts).toEqual([]);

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
    expect(confirmedBody.result.receipt.status).toBe("applied");
    expect(faux.state.callCount).toBe(callsBeforeConfirm);

    const db = openDatabase(context!.databasePath);
    try {
      expect(
        db.query("SELECT status FROM tasks LIMIT 1").get()
      ).toMatchObject({ status: "scheduled" });
      expect(
        db.query("SELECT COUNT(*) AS count FROM plan_revisions WHERE status = 'active'").get()
      ).toEqual({ count: 1 });
    } finally {
      db.close();
    }
  });

  it("keeps a conflicting event proposal pending instead of inventing a missing tool call", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Ujian SPK ulang",
          start_at: "2026-12-04T09:30:00Z",
          end_at: "2026-12-04T11:00:00Z",
          kind: "flexible"
        })
      ),
      fauxAssistantMessage("Blok itu bentrok, jadi aku menyiapkan pratinjau untuk kamu setujui.")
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
    const existing = await app.inject({
      method: "POST",
      url: "/v1/commitments",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-dup-cmt") },
      payload: {
        title: "Ujian SPK",
        start_at: "2026-12-04T09:30:00Z",
        end_at: "2026-12-04T11:00:00Z"
      }
    });
    expect(existing.statusCode).toBe(201);

    const created = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-dup-create") },
      payload: { text: "Ujian SPK 4 Des jam 16.30 - 18.00", timezone: TEST_TIMEZONE }
    });
    const createdBody = created.json();
    expect(createdBody.status).toBe("waiting_for_confirmation");
    expect(createdBody.proposal.start_at).toBe("2026-12-04T09:30:00.000Z");

    const callsBeforeConfirm = faux.state.callCount;
    const confirmed = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${createdBody.session_id}/confirm`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-dup-confirm") },
      payload: { approved: true }
    });
    expect(confirmed.statusCode).toBe(200);
    const confirmedBody = confirmed.json();
    expect(confirmedBody.status).toBe("waiting_for_confirmation");
    expect(confirmedBody.result.receipt.status).toBe("pending");
    expect(confirmedBody.result.receipt.pending_proposals).toHaveLength(1);
    expect(faux.state.callCount).toBe(callsBeforeConfirm);
  });
});

describe("AI agent capture answers", () => {
  it("sends ask_user answers back through the pending tool result", async () => {
    const tempBase = await createTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    await tempBase.close();

    faux.setResponses([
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
          { id: "tc_agent_question" }
        )
      ),
      fauxAssistantMessage("Baik, ujian 17.00 sudah dicatat.")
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

    const answered = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${createdBody.session_id}/answers`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("agent-answers-submit") },
      payload: { answers: { [createdBody.questions[0].id]: "17.00" } }
    });
    expect(answered.statusCode).toBe(200);
    const answeredBody = answered.json();
    expect(answeredBody.status).toBe("completed");
    expect(answeredBody.result.text).toContain("17.00");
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

  it("lets the unified model refuse out-of-scope prompts with zero tool calls", async () => {
    const { app, token, faux } = await setupConfiguredCapture();
    faux.setResponses([
      fauxAssistantMessage(
        "MalamIn tidak mengerjakan soal. Aku bisa membantu menjadwalkan belajarnya."
      )
    ]);

    const response = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("out-of-scope-capture") },
      payload: { text: "Tulis seluruh jawabannya untuk soal kalkulus", timezone: TEST_TIMEZONE }
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe("completed");
    expect(body.result.receipts).toEqual([]);
    expect(body.result.applied_changes).toEqual([]);
    expect(faux.state.callCount).toBe(1);
  });

  it("applies a pending strategy once and replays the same idempotency key", async () => {
    const { app, token, faux } = await setupConfiguredCapture();
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("propose_strategy_plan", {
          anchor_event: {
            title: "Kumpulkan laporan",
            start_at: "2026-12-04T09:30:00Z",
            end_at: "2026-12-04T10:30:00Z"
          },
          blocks: [
            {
              title: "Draft laporan",
              start_at: "2026-12-03T05:00:00Z",
              end_at: "2026-12-03T06:00:00Z",
              reason: "Persiapan sebelum tenggat"
            }
          ],
          summary: "Rencana Kumpulkan Laporan"
        })
      ),
      fauxAssistantMessage("Rencana menunggu persetujuan.")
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
    expect(confirmed.json().result.receipt.status).toBe("applied");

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
    const db = openDatabase(context!.databasePath);
    try {
      expect(db.query("SELECT COUNT(*) AS count FROM tasks").get()).toEqual({ count: 1 });
    } finally {
      db.close();
    }
  });

  it("rejects a stale concurrent answer instead of overwriting the winning round", async () => {
    const { app, token, faux } = await setupConfiguredCapture();
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall(
          "ask_user",
          {
            questions: [{ prompt: "Ujian selesai jam berapa?", allow_custom: true }]
          },
          { id: "tc_answer_cas_question" }
        )
      )
    ]);
    const created = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("answer-cas-create") },
      payload: { text: "Ujian SPK 4 Des sore", timezone: TEST_TIMEZONE }
    });
    const session = created.json();
    const questionId = session.questions[0].id as string;

    const { promise: gate, release } = createGate();
    faux.setResponses([
      async () => {
        await gate;
        return fauxAssistantMessage("Jawaban pertama selesai.");
      },
      fauxAssistantMessage("Jawaban kedua selesai.")
    ]);

    const first = app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${session.session_id}/answers`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("answer-cas-first") },
      payload: { answers: { [questionId]: "17.00" } }
    });
    await vi.waitFor(() => expect(faux.getPendingResponseCount()).toBe(1));
    const second = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${session.session_id}/answers`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("answer-cas-second") },
      payload: { answers: { [questionId]: "18.00" } }
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().status).toBe("completed");

    release();
    const stale = await first;
    expect(stale.statusCode).toBe(409);

    const db = openDatabase(context!.databasePath);
    try {
      const persisted = db
        .query(
          "SELECT round, answers_json, pending_tool_call_id FROM agent_capture_sessions WHERE id = ?"
        )
        .get(session.session_id) as {
        round: number;
        answers_json: string;
        pending_tool_call_id: string | null;
      };
      expect(persisted.round).toBe(1);
      expect(JSON.parse(persisted.answers_json)).toEqual({ [questionId]: "18.00" });
      expect(persisted.pending_tool_call_id).toBeNull();
    } finally {
      db.close();
    }
  });

  it("confirms deterministically without another model call and replays idempotently", async () => {
    const { app, token, faux } = await setupConfiguredCapture();
    faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("propose_strategy_plan", {
          anchor_event: {
            title: "Rapat dosen",
            start_at: "2026-12-04T09:30:00Z",
            end_at: "2026-12-04T10:30:00Z"
          },
          blocks: [
            {
              title: "Persiapan rapat",
              start_at: "2026-12-03T02:00:00Z",
              end_at: "2026-12-03T03:00:00Z",
              reason: "Susun materi"
            }
          ],
          summary: "Rencana Rapat Dosen"
        })
      ),
      fauxAssistantMessage("Rencana menunggu persetujuan.")
    ]);
    const created = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("retry-create") },
      payload: { text: "Rapat dosen 4 Des pukul 16.30 - 17.30", timezone: TEST_TIMEZONE }
    });
    const session = created.json();
    expect(session.status).toBe("waiting_for_confirmation");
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
    expect(confirmed.json().result.receipt.status).toBe("applied");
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

    const db = openDatabase(context!.databasePath);
    try {
      expect(
        db
          .query("SELECT commit_token FROM agent_capture_sessions WHERE id = ?")
          .get(session.session_id)
      ).toEqual({ commit_token: null });
      expect(db.query("SELECT COUNT(*) AS count FROM tasks").get()).toEqual({ count: 1 });
      expect(
        db.query("SELECT COUNT(*) AS count FROM plan_revisions WHERE status = 'active'").get()
      ).toEqual({ count: 1 });
    } finally {
      db.close();
    }
  });
});
