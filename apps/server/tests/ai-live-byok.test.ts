import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAiRuntime,
  CURATED_AI_PROVIDER_IDS,
  CUSTOM_OPENAI_PROVIDER_ID
} from "../src/ai/catalog";
import { EncryptedCredentialStore } from "../src/ai/credential-store";
import { createEnvMasterKeyProtector } from "../src/ai/env-key-protector";
import { listAuditEvents } from "../src/repositories/platform";
import { bearer, idempotencyKey, registerAccount, TEST_MASTER_KEY } from "./support";
import { useTestApp } from "./helpers/app";
import { createFauxRuntime } from "./helpers/faux";

const openTestApp = useTestApp();

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type FetchCall = { url: string; init?: RequestInit };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function stubFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>
): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : String(input);
      calls.push({ url, init });
      return handler(url, init);
    })
  );
  return calls;
}

function headerValue(init: RequestInit | undefined, name: string): string | undefined {
  const headers = init?.headers;
  if (!headers) return undefined;
  if (Array.isArray(headers)) {
    return headers.find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
  }
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const record = headers as Record<string, string | undefined>;
  return record[name];
}

describe("Curated public AI providers", () => {
  it("exposes only curated API-key providers plus custom-openai, in display order", async () => {
    const { app } = await openTestApp();
    const { token } = await registerAccount(app);

    const providersRes = await app.inject({
      method: "GET",
      url: "/v1/ai/providers",
      headers: bearer(token)
    });
    expect(providersRes.statusCode).toBe(200);
    const providersBody = providersRes.json() as { providers: string[] };
    expect(providersBody.providers).toEqual([
      ...CURATED_AI_PROVIDER_IDS,
      CUSTOM_OPENAI_PROVIDER_ID
    ]);
    expect(providersBody.providers[0]).toBe("opencode-go");
    for (const hidden of [
      "amazon-bedrock",
      "azure",
      "github-copilot",
      "openai-codex",
      "ant-ling",
      "baseten"
    ]) {
      expect(providersBody.providers).not.toContain(hidden);
    }

    const modelsRes = await app.inject({
      method: "GET",
      url: "/v1/ai/models?provider=amazon-bedrock",
      headers: bearer(token)
    });
    expect(modelsRes.statusCode).toBe(404);

    const sentinelKey = "sk-hidden-provider-sentinel-1234567890";
    const putRes = await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/amazon-bedrock",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("hidden-cred") },
      payload: { api_key: sentinelKey }
    });
    expect(putRes.statusCode).toBe(404);
    expect(putRes.body).not.toContain(sentinelKey);
  });
});

