import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  type FauxProviderHandle,
  type TranscriptContext
} from "@earendil-works/pi-ai";
import type { Api, Model } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import type { PlannerInput } from "@malamin/core";
import { DEFAULT_AGENT_LIMITS, DEFAULT_PLANNER_POLICY } from "../src/config";
import { buildContextDigest } from "../src/ai/context-digest";
import { authorPlanSessions } from "../src/ai/plan-author";
import type { AiRuntime } from "../src/ai/catalog";
import { runUnifiedTurn } from "../src/ai/unified-harness";
import { bearer, idempotencyKey, registerAccount, TEST_TIMEZONE, type TestApp } from "./support";
import { useTestApp } from "./helpers/app";
import { createFauxRuntime } from "./helpers/faux";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../src/db";
import { insertUser } from "../src/repositories/accounts";
import { getAiSelection, upsertAiSelection } from "../src/repositories/ai";
import { insertAvailability } from "../src/repositories/routine";
import { buildUnifiedTurnContext, harnessSelectionFromRow } from "../src/routes/agent-capture";
const NOW = "2026-12-12T03:00:00Z"; // Sabtu 10.00 WIB
const TIMEZONE = TEST_TIMEZONE;

type RecordedStreamOptions = {
  reasoning?: string;
  maxTokens?: number;
  temperature?: number;
};

type RecordedCall = {
  options: RecordedStreamOptions | undefined;
  systemText: string;
};

function systemTextOf(context: TranscriptContext): string {
  const texts: string[] = [];
  for (const message of context.messages) {
    if (message.role !== "system" || !("content" in message)) continue;
    const content: unknown = message.content;
    if (typeof content === "string") {
      texts.push(content);
    } else if (Array.isArray(content)) {
      for (const block of content) {
        if (block && typeof block === "object" && "text" in block) {
          const text: unknown = block.text;
          if (typeof text === "string") texts.push(text);
        }
      }
    }
  }
  return texts.join("\n");
}

/** Faux response step that records the exact stream options reaching the model. */
function recordingStep(calls: RecordedCall[], reply = "Siap, sudah dicatat.") {
  return (context: TranscriptContext, options: unknown) => {
    // Faux boundary: options are produced by the harness streamFn; only the recorded fields are read.
    const recordedOptions = options as RecordedStreamOptions | undefined;
    calls.push({ options: recordedOptions, systemText: systemTextOf(context) });
    return fauxAssistantMessage(reply);
  };
}

function createRecordingRuntime(): { faux: FauxProviderHandle; runtime: AiRuntime } {
  const faux = fauxProvider({
    provider: "faux-ai",
    models: [
      { id: "faux-chat-1", name: "Faux Chat 1", contextWindow: 32_000 },
      { id: "faux-reason-1", name: "Faux Reason 1", reasoning: true, contextWindow: 32_000 }
    ],
    tokensPerSecond: 100_000
  });
  const models = createModels();
  models.setProvider(faux.provider);
  const runtime: AiRuntime = {
    credentials: {} as AiRuntime["credentials"],
    models,
    listProviders: () => ["faux-ai"],
    hasProvider: () => true,
    listModels: () => [],
    getModel: () => faux.getModel(),
    listConfiguredCredentials: async () => [],
    hasConfiguredCredential: async () => true,
    invalidateConfiguredCredential: () => {}
  };
  return { faux, runtime };
}

const openTestApp = useTestApp();

async function setupRoute(): Promise<{ app: TestApp["app"]; token: string; faux: FauxProviderHandle }> {
  const base = await openTestApp();
  const { credentials, faux, models } = createFauxRuntime(base.credentialsDir);
  await base.close();

  const routed = await openTestApp({
    credentials,
    models,
    clock: () => new Date(NOW)
  });
  const { app } = routed;
  const { token } = await registerAccount(app);
  const credential = await app.inject({
    method: "PUT",
    url: "/v1/ai/credentials/faux-ai",
    headers: auth(token, "ro-cred"),
    payload: { api_key: "sk-faux-routine-overrides-1234567890" }
  });
  expect(credential.statusCode).toBe(200);
  return { app, token, faux };
}

function auth(token: string, key: string) {
  return { ...bearer(token), "idempotency-key": idempotencyKey(key) };
}

