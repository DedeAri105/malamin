import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { insertAssistantMessage } from "../src/repositories/assistant";
import { bearer, idempotencyKey, registerAccount, TEST_TIMEZONE, type TestApp } from "./support";
import { useTestApp } from "./helpers/app";
import { createFauxRuntime } from "./helpers/faux";

const NOW = "2026-12-12T03:00:00Z";
const createTestApp = useTestApp();

let context: TestApp | null = null;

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
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("hf-cred") },
    payload: { api_key: "sk-faux-history-fallback-123456" }
  });
  await app.inject({
    method: "PUT",
    url: "/v1/ai/selection",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("hf-sel") },
    payload: { provider: "faux-ai", model: "faux-chat-1" }
  });
  return { app, token, faux };
}

describe("assistant history fallback", () => {
  it("sends stored assistant_messages as history when messages_json is empty", async () => {
    const { app, token, faux } = await setup();
    const account = app.db.query("SELECT id FROM users LIMIT 1").get() as { id: string };

    const created = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("hf-create") },
      payload: { title: "Sesi Lama" }
    });
    expect(created.statusCode).toBe(201);
    const sessionId = created.json().id as string;

    insertAssistantMessage(app.db, {
      id: "ams_old_user",
      sessionId,
      accountId: account.id,
      role: "user",
      content: "Konteks lama: proyek lomba MalamIn",
      providerStatus: "not_used",
      toolsUsed: [],
      createdAt: "2026-12-01T00:00:00Z"
    });
    insertAssistantMessage(app.db, {
      id: "ams_old_assistant",
      sessionId,
      accountId: account.id,
      role: "assistant",
      content: "Baik, saya ingat MalamIn.",
      providerStatus: "not_used",
      toolsUsed: [],
      createdAt: "2026-12-01T00:00:01Z"
    });
    const stored = app.db
      .query("SELECT messages_json FROM assistant_sessions WHERE id = ?")
      .get(sessionId) as { messages_json: string };
    expect(stored.messages_json).toBe("[]");

    let captured = "";
    faux.setResponses([
      (modelContext) => {
        captured = JSON.stringify(modelContext);
        return fauxAssistantMessage("Baik, saya ingat MalamIn. Apa yang ingin dilanjutkan?");
      }
    ]);

    const sent = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("hf-message") },
      payload: { content: "Lanjutkan", timezone: TEST_TIMEZONE }
    });
    expect(sent.statusCode).toBe(200);
    expect(captured).toContain("Konteks lama: proyek lomba MalamIn");
  });
});