describe("Live model lists", () => {
  it("fetches opencode-go models live, merges static metadata, caches, and refreshes on demand", async () => {
    const { app } = await openTestApp();
    const { token } = await registerAccount(app);
    const sentinelKey = "sk-live-opencode-sentinel-1234567890";
    const secondKey = "sk-live-opencode-second-0987654321";

    const calls = stubFetch(() =>
      jsonResponse({
        data: [
          { id: "brand-new-model-x1" },
          { id: "glm-5.3" },
          { id: "deepseek-v4-pro" }
        ]
      })
    );

    const putRes = await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/opencode-go",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("live-cred") },
      payload: { api_key: sentinelKey }
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.body).not.toContain(sentinelKey);

    const first = await app.inject({
      method: "GET",
      url: "/v1/ai/models?provider=opencode-go",
      headers: bearer(token)
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json() as {
      provider: string;
      source?: string;
      fetched_at?: string | null;
      models: Array<{ id: string; reasoning?: boolean; contextWindow: number }>;
    };
    expect(firstBody).toMatchObject({
      provider: "opencode-go",
      source: "live",
      fetched_at: expect.any(String)
    });
    expect(firstBody.models.find((model) => model.id === "brand-new-model-x1")).toMatchObject({
      reasoning: false,
      contextWindow: 0
    });
    // Known ids keep static-catalog reasoning/context metadata.
    expect(firstBody.models.find((model) => model.id === "glm-5.3")).toMatchObject({
      reasoning: true,
      contextWindow: 1_000_000
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://opencode.ai/inference/go/openai/v1/models");
    expect(headerValue(calls[0]?.init, "authorization")).toBe(`Bearer ${sentinelKey}`);
    expect(first.body).not.toContain(sentinelKey);

    const cached = await app.inject({
      method: "GET",
      url: "/v1/ai/models?provider=opencode-go",
      headers: bearer(token)
    });
    expect(cached.statusCode).toBe(200);
    expect(cached.json()).toMatchObject({ source: "live" });
    expect(calls).toHaveLength(1);

    const refreshed = await app.inject({
      method: "GET",
      url: "/v1/ai/models?provider=opencode-go&refresh=true",
      headers: bearer(token)
    });
    expect(refreshed.statusCode).toBe(200);
    expect(calls).toHaveLength(2);

    // Rotating the credential invalidates the cached list.
    const putSecond = await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/opencode-go",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("live-cred-2") },
      payload: { api_key: secondKey }
    });
    expect(putSecond.statusCode).toBe(200);
    expect(putSecond.body).not.toContain(secondKey);

    const afterRotation = await app.inject({
      method: "GET",
      url: "/v1/ai/models?provider=opencode-go",
      headers: bearer(token)
    });
    expect(afterRotation.statusCode).toBe(200);
    expect(calls).toHaveLength(3);
    expect(headerValue(calls[2]?.init, "authorization")).toBe(`Bearer ${secondKey}`);
    expect(afterRotation.body).not.toContain(sentinelKey);
    expect(afterRotation.body).not.toContain(secondKey);
  });

  it("falls back to the static catalog with a warning when the live fetch fails", async () => {
    const { app } = await openTestApp();
    const { token } = await registerAccount(app);
    const sentinelKey = "sk-live-openai-sentinel-1234567890";

    const calls = stubFetch(() => jsonResponse({ error: "unauthorized" }, 401));

    await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/openai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("live-openai-cred") },
      payload: { api_key: sentinelKey }
    });

    const res = await app.inject({
      method: "GET",
      url: "/v1/ai/models?provider=openai",
      headers: bearer(token)
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      source?: string;
      fetched_at?: string | null;
      warning?: string;
      models: Array<{ id: string }>;
    };
    expect(body.source).toBe("fallback");
    expect(body.fetched_at).toBeNull();
    expect(body.warning).toContain("katalog statis");
    expect(body.models.length).toBeGreaterThan(10);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.openai.com/v1/models");
    expect(res.body).not.toContain(sentinelKey);
    expect(body.warning ?? "").not.toContain(sentinelKey);
  });

  it("serves curated static models without fetching when no key is stored", async () => {
    const { app } = await openTestApp();
    const { token } = await registerAccount(app);
    const calls = stubFetch(() => jsonResponse({ data: [{ id: "should-not-be-fetched" }] }));

    const res = await app.inject({
      method: "GET",
      url: "/v1/ai/models?provider=anthropic",
      headers: bearer(token)
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      source?: string;
      warning?: string;
      models: Array<{ id: string }>;
    };
    expect(body.source).toBe("fallback");
    expect(body.warning).toBeTruthy();
    expect(body.models.length).toBeGreaterThan(0);
    expect(body.models.some((model) => model.id === "should-not-be-fetched")).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("filters non-chat models out of the live opencode-go list, keeping chat models", async () => {
    const { app } = await openTestApp();
    const { token } = await registerAccount(app);
    const sentinelKey = "sk-live-filter-sentinel-1234567890";

    const calls = stubFetch(() =>
      jsonResponse({
        data: [
          { id: "qwen3-embedding-8b" },
          { id: "minimax-m4" },
          { id: "whisper-large-v3" },
          { id: "dall-e-3" },
          { id: "glm-5.3" },
          { id: "FLUX.1-schnell" },
          { id: "bge-reranker-v2" },
          { id: "text-embedding-3-small" },
          { id: "stable-diffusion-xl" },
          { id: "omni-moderation-latest" },
          { id: "imagen-4.0" },
          { id: "embed-english-v3.0" },
          { id: "expo-tts-hd" }
        ]
      })
    );

    const putRes = await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/opencode-go",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("live-filter-cred") },
      payload: { api_key: sentinelKey }
    });
    expect(putRes.statusCode).toBe(200);

    const res = await app.inject({
      method: "GET",
      url: "/v1/ai/models?provider=opencode-go",
      headers: bearer(token)
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { source?: string; models: Array<{ id: string }> };
    expect(body.source).toBe("live");
    expect(body.models.map((model) => model.id)).toEqual(["glm-5.3", "minimax-m4"]);
    expect(calls).toHaveLength(1);
    expect(res.body).not.toContain(sentinelKey);
  });

  it("keeps selection null after storing a credential (no forced static default)", async () => {
    const { app } = await openTestApp();
    const { token } = await registerAccount(app);

    const before = await app.inject({
      method: "GET",
      url: "/v1/ai/status",
      headers: bearer(token)
    });
    expect(before.statusCode).toBe(200);
    const beforeBody = before.json() as { selection: unknown };
    expect(beforeBody.selection).toBeNull();

    const putRes = await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/opencode-go",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("no-default-cred") },
      payload: { api_key: "sk-no-default-sentinel-1234567890" }
    });
    expect(putRes.statusCode).toBe(200);

    const after = await app.inject({
      method: "GET",
      url: "/v1/ai/status",
      headers: bearer(token)
    });
    expect(after.statusCode).toBe(200);
    const body = after.json() as {
      selection: unknown;
      providers: Array<{ provider: string; configured: boolean }>;
    };
    expect(body.selection).toBeNull();
    expect(body.providers).toContainEqual(
      expect.objectContaining({ provider: "opencode-go", configured: true })
    );
  });
});