async function putSelection(
  app: TestApp["app"],
  token: string,
  key: string,
  payload: Record<string, unknown>
): Promise<void> {
  const response = await app.inject({
    method: "PUT",
    url: "/v1/ai/selection",
    headers: auth(token, key),
    payload
  });
  expect(response.statusCode).toBe(200);
}

describe("context digest routine", () => {
  it("renders the actual weekly windows, explicit Off days, break preference, and the Off-day instruction", () => {
    const digest = buildContextDigest({
      now: NOW,
      timezone: TIMEZONE,
      profile: {
        sleep_start: "23:00",
        sleep_end: "06:00",
        focus_start: "08:00",
        focus_end: "17:00",
        preferred_session_minutes: 45,
        preferred_break_minutes: 15,
        weekly_windows: [
          { day: 3, start: "19:00", end: "21:00" },
          { day: 1, start: "19:00", end: "21:00" },
          { day: 1, start: "08:00", end: "10:00" },
          { day: 5, start: "08:00", end: "12:00" }
        ]
      },
      windowDays: 14
    });

    expect(digest.profile.preferred_break_minutes).toBe(15);
    expect(digest.profile.weekly_windows).toEqual([
      { day: 1, start: "08:00", end: "10:00" },
      { day: 1, start: "19:00", end: "21:00" },
      { day: 3, start: "19:00", end: "21:00" },
      { day: 5, start: "08:00", end: "12:00" }
    ]);
    expect(digest.text).toContain("fokus 08:00–17:00");
    expect(digest.text).toContain("sesi 45m");
    expect(digest.text).toContain("istirahat 15m");
    expect(digest.text).toContain("Rutinitas mingguan:");
    expect(digest.text).toContain("- Senin: 08:00–10:00, 19:00–21:00");
    expect(digest.text).toContain("- Selasa: Off");
    expect(digest.text).toContain("- Rabu: 19:00–21:00");
    expect(digest.text).toContain("- Kamis: Off");
    expect(digest.text).toContain("- Jumat: 08:00–12:00");
    expect(digest.text).toContain("- Sabtu: Off");
    expect(digest.text).toContain("- Minggu: Off");
    expect(digest.text).toContain("Hari Off: Selasa, Kamis, Sabtu, Minggu.");
    expect(digest.text).toContain(
      "Hindari menjadwalkan blok belajar/persiapan otomatis di hari Off kecuali pengguna secara eksplisit memintanya di prompt."
    );
  });

  it("keeps the legacy rendering without routine lines when weekly windows are empty", () => {
    const digest = buildContextDigest({
      now: NOW,
      timezone: TIMEZONE,
      profile: {
        sleep_start: "23:00",
        sleep_end: "06:00",
        preferred_break_minutes: 10
      },
      windowDays: 14
    });

    expect(digest.profile.weekly_windows).toEqual([]);
    expect(digest.text).toContain("istirahat 10m");
    expect(digest.text).not.toContain("Rutinitas mingguan:");
    expect(digest.text).not.toContain("Hari Off:");
  });
});

