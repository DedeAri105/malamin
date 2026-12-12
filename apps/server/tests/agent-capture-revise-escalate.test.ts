import type { FastifyInstance } from "fastify";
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

async function setup() {
  const base = await createTestApp();
  const { credentials, faux, models } = createFauxRuntime(base.credentialsDir);
  await base.close();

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
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("revise-cred") },
    payload: { api_key: "sk-faux-revise-1234567890" }
  });
  await app.inject({
    method: "PUT",
    url: "/v1/ai/selection",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey("revise-sel") },
    payload: { provider: "faux-ai", model: "faux-chat-1" }
  });

  return { app, token, faux };
}

async function createWaitingSession(
  app: FastifyInstance,
  token: string,
  faux: FauxProviderHandle,
  title: string,
  key: string
) {
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxToolCall(
          "stage_task",
          { title, deadline: "2026-12-04T09:30:00Z", assumptions: [] },
          { id: `tc_${key}` }
        )
      ],
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage("Tidak ada langkah persiapan tambahan.")
  ]);
  const created = await app.inject({
    method: "POST",
    url: "/v1/agent/capture-sessions",
    headers: { ...bearer(token), "idempotency-key": idempotencyKey(`${key}-create`) },
    payload: { text: `${title} 4 Des 16.30`, timezone: TEST_TIMEZONE }
  });
  const body = created.json();
  expect(created.statusCode).toBe(200);
  expect(body.status).toBe("waiting_for_confirmation");
  return body as { session_id: string; proposal: { title: string; deadline: string | null } };
}

describe("agent capture revise and escalate", () => {
  it("revises a waiting proposal with the user instruction", async () => {
    const { app, token, faux } = await setup();
    const session = await createWaitingSession(app, token, faux, "Ujian SPK", "revise");

    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "stage_task",
            { title: "Ujian SPK Revisi", deadline: "2026-12-05T09:30:00Z", assumptions: [] },
            { id: "tc_revise_second" }
          )
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage("Tidak ada langkah persiapan tambahan.")
    ]);

    const revised = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${session.session_id}/revise`,
      headers: { ...bearer(token), "idempotency-key": idempotencyKey("revise-call") },
      payload: { instruction: "Geser ke 5 Desember" }
    });
    expect(revised.statusCode).toBe(200);
    const body = revised.json();
    expect(body.status).toBe("waiting_for_confirmation");
    expect(body.proposal.title).toBe("Ujian SPK Revisi");
    expect(body.proposal.deadline).toBe("2026-12-05T09:30:00.000Z");
  });

  it("escalates a capture session into a chat session carrying the transcript", async () => {
    const { app, token, faux } = await setup();
    const session = await createWaitingSession(app, token, faux, "Ujian SPK", "escalate");

    const escalated = await app.inject({
      method: "POST",
      url: `/v1/agent/capture-sessions/${session.session_id}/escalate`,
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
});