describe("custom-openai (Lokal/Custom)", () => {
  it("fetches models from the stored base_url without an API key and accepts free model selection", async () => {
    const { app } = await openTestApp();
    const { token } = await registerAccount(app);

    const calls = stubFetch(() => jsonResponse({ data: [{ id: "llama-test-custom" }] }));

    const before = await app.inject({
      method: "GET",
      url: "/v1/ai/models?provider=custom-openai",
      headers: bearer(token)
    });
    expect(before.statusCode).toBe(200);
    const beforeBody = before.json() as {
      source?: string;
      warning?: string;
      models: Array<{ id: string }>;
    };
    expect(beforeBody).toMatchObject({ source: "fallback", models: [] });
    expect(beforeBody.warning).toBeTruthy();
    expect(calls).toHaveLength(0);

    const putRes = await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/custom-openai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("custom-cred") },
      payload: { base_url: "http://127.0.0.1:11434/v1/" }
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json()).toEqual({
      provider: "custom-openai",
      type: "api_key",
      configured: true
    });

    const live = await app.inject({
      method: "GET",
      url: "/v1/ai/models?provider=custom-openai",
      headers: bearer(token)
    });
    expect(live.statusCode).toBe(200);
    const liveBody = live.json() as {
      source?: string;
      models: Array<{ id: string; reasoning?: boolean; contextWindow: number }>;
    };
    expect(liveBody.source).toBe("live");
    expect(liveBody.models).toContainEqual(
      expect.objectContaining({ id: "llama-test-custom", reasoning: false, contextWindow: 0 })
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://127.0.0.1:11434/v1/models");
    expect(headerValue(calls[0]?.init, "authorization")).toBeUndefined();

    const selection = await app.inject({
      method: "PUT",
      url: "/v1/ai/selection",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("custom-sel") },
      payload: { provider: "custom-openai", model: "custom-model-xyz-1" }
    });
    expect(selection.statusCode).toBe(200);
    expect(selection.json()).toMatchObject({
      provider: "custom-openai",
      model: "custom-model-xyz-1"
    });

    const status = await app.inject({
      method: "GET",
      url: "/v1/ai/status",
      headers: bearer(token)
    });
    expect(status.statusCode).toBe(200);
    const statusBody = status.json() as {
      providers: Array<Record<string, unknown>>;
    };
    expect(statusBody.providers).toContainEqual(
      expect.objectContaining({
        provider: "custom-openai",
        configured: true,
        verification_status: "untested",
        verified_at: null,
        last_error_category: null,
        last_latency_ms: null
      })
    );
  });

  it("synthesizes custom-openai and curated models from templates in getModel", async () => {
    const { credentialsDir } = await openTestApp();
    const store = new EncryptedCredentialStore(
      credentialsDir,
      createEnvMasterKeyProtector(TEST_MASTER_KEY)
    );
    await store.modify(CUSTOM_OPENAI_PROVIDER_ID, async () => ({
      type: "api_key",
      env: { MALAMIN_BASE_URL: "http://localhost:1234/v1" }
    }));

    const runtime = createAiRuntime({ credentials: store });

    const custom = runtime.getModel(CUSTOM_OPENAI_PROVIDER_ID, "my-local-model");
    expect(custom).toMatchObject({
      id: "my-local-model",
      provider: "custom-openai",
      api: "openai-completions",
      baseUrl: "http://localhost:1234/v1",
      reasoning: false
    });

    const go = runtime.getModel("opencode-go", "brand-new-go-model");
    expect(go).toMatchObject({
      id: "brand-new-go-model",
      provider: "opencode-go",
      api: "openai-completions",
      baseUrl: "https://opencode.ai/inference/go/openai/v1"
    });

    const openai = runtime.getModel("openai", "some-future-openai-model");
    expect(openai).toMatchObject({
      id: "some-future-openai-model",
      provider: "openai",
      api: "openai-responses",
      baseUrl: "https://api.openai.com/v1"
    });
  });
});