describe("manual overrides reach the model call", () => {
  it("forwards Manual overrides in Quick mode on a reasoning model and drops temperature", async () => {
    const { app, token, faux } = await setupRoute();
    await putSelection(app, token, "ro-sel-quick", {
      provider: "faux-ai",
      model: "faux-reason-1",
      mode: "manual",
      overrides: { thinking_level: "high", max_output_tokens: 8192, temperature: 0.9 }
    });

    const calls: RecordedCall[] = [];
    faux.setResponses([recordingStep(calls)]);

    const response = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: auth(token, "ro-quick"),
      payload: { text: "Halo, tolong catat belajar besok pagi", timezone: TIMEZONE }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().status).toBe("completed");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.options?.reasoning).toBe("high");
    expect(calls[0]?.options?.maxTokens).toBe(8192);
    expect(calls[0]?.options?.temperature).toBeUndefined();
  });

  it("forwards Manual temperature and max tokens in Chat mode on a non-reasoning model", async () => {
    const { app, token, faux } = await setupRoute();
    await putSelection(app, token, "ro-sel-chat", {
      provider: "faux-ai",
      model: "faux-chat-1",
      mode: "manual",
      overrides: { thinking_level: "off", max_output_tokens: 3072, temperature: 0.9 }
    });

    const session = await app.inject({
      method: "POST",
      url: "/v1/assistant/sessions",
      headers: auth(token, "ro-chat-session"),
      payload: {}
    });
    expect(session.statusCode).toBe(201);
    const sessionId = session.json().id as string;

    const calls: RecordedCall[] = [];
    faux.setResponses([recordingStep(calls)]);

    const response = await app.inject({
      method: "POST",
      url: `/v1/assistant/sessions/${sessionId}/messages`,
      headers: auth(token, "ro-chat"),
      payload: { content: "Halo", timezone: TIMEZONE }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().provider_status).toBe("used");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.options?.temperature).toBe(0.9);
    expect(calls[0]?.options?.maxTokens).toBe(3072);
  });

  it("forwards the optional Manual selection in plan author to the model call", async () => {
    const { faux, runtime } = createRecordingRuntime();
    const calls: RecordedCall[] = [];
    faux.setResponses([recordingStep(calls, "Saya tidak mengajukan kandidat jadwal.")]);

    const plannerInput = {
      now: NOW,
      window: { timezone: TIMEZONE, start_at: NOW, end_at: "2026-12-19T03:00:00Z" },
      policy: DEFAULT_PLANNER_POLICY,
      distribution: "auto",
      tasks: [],
      preparation_steps: [],
      commitments: [],
      availability: {
        timezone: TIMEZONE,
        sleep_start: "23:00",
        sleep_end: "06:00",
        weekly_windows: []
      }
    } as unknown as PlannerInput;

    const result = await authorPlanSessions({
      ai: runtime,
      model: faux.getModel("faux-reason-1") as unknown as Model<Api>,
      plannerInput,
      limits: DEFAULT_AGENT_LIMITS,
      provider: "faux-ai",
      sessionId: "pln_manual_overrides_test",
      selection: {
        mode: "manual",
        overrides: { thinking_level: "high", max_output_tokens: 8192, temperature: 0.7 }
      }
    });

    // The faux reply submits no candidate; the recorded stream options are the proof.
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.options?.reasoning).toBe("high");
    expect(calls[0]?.options?.maxTokens).toBe(8192);
    expect(calls[0]?.options?.temperature).toBeUndefined();
  });

  it("defaults Auto chat on a reasoning model to low thinking at the model boundary", async () => {
    const { faux, runtime } = createRecordingRuntime();
    const calls: RecordedCall[] = [];
    faux.setResponses([recordingStep(calls)]);

    const result = await runUnifiedTurn({
      ai: runtime,
      model: faux.getModel("faux-reason-1") as unknown as Model<Api>,
      mode: "chat",
      content: "Halo",
      timezone: TIMEZONE,
      nowIso: NOW,
      workspace: { events: [], sessions: [], commitments: [] },
      limits: DEFAULT_AGENT_LIMITS,
      sessionId: "ags_auto_reasoning_test"
    });

    expect(result.status).toBe("completed");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.options?.reasoning).toBe("low");
    expect(calls[0]?.options?.temperature).toBeUndefined();
  });

  it("sends the stored availability routine and break preference into the Quick system prompt", async () => {
    const { app, token, faux } = await setupRoute();
    await putSelection(app, token, "ro-sel-routine", {
      provider: "faux-ai",
      model: "faux-chat-1",
      mode: "auto"
    });

    const availability = await app.inject({
      method: "PUT",
      url: "/v1/availability",
      headers: auth(token, "ro-availability"),
      payload: {
        timezone: TIMEZONE,
        sleep_start: "23:00",
        sleep_end: "06:00",
        quiet_hours_start: "22:00",
        quiet_hours_end: "06:00",
        weekly_windows: [
          { day: 1, start: "08:00", end: "10:00" },
          { day: 1, start: "19:00", end: "21:00" },
          { day: 3, start: "19:00", end: "21:00" }
        ],
        focus_start: "08:00",
        focus_end: "17:00",
        preferred_session_minutes: 45,
        preferred_break_minutes: 15
      }
    });
    expect(availability.statusCode).toBe(200);

    const calls: RecordedCall[] = [];
    faux.setResponses([recordingStep(calls)]);

    const response = await app.inject({
      method: "POST",
      url: "/v1/agent/capture-sessions",
      headers: auth(token, "ro-routine"),
      payload: { text: "Buatkan rencana belajar minggu ini", timezone: TIMEZONE }
    });

    expect(response.statusCode).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.systemText).toContain("Rutinitas mingguan:");
    expect(calls[0]?.systemText).toContain("- Senin: 08:00–10:00, 19:00–21:00");
    expect(calls[0]?.systemText).toContain("- Rabu: 19:00–21:00");
    expect(calls[0]?.systemText).toContain("Hari Off: Selasa, Kamis, Jumat, Sabtu, Minggu.");
    expect(calls[0]?.systemText).toContain(
      "Hindari menjadwalkan blok belajar/persiapan otomatis di hari Off kecuali pengguna secara eksplisit memintanya di prompt."
    );
    expect(calls[0]?.systemText).toContain("istirahat 15m");
  });
});

