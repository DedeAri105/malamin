import { describe, expect, it } from "vitest";
import { createAgentCaptureSession } from "../src/repositories/agent-capture";
import {
  bearer,
  idempotencyKey,
  registerAccount,
  TEST_TIMEZONE,
  type TestApp
} from "./support";
import { useTestApp } from "./helpers/app";

let context: TestApp | null = null;
const createTestApp = useTestApp();

const PROPOSAL = {
  title: "Ujian SPK",
  tags: ["kuliah"],
  deadline: "2026-12-04T09:30:00.000Z",
  start_at: null,
  end_at: null,
  estimate_minutes: 90,
  priority: "high",
  notes: null,
  assumptions: [],
  steps: [],
  clarification_questions: [],
  provider: {
    provider: "faux-ai",
    model: "faux-chat-1",
    status: "ok",
    error: null,
    tools_used: ["stage_task"],
    blocked_tools: [],
    estimated_cost_usd: null,
    thinking_chars: 0
  }
};

async function setupSession() {
  context = await createTestApp();
  const { app } = context;
  const { token } = await registerAccount(app);
  const account = app.db.query("SELECT id FROM users LIMIT 1").get() as { id: string };
  const row = createAgentCaptureSession(app.db, {
    accountId: account.id,
    status: "waiting_for_confirmation",
    originalText: "Ujian SPK 4 Des 16.30",
    timezone: TEST_TIMEZONE,
    proposal: PROPOSAL,
    createdAt: new Date().toISOString()
  });
  return { app, token, sessionId: row.id };
}

describe("agent capture revise and escalate", () => {
  it("rejects an empty revision instruction", async () => {
    const { app, token, sessionId } = await setupSession();
    const response = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${sessionId}/revise`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("revise-empty") },
      payload: { instruction: "   " }
    });
    expect(response.statusCode).toBe(422);
  });

  it("escalates a capture session into a chat session carrying the transcript", async () => {
    const { app, token, sessionId } = await setupSession();
    const escalated = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${sessionId}/escalate`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("escalate-call") }
    });
    expect(escalated.statusCode).toBe(201);
    const { assistant_session_id: assistantSessionId } = escalated.json();

    const detail = await app.inject({
      method: "GET",
      url: `/v1/assistant/sessions/${assistantSessionId}`,
      headers: bearer(token)
    });
    expect(detail.statusCode).toBe(200);
    const payload = JSON.stringify(detail.json());
    expect(payload).toContain("Ujian SPK 4 Des 16.30");
    expect(payload).toContain("Ujian SPK");
  });
  it("rejects revise after the clarification round limit", async () => {
    const { app, token, sessionId } = await setupSession();
    app.db.query("UPDATE agent_capture_sessions SET round = 3 WHERE id = ?").run(sessionId);

    const response = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${sessionId}/revise`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("revise-limit") },
      payload: { instruction: "Ubah judul" }
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("CONSTRAINT_VIOLATION");
  });
});