describe("Test-connection diagnostics", () => {
  it("classifies auth/model/network failures, budgets tokens by reasoning, and persists verification status", async () => {
    const tempBase = await openTestApp();
    const { credentials, faux, models } = createFauxRuntime(tempBase.credentialsDir);
    const completeSpy = vi.spyOn(models, "completeSimple");
    await tempBase.close();

    const { app } = await openTestApp({ credentials, models });
    const { token } = await registerAccount(app);
    const sentinelKey = "sk-diagnostic-sentinel-1234567890";

    const put = await app.inject({
      method: "PUT",
      url: "/v1/ai/credentials/faux-ai",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("diag-cred") },
      payload: { api_key: sentinelKey }
    });
    expect(put.statusCode).toBe(200);
    expect(put.body).not.toContain(sentinelKey);

    const postTest = (model: string) =>
      app.inject({
        method: "POST",
        url: "/v1/ai/test-connection",
        headers: { ...bearer(token), "idempotency-key": idempotencyKey("diag-test") },
        payload: { provider: "faux-ai", model }
      });

    const statusFor = async () => {
      const res = await app.inject({
        method: "GET",
        url: "/v1/ai/status",
        headers: bearer(token)
      });
      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain(sentinelKey);
      const body = res.json() as { providers: Array<Record<string, unknown>> };
      return body.providers.find((entry) => entry["provider"] === "faux-ai");
    };

    // 401 -> auth (non-reasoning budget: 32 tokens, prompt "Balas OK.")
    faux.setResponses([
      fauxAssistantMessage("denied", {
        stopReason: "error",
        errorMessage: "401 Unauthorized"
      })
    ]);
    const authRes = await postTest("faux-chat-1");
    expect(authRes.statusCode).toBe(200);
    expect(authRes.json()).toMatchObject({
      provider: "faux-ai",
      model: "faux-chat-1",
      status: "auth",
      category: "auth",
      verified: false,
      latency_ms: expect.any(Number)
    });
    expect(authRes.body).not.toContain(sentinelKey);
    expect(authRes.body).not.toContain("401");
    const authCall = completeSpy.mock.calls.at(-1);
    expect(authCall?.[2]?.maxTokens).toBe(32);
    expect(authCall?.[1]?.messages[0]?.content).toBe("Balas OK.");
    expect(await statusFor()).toMatchObject({
      verification_status: "failed",
      last_error_category: "auth",
      verified_at: null,
      last_latency_ms: expect.any(Number)
    });

    // 404 -> model (reasoning budget: 1024 tokens)
    faux.setResponses([
      fauxAssistantMessage("missing", {
        stopReason: "error",
        errorMessage: "404 model not found"
      })
    ]);
    const modelRes = await postTest("faux-reason-1");
    expect(modelRes.statusCode).toBe(200);
    expect(modelRes.json()).toMatchObject({
      status: "model_unavailable",
      category: "model",
      verified: false,
      latency_ms: expect.any(Number)
    });
    expect(completeSpy.mock.calls.at(-1)?.[2]?.maxTokens).toBe(1024);
    expect(await statusFor()).toMatchObject({
      verification_status: "failed",
      last_error_category: "model"
    });

    // Network throw -> network
    faux.setResponses([
      () => {
        throw new Error("fetch failed");
      }
    ]);
    const networkRes = await postTest("faux-chat-1");
    expect(networkRes.statusCode).toBe(200);
    expect(networkRes.json()).toMatchObject({
      status: "timeout",
      category: "network",
      verified: false,
      latency_ms: expect.any(Number)
    });
    expect(await statusFor()).toMatchObject({
      verification_status: "failed",
      last_error_category: "network"
    });

    // Success -> verified
    faux.setResponses([fauxAssistantMessage("OK")]);
    const okRes = await postTest("faux-chat-1");
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toMatchObject({
      status: "connected",
      verified: true,
      latency_ms: expect.any(Number)
    });
    expect(okRes.body).not.toContain(sentinelKey);
    expect(await statusFor()).toMatchObject({
      configured: true,
      verification_status: "verified",
      verified_at: expect.any(String),
      last_error_category: null,
      last_latency_ms: expect.any(Number)
    });

    const audits = listAuditEvents(app.db, 50);
    expect(JSON.stringify(audits)).not.toContain(sentinelKey);
  });
});
