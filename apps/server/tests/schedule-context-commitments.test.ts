import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type Api,
  type Model,
  type TranscriptContext
} from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { DEFAULT_AGENT_LIMITS } from "../src/config";
import type { AiRuntime } from "../src/ai/catalog";
import { buildContextDigest } from "../src/ai/context-digest";
import { runUnifiedTurn } from "../src/ai/unified-harness";
import { openDatabase } from "../src/db";
import { insertUser } from "../src/repositories/accounts";
import { insertAvailability, insertCommitment } from "../src/repositories/routine";
import { buildUnifiedTurnContext } from "../src/routes/agent-capture";

const TIMEZONE = "Asia/Jakarta";
// Rabu, 16 Desember 2026 20:11 WIB (13:11 UTC).
const NOW_ISO = "2026-12-16T13:11:00Z";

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

function createHarness(): { faux: ReturnType<typeof fauxProvider>; runtime: AiRuntime } {
  const faux = fauxProvider({
    provider: "faux-ai",
    models: [{ id: "faux-chat-1", name: "Faux Chat 1", contextWindow: 32_000 }],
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

describe("active commitments in schedule context", () => {
  it("shows tomorrow's fixed commitment in the digest and get_schedule_context instead of a full empty day", async () => {
    const directory = mkdtempSync(join(tmpdir(), "malamin-schedule-context-"));
    const db = openDatabase(join(directory, "test.sqlite"));
    try {
      const accountId = "usr_schedule_context_commitment";
      insertUser(db, {
        id: accountId,
        display_name: "Pengguna Uji Jadwal",
        pin_hash: "x",
        timezone: TIMEZONE,
        onboarding_completed: 1,
        version: 1,
        created_at: NOW_ISO,
        updated_at: NOW_ISO
      });
      insertAvailability(db, {
        id: "avl_schedule_context_commitment",
        account_id: accountId,
        timezone: TIMEZONE,
        sleep_start: "22:30",
        sleep_end: "06:00",
        quiet_hours_start: "22:00",
        quiet_hours_end: "06:00",
        weekly_windows: [],
        focus_start: "08:00",
        focus_end: "17:00",
        preferred_session_minutes: 45,
        preferred_break_minutes: 15,
        version: 1,
        created_at: NOW_ISO,
        updated_at: NOW_ISO
      });
      insertCommitment(db, {
        id: "cmt_lomba_fik",
        accountId,
        title: "Lomba FIK Got Talent",
        startAt: "2026-12-17T08:00:00+07:00",
        endAt: "2026-12-17T16:00:00+07:00",
        source: "manual",
        createdAt: NOW_ISO,
        blockKind: "fixed"
      });

      const context = buildUnifiedTurnContext(db, accountId, NOW_ISO);
      expect(context.workspace.commitments).toContainEqual(
        expect.objectContaining({
          id: "cmt_lomba_fik",
          title: "Lomba FIK Got Talent",
          start_at: "2026-12-17T01:00:00.000Z",
          end_at: "2026-12-17T09:00:00.000Z",
          block_kind: "fixed"
        })
      );

      const digest = buildContextDigest({
        now: NOW_ISO,
        timezone: TIMEZONE,
        profile: context.profile,
        commitments: context.workspace.commitments,
        sessions: context.workspace.sessions,
        windowDays: 7
      });
      expect(digest.local_now).toBe("2026-12-16 20:11");
      expect(digest.day_of_week).toBe("Rabu");
      const tomorrow = digest.days.find((day) => day.date === "2026-12-17");
      expect(tomorrow?.busy).toContainEqual(
        expect.objectContaining({ title: "Lomba FIK Got Talent", kind: "commitment" })
      );
      const tomorrowDigestLine = digest.text
        .split("\n")
        .find((line) => line.startsWith("- Kamis 17 Des 2026 (2026-12-17):"));
      expect(tomorrowDigestLine).toContain("08:00–16:00 Lomba FIK Got Talent");
      expect(tomorrowDigestLine).toContain("06:00–08:00");
      expect(tomorrowDigestLine).toContain("16:00–22:30");
      expect(tomorrowDigestLine).not.toContain("kosong 06:00–22:30");

      const compact = buildContextDigest({
        now: NOW_ISO,
        timezone: TIMEZONE,
        profile: context.profile,
        commitments: context.workspace.commitments,
        sessions: context.workspace.sessions,
        windowDays: 4
      });
      expect(compact.compact).toBe(true);
      const compactTomorrowLine = compact.text
        .split("\n")
        .find((line) => line.startsWith("- Kamis 17 Des 2026 (2026-12-17):"));
      expect(compactTomorrowLine).toContain("terisi 08:00–16:00 Lomba FIK Got Talent");
      expect(compactTomorrowLine).not.toContain("06:00–22:30");

      const harness = createHarness();
      const systemTexts: string[] = [];
      harness.faux.setResponses([
        (promptContext) => {
          systemTexts.push(systemTextOf(promptContext));
          return fauxAssistantMessage(
            fauxToolCall("get_schedule_context", { window_days: 7 }, { id: "tc_schedule_tomorrow" })
          );
        },
        fauxAssistantMessage("Kamis, 17 Des 2026 ada Lomba FIK Got Talent pukul 08.00–16.00.")
      ]);

      const result = await runUnifiedTurn({
        ai: harness.runtime,
        model: harness.faux.getModel() as unknown as Model<Api>,
        mode: "chat",
        content: "Saya ada jadwal apa saja besok?",
        timezone: TIMEZONE,
        nowIso: NOW_ISO,
        ...(context.profile ? { profile: context.profile } : {}),
        workspace: context.workspace,
        limits: DEFAULT_AGENT_LIMITS,
        sessionId: "ags_schedule_context_commitment"
      });

      expect(result.status).toBe("completed");
      if (result.status !== "completed") return;
      const systemTomorrowLine = systemTexts[0]!
        .split("\n")
        .find((line) => line.startsWith("- Kamis 17 Des 2026 (2026-12-17):"));
      expect(systemTomorrowLine).toContain("08:00–16:00 Lomba FIK Got Talent");
      expect(systemTomorrowLine).not.toContain("kosong 06:00–22:30");

      const toolResult = result.messages.find(
        (message) => message.role === "toolResult" && message.toolCallId === "tc_schedule_tomorrow"
      );
      expect(toolResult?.role).toBe("toolResult");
      if (toolResult?.role === "toolResult") {
        const text = toolResult.content
          .map((block) => (block.type === "text" ? block.text : ""))
          .join("");
        const payload = JSON.parse(text) as {
          digest_text: string;
          commitments: Array<{ title: string }>;
        };
        const toolTomorrowLine = payload.digest_text
          .split("\n")
          .find((line) => line.startsWith("- Kamis 17 Des 2026 (2026-12-17):"));
        expect(toolTomorrowLine).toContain("08:00–16:00 Lomba FIK Got Talent");
        expect(toolTomorrowLine).toContain("06:00–08:00");
        expect(toolTomorrowLine).toContain("16:00–22:30");
        expect(toolTomorrowLine).not.toContain("kosong 06:00–22:30");
        expect(payload.commitments).toContainEqual(
          expect.objectContaining({ title: "Lomba FIK Got Talent" })
        );
      }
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
