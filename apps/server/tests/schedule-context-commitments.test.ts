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
import {
  DEFAULT_SCHEDULE_HORIZON_DAYS,
  buildContextDigest
} from "../src/ai/context-digest";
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

function createHarness(contextWindow = 32_000): {
  faux: ReturnType<typeof fauxProvider>;
  runtime: AiRuntime;
} {
  const faux = fauxProvider({
    provider: "faux-ai",
    models: [{ id: "faux-chat-1", name: "Faux Chat 1", contextWindow }],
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
      insertCommitment(db, {
        id: "cmt_hari_10",
        accountId,
        title: "Review Materi Hari Ke-10",
        startAt: "2026-12-25T10:00:00+07:00",
        endAt: "2026-12-25T12:00:00+07:00",
        source: "manual",
        createdAt: NOW_ISO,
        blockKind: "fixed"
      });
      insertCommitment(db, {
        id: "cmt_hari_14",
        accountId,
        title: "Latihan Presentasi Hari Ke-14",
        startAt: "2026-12-29T20:00:00+07:00",
        endAt: "2026-12-29T22:00:00+07:00",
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
      expect(context.workspace.commitments).toContainEqual(
        expect.objectContaining({
          id: "cmt_hari_10",
          title: "Review Materi Hari Ke-10",
          start_at: "2026-12-25T03:00:00.000Z",
          end_at: "2026-12-25T05:00:00.000Z"
        })
      );
      expect(context.workspace.commitments).toContainEqual(
        expect.objectContaining({
          id: "cmt_hari_14",
          title: "Latihan Presentasi Hari Ke-14",
          start_at: "2026-12-29T13:00:00.000Z",
          end_at: "2026-12-29T15:00:00.000Z"
        })
      );

      const digest = buildContextDigest({
        now: NOW_ISO,
        timezone: TIMEZONE,
        profile: context.profile,
        commitments: context.workspace.commitments,
        sessions: context.workspace.sessions,
        windowDays: DEFAULT_SCHEDULE_HORIZON_DAYS
      });
      expect(digest.window_days).toBe(14);
      expect(digest.days.map((day) => day.date)).toEqual([
        "2026-12-16",
        "2026-12-17",
        "2026-12-18",
        "2026-12-19",
        "2026-12-20",
        "2026-12-21",
        "2026-12-22",
        "2026-12-23",
        "2026-12-24",
        "2026-12-25",
        "2026-12-26",
        "2026-12-27",
        "2026-12-28",
        "2026-12-29"
      ]);
      expect(digest.text).toContain(
        "2026-12-25 = Jumat"
      );
      expect(digest.text).toContain("2026-12-29 = Selasa");
      const dayTenLine = digest.text
        .split("\n")
        .find((line) => line.startsWith("- Jumat 25 Des 2026 (2026-12-25):"));
      expect(dayTenLine).toContain("10:00–12:00 Review Materi Hari Ke-10");
      expect(dayTenLine).toContain("06:00–10:00");
      expect(dayTenLine).toContain("12:00–22:30");
      expect(dayTenLine).not.toContain("kosong 06:00–22:30");
      const dayFourteenLine = digest.text
        .split("\n")
        .find((line) => line.startsWith("- Selasa 29 Des 2026 (2026-12-29):"));
      expect(dayFourteenLine).toContain("20:00–22:00 Latihan Presentasi Hari Ke-14");
      expect(dayFourteenLine).toContain("06:00–20:00");
      expect(dayFourteenLine).toContain("22:00–22:30");
      expect(dayFourteenLine).not.toContain("kosong 06:00–22:30");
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
        windowDays: DEFAULT_SCHEDULE_HORIZON_DAYS,
        compact: true
      });
      expect(compact.compact).toBe(true);
      expect(compact.days).toHaveLength(14);
      const compactTomorrowLine = compact.text
        .split("\n")
        .find((line) => line.startsWith("- Kamis 17 Des 2026 (2026-12-17):"));
      expect(compactTomorrowLine).toContain("terisi 08:00–16:00 Lomba FIK Got Talent");
      expect(compactTomorrowLine).not.toContain("06:00–22:30");
      const compactDayTenLine = compact.text
        .split("\n")
        .find((line) => line.startsWith("- Jumat 25 Des 2026 (2026-12-25):"));
      expect(compactDayTenLine).toContain("terisi 10:00–12:00 Review Materi Hari Ke-10");
      expect(compactDayTenLine).toContain("kosong 06:00–10:00");
      const compactDayFourteenLine = compact.text
        .split("\n")
        .find((line) => line.startsWith("- Selasa 29 Des 2026 (2026-12-29):"));
      expect(compactDayFourteenLine).toContain(
        "terisi 20:00–22:00 Latihan Presentasi Hari Ke-14"
      );
      expect(compactDayFourteenLine).toContain("kosong 06:00–20:00");
      expect(compactDayFourteenLine).toContain("22:00–22:30");
      expect(compactDayFourteenLine).not.toContain("kosong 06:00–22:30");
      expect(compact.text).toContain("2026-12-29 = Selasa");

      const harness = createHarness();
      const systemTexts: string[] = [];
      harness.faux.setResponses([
        (promptContext) => {
          systemTexts.push(systemTextOf(promptContext));
          return fauxAssistantMessage(
            fauxToolCall("get_schedule_context", {}, { id: "tc_schedule_tomorrow" })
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
      expect(systemTexts[0]).toContain("Peta 14 hari:");
      expect(systemTexts[0]).toContain("2026-12-25 = Jumat");
      expect(systemTexts[0]).toContain("2026-12-29 = Selasa");
      const systemDayTenLine = systemTexts[0]!
        .split("\n")
        .find((line) => line.startsWith("- Jumat 25 Des 2026 (2026-12-25):"));
      expect(systemDayTenLine).toContain("10:00–12:00 Review Materi Hari Ke-10");
      const systemDayFourteenLine = systemTexts[0]!
        .split("\n")
        .find((line) => line.startsWith("- Selasa 29 Des 2026 (2026-12-29):"));
      expect(systemDayFourteenLine).toContain(
        "20:00–22:00 Latihan Presentasi Hari Ke-14"
      );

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
          horizon_days: number;
          horizon_end_date: string;
          scope_note: string;
          commitments: Array<{ title: string }>;
        };
        expect(payload.horizon_days).toBe(14);
        expect(payload.horizon_end_date).toBe("2026-12-29");
        expect(payload.scope_note).toContain("2026-12-29");
        expect(payload.scope_note).toContain("jangan menganggapnya kosong");
        const toolTomorrowLine = payload.digest_text
          .split("\n")
          .find((line) => line.startsWith("- Kamis 17 Des 2026 (2026-12-17):"));
        expect(toolTomorrowLine).toContain("08:00–16:00 Lomba FIK Got Talent");
        expect(toolTomorrowLine).toContain("06:00–08:00");
        expect(toolTomorrowLine).toContain("16:00–22:30");
        expect(toolTomorrowLine).not.toContain("kosong 06:00–22:30");
        const toolDayTenLine = payload.digest_text
          .split("\n")
          .find((line) => line.startsWith("- Jumat 25 Des 2026 (2026-12-25):"));
        expect(toolDayTenLine).toContain("10:00–12:00 Review Materi Hari Ke-10");
        const toolDayFourteenLine = payload.digest_text
          .split("\n")
          .find((line) => line.startsWith("- Selasa 29 Des 2026 (2026-12-29):"));
        expect(toolDayFourteenLine).toContain(
          "20:00–22:00 Latihan Presentasi Hari Ke-14"
        );
        expect(toolDayFourteenLine).toContain("06:00–20:00");
        expect(toolDayFourteenLine).toContain("22:00–22:30");
        expect(toolDayFourteenLine).not.toContain("kosong 06:00–22:30");
        expect(payload.commitments).toContainEqual(
          expect.objectContaining({ title: "Lomba FIK Got Talent" })
        );
        expect(payload.commitments).toContainEqual(
          expect.objectContaining({ title: "Review Materi Hari Ke-10" })
        );
        expect(payload.commitments).toContainEqual(
          expect.objectContaining({ title: "Latihan Presentasi Hari Ke-14" })
        );
      }

      const compactHarness = createHarness(8_000);
      const compactTexts: string[] = [];
      compactHarness.faux.setResponses([
        (promptContext) => {
          compactTexts.push(systemTextOf(promptContext));
          return fauxAssistantMessage("Jadwal 14 hari sudah dicek.");
        }
      ]);
      const compactResult = await runUnifiedTurn({
        ai: compactHarness.runtime,
        model: compactHarness.faux.getModel() as unknown as Model<Api>,
        mode: "chat",
        content: "Apa jadwalku dua minggu ke depan?",
        timezone: TIMEZONE,
        nowIso: NOW_ISO,
        ...(context.profile ? { profile: context.profile } : {}),
        workspace: context.workspace,
        limits: DEFAULT_AGENT_LIMITS,
        sessionId: "ags_schedule_context_compact"
      });
      expect(compactResult.status).toBe("completed");
      expect(compactTexts[0]).toContain("Peta 14 hari:");
      expect(compactTexts[0]).toContain("2026-12-25 = Jumat");
      expect(compactTexts[0]).toContain("2026-12-29 = Selasa");
      const compactHarnessDayTenLine = compactTexts[0]!
        .split("\n")
        .find((line) => line.startsWith("- Jumat 25 Des 2026 (2026-12-25):"));
      expect(compactHarnessDayTenLine).toContain(
        "terisi 10:00–12:00 Review Materi Hari Ke-10"
      );
      const compactHarnessDayFourteenLine = compactTexts[0]!
        .split("\n")
        .find((line) => line.startsWith("- Selasa 29 Des 2026 (2026-12-29):"));
      expect(compactHarnessDayFourteenLine).toContain(
        "terisi 20:00–22:00 Latihan Presentasi Hari Ke-14"
      );
      expect(compactHarnessDayFourteenLine).toContain("kosong 06:00–20:00");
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
