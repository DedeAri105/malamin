import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_AGENT_LIMITS } from "../src/config";
import {
  SSE_HEARTBEAT_FRAME,
  SSE_HEARTBEAT_INTERVAL_MS,
  startSseHeartbeat,
  type SseSink
} from "../src/http/sse";
import {
  bearer,
  idempotencyKey,
  registerAccount,
  TEST_TIMEZONE,
  type TestApp
} from "./support";
import { useTestApp } from "./helpers/app";
import { createFauxRuntime } from "./helpers/faux";

const NOW = "2026-12-12T03:00:00Z";
const TIMEZONE = TEST_TIMEZONE;

let context: TestApp | null = null;
const createTestApp = useTestApp();

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function setup(): Promise<{ app: TestApp["app"]; token: string; faux: ReturnType<typeof createFauxRuntime>["faux"] }> {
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
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("sse-cred") },
    payload: { api_key: "sk-faux-sse-streaming-1234567890" }
  });
  await app.inject({
    method: "PUT",
    url: "/v1/ai/selection",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("sse-sel") },
    payload: { provider: "faux-ai", model: "faux-chat-1" }
  });
  return { app, token, faux };
}

function auth(token: string, key: string) {
  return { ...bearer(token), "idempotency-key": idempotencyKey(key) };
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

async function createAssistantSession(
  app: TestApp["app"],
  token: string,
  key: string
): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/v1/assistant/sessions",
    headers: auth(token, key),
    payload: {}
  });
  expect(response.statusCode).toBe(201);
  return response.json().id as string;
}

describe("SSE heartbeat helper", () => {
  it("writes keep-alive comments on interval and stops cleanly", () => {
    vi.useFakeTimers();
    const chunks: string[] = [];
    const sink: SseSink = {
      write: (chunk) => {
        chunks.push(chunk);
      }
    };

    const stop = startSseHeartbeat(sink, SSE_HEARTBEAT_INTERVAL_MS);
    expect(SSE_HEARTBEAT_FRAME).toBe(": keepalive\n\n");
    expect(chunks).toEqual([]);

    vi.advanceTimersByTime(SSE_HEARTBEAT_INTERVAL_MS);
    expect(chunks).toEqual([": keepalive\n\n"]);
    vi.advanceTimersByTime(SSE_HEARTBEAT_INTERVAL_MS);
    expect(chunks).toHaveLength(2);

    stop();
    vi.advanceTimersByTime(SSE_HEARTBEAT_INTERVAL_MS * 3);
    expect(chunks).toHaveLength(2);
  });

  it("stops itself when the sink is closed", () => {
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(globalThis, "clearInterval");
    const sink: SseSink & { destroyed: boolean } = {
      destroyed: false,
      write: () => true
    };
    startSseHeartbeat(sink, SSE_HEARTBEAT_INTERVAL_MS);

    vi.advanceTimersByTime(SSE_HEARTBEAT_INTERVAL_MS);
    expect(clearSpy).not.toHaveBeenCalled();

    sink.destroyed = true;
    vi.advanceTimersByTime(SSE_HEARTBEAT_INTERVAL_MS);
    expect(clearSpy).toHaveBeenCalledTimes(1);
  });

  it("keeps the default agent timeout long enough for reasoning and multi-tool turns", () => {
    expect(DEFAULT_AGENT_LIMITS.timeoutMs).toBeGreaterThanOrEqual(150_000);
  });
});

describe("SSE streaming routes", () => {
  it("sends anti-buffering headers, an immediate activity event, and cleans up the capture heartbeat", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([fauxAssistantMessage("Baik, siap.")]);
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");

    const response = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions?stream=true",
      headers: auth(token, "sse-capture-stream"),
      payload: { text: "Halo", timezone: TIMEZONE }
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/event-stream; charset=utf-8");
    expect(response.headers["cache-control"]).toBe("no-cache, no-transform");
    expect(response.headers["connection"]).toBe("keep-alive");
    expect(response.headers["x-accel-buffering"]).toBe("no");

    const events = parseSse(response.body);
    expect(events[0]).toMatchObject({
      event: "activity",
      data: { stage: "reading_input", label: "Menghubungi asisten AI..." }
    });
    expect(events.some((event) => event.event === "final")).toBe(true);

    const heartbeatIndex = setIntervalSpy.mock.calls.findIndex(
      (call) => call[1] === SSE_HEARTBEAT_INTERVAL_MS
    );
    expect(heartbeatIndex).toBeGreaterThanOrEqual(0);
    const heartbeatId = setIntervalSpy.mock.results[heartbeatIndex]?.value;
    expect(clearIntervalSpy).toHaveBeenCalledWith(heartbeatId);
  });

  it("sends anti-buffering headers and an immediate activity event on assistant streams", async () => {
    const { app, token, faux } = await setup();
    faux.setResponses([fauxAssistantMessage("Halo juga.")]);
    const sessionId = await createAssistantSession(app, token, "sse-assistant-session");

    const response = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages?stream=true`,
      headers: auth(token, "sse-assistant-stream"),
      payload: { content: "Halo", timezone: TIMEZONE }
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/event-stream; charset=utf-8");
    expect(response.headers["cache-control"]).toBe("no-cache, no-transform");
    expect(response.headers["connection"]).toBe("keep-alive");
    expect(response.headers["x-accel-buffering"]).toBe("no");

    const events = parseSse(response.body);
    expect(events[0]).toMatchObject({
      event: "activity",
      data: { stage: "reading_input", label: "Menghubungi asisten AI..." }
    });
    expect(events.some((event) => event.event === "final")).toBe(true);
  });

  it("clears the heartbeat timer when the client aborts the assistant stream", async () => {
    const { app, token, faux } = await setup();
    const sessionId = await createAssistantSession(app, token, "sse-abort-session");
    const startedGate = Promise.withResolvers<void>();
    const responseGate = Promise.withResolvers<void>();
    faux.setResponses([
      async () => {
        startedGate.resolve();
        await responseGate.promise;
        return fauxAssistantMessage("Jawaban yang terlambat.");
      }
    ]);

    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    const heartbeatCleared = Promise.withResolvers<void>();
    let expectedHeartbeatId: unknown = Symbol("pending-heartbeat");
    const originalClearInterval = globalThis.clearInterval;
    const clearIntervalSpy = vi
      .spyOn(globalThis, "clearInterval")
      .mockImplementation((handle) => {
        originalClearInterval(handle);
        if (handle === expectedHeartbeatId) heartbeatCleared.resolve();
      });
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const controller = new AbortController();
    const request = fetch(
      `${address}/v1/assistant/sessions/${sessionId}/messages?stream=true`,
      {
        method: "POST",
        headers: {
          ...bearer(token),
          "content-type": "application/json",
          "idempotency-key": idempotencyKey("sse-abort-stream")
        },
        body: JSON.stringify({ content: "Halo", timezone: TIMEZONE }),
        signal: controller.signal
      }
    );

    await startedGate.promise;
    const heartbeatIndex = setIntervalSpy.mock.calls.findIndex(
      (call) => call[1] === SSE_HEARTBEAT_INTERVAL_MS
    );
    expect(heartbeatIndex).toBeGreaterThanOrEqual(0);
    const heartbeatId = setIntervalSpy.mock.results[heartbeatIndex]?.value;
    expectedHeartbeatId = heartbeatId;

    controller.abort();
    await request.catch(() => undefined);
    responseGate.resolve();
    await heartbeatCleared.promise;

    expect(clearIntervalSpy).toHaveBeenCalledWith(heartbeatId);
  });
});