describe("route selection/context wiring (db-direct)", () => {
  it("passes the stored Manual selection and weekly routine from repositories into the harness model call", async () => {
    const directory = mkdtempSync(join(tmpdir(), "malamin-routine-overrides-"));
    const db = openDatabase(join(directory, "test.sqlite"));
    try {
      const accountId = "usr_routine_overrides_test";
      insertUser(db, {
        id: accountId,
        display_name: "Pengguna Uji Rutinitas",
        pin_hash: "x",
        timezone: TIMEZONE,
        onboarding_completed: 1,
        version: 1,
        created_at: NOW,
        updated_at: NOW
      });
      upsertAiSelection(db, {
        account_id: accountId,
        provider: "faux-ai",
        model: "faux-reason-1",
        mode: "manual",
        overrides_json: JSON.stringify({
          thinking_level: "high",
          max_output_tokens: 8192,
          temperature: 0.9
        }),
        updated_at: NOW
      });
      insertAvailability(db, {
        id: "avl_routine_overrides_test",
        account_id: accountId,
        timezone: TIMEZONE,
        sleep_start: "23:00",
        sleep_end: "06:00",
        quiet_hours_start: "22:00",
        quiet_hours_end: "06:00",
        weekly_windows: [
          { day: 1, start: "08:00", end: "10:00" },
          { day: 1, start: "19:00", end: "21:00" },
          { day: 3, start: "19:00", end: "21:00" }
        ],
        focus_start: "08:00",
        focus_end: "17:00",
        preferred_session_minutes: 45,
        preferred_break_minutes: 15,
        version: 1,
        created_at: NOW,
        updated_at: NOW
      });

      const selectionRow = getAiSelection(db, accountId);
      expect(selectionRow).not.toBeNull();
      const context = buildUnifiedTurnContext(db, accountId, NOW);
      expect(context.profile?.weekly_windows).toEqual([
        { day: 1, start: "08:00", end: "10:00" },
        { day: 1, start: "19:00", end: "21:00" },
        { day: 3, start: "19:00", end: "21:00" }
      ]);
      expect(context.profile?.preferred_break_minutes).toBe(15);

      const { faux, runtime } = createRecordingRuntime();
      const calls: RecordedCall[] = [];
      faux.setResponses([recordingStep(calls)]);
      const result = await runUnifiedTurn({
        ai: runtime,
        model: faux.getModel("faux-reason-1") as unknown as Model<Api>,
        mode: "quick",
        content: "Buatkan rencana belajar minggu ini",
        timezone: TIMEZONE,
        nowIso: NOW,
        ...(context.profile ? { profile: context.profile } : {}),
        workspace: context.workspace,
        limits: DEFAULT_AGENT_LIMITS,
        sessionId: "ags_db_direct_test",
        selection: harnessSelectionFromRow(selectionRow!)
      });

      expect(result.status).toBe("completed");
      expect(calls).toHaveLength(1);
      expect(calls[0]?.options?.reasoning).toBe("high");
      expect(calls[0]?.options?.maxTokens).toBe(8192);
      expect(calls[0]?.options?.temperature).toBeUndefined();
      expect(calls[0]?.systemText).toContain("- Senin: 08:00–10:00, 19:00–21:00");
      expect(calls[0]?.systemText).toContain("Hari Off: Selasa, Kamis, Jumat, Sabtu, Minggu.");
      expect(calls[0]?.systemText).toContain("istirahat 15m");
    } finally {
      db.close();
      try {
        rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EBUSY")) throw error;
      }
    }
  });
});
