import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  type FauxProviderHandle,
  type TranscriptContext
} from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import type { Model } from "@earendil-works/pi-ai";
import type { Api } from "@earendil-works/pi-ai";
import { DEFAULT_AGENT_LIMITS } from "../src/config";
import type { AiRuntime } from "../src/ai/catalog";
import {
  MALAMIN_UNIFIED_SKILL,
  buildUnifiedSystemPrompt
} from "../src/ai/skills/malamin-unified.skill";
import {
  createMemoryTurnStore,
  resumeUnifiedTurn,
  runUnifiedTurn,
  type UnifiedResumeInput,
  type UnifiedTurnInput
} from "../src/ai/unified-harness";
import { createSseEmitter } from "../src/http/sse";

const NOW = "2026-12-12T03:00:00Z"; // Sabtu 10.00 WIB
const TIMEZONE = "Asia/Jakarta";

type Harness = {
  faux: FauxProviderHandle;
  runtime: AiRuntime;
  chunks: string[];
  sseText: () => string;
};

function createHarness(): Harness {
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
  const chunks: string[] = [];
  return {
    faux,
    runtime,
    chunks,
    sseText: () => chunks.join("")
  };
}

function turnInput(harness: Harness, overrides: Partial<UnifiedTurnInput> = {}): UnifiedTurnInput {
  return {
    ai: harness.runtime,
    model: harness.faux.getModel() as unknown as Model<Api>,
    mode: "chat",
    content: "Halo",
    timezone: TIMEZONE,
    nowIso: NOW,
    profile: {
      sleep_start: "23:00",
      sleep_end: "06:00",
      focus_start: "08:00",
      focus_end: "17:00",
      preferred_session_minutes: 45
    },
    workspace: { events: [], sessions: [], commitments: [] },
    limits: DEFAULT_AGENT_LIMITS,
    sessionId: "ags_unified_test",
    emit: createSseEmitter({
      write(chunk: string) {
        harness.chunks.push(chunk);
        return true;
      }
    }),
    ...overrides
  };
}

function resumeInput(
  harness: Harness,
  overrides: Partial<UnifiedResumeInput> = {}
): UnifiedResumeInput {
  const { content: _content, history: _history, ...base } = turnInput(harness);
  return { ...base, answer: "Kamis 13.00", ...overrides };
}

describe("unified harness", () => {
  it("auto-applies a free fixed event and emits a receipt with undo", async () => {
    const harness = createHarness();
    harness.faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Kondangan",
          start_at: "2026-12-13T02:00:00Z", // Minggu 09.00 WIB
          end_at: "2026-12-13T04:00:00Z",
          kind: "fixed"
        })
      ),
      fauxAssistantMessage(
        "Kondangan besok 09.00–11.00 sudah masuk jadwal. Bisa dibatalkan lewat tombol Batalkan."
      )
    ]);

    const result = await runUnifiedTurn(
      turnInput(harness, { content: "Besok kondangan jam 9 sampai 11" })
    );

    expect(result.status).toBe("completed");
    expect(result.receipts).toHaveLength(1);
    expect(result.receipts[0]).toMatchObject({ status: "applied", undoable: true });
    expect(result.proposals).toEqual([]);
    expect(result.applied_changes).toHaveLength(1);
    expect(result.applied_changes[0]).toMatchObject({
      action: "added",
      after: { title: "Kondangan", kind: "fixed" }
    });
    expect(result.diagnostics.tools_used).toEqual(["upsert_event"]);
    expect(harness.sseText()).toContain("event: receipt");
    expect(harness.sseText()).not.toContain("event: proposal_preview");
  });

  it("formats auto-applied receipt summary in local time without raw ISO timestamps", async () => {
    const harness = createHarness();
    harness.faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Lomba FIK Got Talent",
          start_at: "2026-12-17T09:30:00Z",
          end_at: "2026-12-17T11:30:00Z",
          kind: "fixed"
        })
      ),
      fauxAssistantMessage("Lomba sudah tercatat.")
    ]);

    const result = await runUnifiedTurn(
      turnInput(harness, {
        timezone: "Asia/Jakarta",
        content: "Kamis 17 Des 2026 jam 16.30–18.30 lomba FIK Got Talent"
      })
    );

    expect(result.status).toBe("completed");
    const summary = result.receipts[0]?.summary ?? "";
    expect(summary).toContain("(Tetap)");
    expect(summary).toContain("Kam, 17 Des 2026, 16.30–18.30 WIB");
    expect(summary).not.toMatch(/2026-12-17T\d{2}:\d{2}/);
  });

  it("formats cross-midnight flexible receipts with both local dates", async () => {
    const harness = createHarness();
    harness.faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Rebutan tiket",
          start_at: "2026-12-17T15:00:00Z",
          end_at: "2026-12-17T18:00:00Z",
          kind: "flexible"
        })
      ),
      fauxAssistantMessage("Tiket sudah dijadwalkan.")
    ]);

    const result = await runUnifiedTurn(
      turnInput(harness, {
        timezone: "Asia/Jakarta",
        content: "Malam ini siapkan tiket sampai lewat tengah malam",
        profile: {
          sleep_start: "02:00",
          sleep_end: "06:00",
          focus_start: "08:00",
          focus_end: "17:00",
          preferred_session_minutes: 45
        }
      })
    );

    expect(result.status).toBe("completed");
    const summary = result.receipts[0]?.summary ?? "";
    expect(summary).toContain("(Fleksibel)");
    expect(summary).toContain("Kam, 17 Des 2026, 22.00 – Jum, 18 Des 2026, 01.00 WIB");
    expect(summary).not.toMatch(/2026-12-17T\d{2}:\d{2}/);
  });

  it("auto-applies a light text edit but requires approval to shift a block", async () => {
    const harness = createHarness();
    harness.faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("manage_schedule", {
          target: "event",
          target_id: "evt_belajar",
          action: "update_details",
          title: "Belajar UAS Basis Data"
        })
      ),
      fauxAssistantMessage(
        fauxToolCall("manage_schedule", {
          target: "event",
          target_id: "evt_belajar",
          action: "shift",
          start_at: "2026-12-12T07:00:00Z",
          end_at: "2026-12-12T08:00:00Z",
          reason: "Pindah ke sore"
        })
      ),
      fauxAssistantMessage("Judul sudah diperbarui; pergeseran jam menunggu persetujuanmu.")
    ]);

    const result = await runUnifiedTurn(
      turnInput(harness, {
        content: "Ganti judul blok belajar jadi Belajar UAS Basis Data, lalu geser ke jam 14.00",
        workspace: {
          events: [
            {
              id: "evt_belajar",
              title: "Belajar",
              start_at: "2026-12-12T05:00:00Z",
              end_at: "2026-12-12T06:00:00Z",
              kind: "flexible"
            }
          ],
          sessions: [],
          commitments: []
        }
      })
    );

    expect(result.status).toBe("completed");
    expect(result.receipts).toHaveLength(1);
    expect(result.receipts[0]).toMatchObject({ status: "applied", undoable: true });
    expect(result.applied_changes[0]).toMatchObject({
      action: "updated",
      after: { title: "Belajar UAS Basis Data" }
    });
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]).toMatchObject({
      kind: "schedule_change",
      action_type: "reschedule_plan",
      requires_approval: true
    });
    expect(result.proposals[0]?.payload).toMatchObject({
      action: "shift",
      after: { start_at: "2026-12-12T07:00:00.000Z", end_at: "2026-12-12T08:00:00.000Z" }
    });
    expect(harness.sseText()).toContain("event: receipt");
    expect(harness.sseText()).toContain("event: proposal_preview");
  });

  it("pauses on ask_user and resumes by injecting the answer into the same tool_result", async () => {
    const harness = createHarness();
    const store = createMemoryTurnStore();
    const resumedContexts: TranscriptContext[] = [];
    harness.faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall(
          "ask_user",
          {
            questions: [
              {
                prompt: "Ujian hari apa dan jam berapa?",
                options: ["Senin 08.00", "Kamis 13.00"],
                allow_custom: true
              }
            ]
          },
          { id: "call_ask_1" }
        )
      ),
      (context) => {
        resumedContexts.push(context);
        return fauxAssistantMessage("Baik, ujian Kamis 13.00 sudah aku catat.");
      }
    ]);

    const first = await runUnifiedTurn(
      turnInput(harness, { content: "Aku ada ujian minggu depan", store })
    );

    expect(first.status).toBe("awaiting_user");
    if (first.status !== "awaiting_user") return;
    expect(first.pending_tool_call_id).toBe("call_ask_1");
    expect(first.questions[0]?.prompt).toContain("Ujian");
    expect(harness.sseText()).toContain("event: ask_user");

    const saved = await store.load();
    expect(saved?.pending_tool_call_id).toBe("call_ask_1");
    expect(
      saved?.messages.some(
        (message) => message.role === "toolResult" && message.toolCallId === "call_ask_1"
      )
    ).toBe(true);

    const second = await resumeUnifiedTurn(resumeInput(harness, { store }));

    expect(second.status).toBe("completed");
    const resumedToolResult = resumedContexts[0]?.messages.find(
      (message) => message.role === "toolResult" && message.toolCallId === "call_ask_1"
    );
    expect(resumedToolResult?.role).toBe("toolResult");
    if (resumedToolResult?.role === "toolResult") {
      expect(resumedToolResult.content).toEqual([{ type: "text", text: "Kamis 13.00" }]);
    }
    expect(await store.load()).toBeNull();
  });

  it("retries a conflicting strategy plan once with suggested free slots, then stages a proposal", async () => {
    const harness = createHarness();
    harness.faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("propose_strategy_plan", {
          anchor_event: {
            title: "Ujian Basis Data",
            start_at: "2026-12-17T02:00:00Z",
            end_at: "2026-12-17T04:00:00Z"
          },
          blocks: [
            {
              title: "Belajar",
              start_at: "2026-12-13T02:30:00Z", // bentrok dengan kuliah 09.00-11.00 WIB
              end_at: "2026-12-13T03:30:00Z",
              reason: "Latihan soal"
            }
          ],
          summary: "Rencana ujian"
        })
      ),
      fauxAssistantMessage(
        fauxToolCall("propose_strategy_plan", {
          anchor_event: {
            title: "Ujian Basis Data",
            start_at: "2026-12-17T02:00:00Z",
            end_at: "2026-12-17T04:00:00Z"
          },
          blocks: [
            {
              title: "Belajar",
              start_at: "2026-12-13T05:00:00Z", // 12.00-13.00 WIB, bebas
              end_at: "2026-12-13T06:00:00Z",
              reason: "Latihan soal di jam fokus siang"
            }
          ],
          summary: "Rencana ujian"
        })
      ),
      fauxAssistantMessage("Rencana ujian sudah disusun dan menunggu persetujuanmu.")
    ]);

    const result = await runUnifiedTurn(
      turnInput(harness, {
        content: "Ujian Basis Data Kamis, tolong susun rencana belajarnya",
        workspace: {
          events: [],
          sessions: [],
          commitments: [
            {
              title: "Kuliah Algoritma",
              start_at: "2026-12-13T02:00:00Z",
              end_at: "2026-12-13T04:00:00Z",
              block_kind: "fixed"
            }
          ]
        }
      })
    );

    expect(result.status).toBe("completed");
    if (result.status !== "completed") return;
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]).toMatchObject({
      kind: "strategy_plan",
      requires_approval: true
    });
    expect(result.proposals[0]?.payload).toMatchObject({
      anchor_event: { kind: "fixed", title: "Ujian Basis Data" }
    });
    expect(result.receipts).toEqual([]);

    const conflictResult = result.messages.find(
      (message) =>
        message.role === "toolResult" && JSON.stringify(message.content).includes("conflicts_detected")
    );
    expect(conflictResult?.role).toBe("toolResult");
    if (conflictResult?.role === "toolResult") {
      const payload = JSON.parse(
        conflictResult.content
          .map((block) => (block.type === "text" ? block.text : ""))
          .join("")
      ) as { suggested_free_slots?: unknown[]; retry_allowed?: boolean };
      expect(payload.retry_allowed).toBe(true);
      expect((payload.suggested_free_slots ?? []).length).toBeGreaterThan(0);
    }
    expect(harness.sseText()).toContain("event: proposal_preview");
  });

  it("stages a strategy proposal titled by payload title with deadline and summary in the payload", async () => {
    const harness = createHarness();
    harness.faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("propose_strategy_plan", {
          title: "Ujian Basis Data",
          deadline: "2026-12-20T16:00:00Z",
          anchor_event: {
            title: "Ujian di Aula Utama",
            start_at: "2026-12-17T02:00:00Z",
            end_at: "2026-12-17T04:00:00Z"
          },
          blocks: [
            {
              title: "Belajar",
              start_at: "2026-12-13T05:00:00Z",
              end_at: "2026-12-13T06:00:00Z",
              reason: "Latihan soal di jam fokus siang"
            }
          ],
          summary: "Rencana belajar bertahap menjelang ujian."
        })
      ),
      fauxAssistantMessage("Rencana ujian sudah disusun dan menunggu persetujuanmu.")
    ]);

    const result = await runUnifiedTurn(
      turnInput(harness, {
        content: "Ujian Basis Data Kamis, tenggat belajarnya 20 Desember pukul 23.00",
        workspace: { events: [], sessions: [], commitments: [] }
      })
    );

    expect(result.status).toBe("completed");
    if (result.status !== "completed") return;
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]?.title).toBe("Ujian Basis Data");
    expect(result.proposals[0]?.payload).toMatchObject({
      title: "Ujian Basis Data",
      summary: "Rencana belajar bertahap menjelang ujian.",
      anchor_event: { kind: "fixed", title: "Ujian di Aula Utama" }
    });
    expect(Date.parse(String(result.proposals[0]?.payload.deadline))).toBe(
      Date.parse("2026-12-20T16:00:00Z")
    );
  });

  it("requires approval instead of auto-applying when an event conflicts with an existing block", async () => {
    const harness = createHarness();
    harness.faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("upsert_event", {
          title: "Draft laporan",
          start_at: "2026-12-12T03:30:00Z", // bentrok dengan rapat 10.00-11.00 WIB
          end_at: "2026-12-12T04:30:00Z",
          kind: "flexible"
        })
      ),
      fauxAssistantMessage("Blok itu bentrok, jadi aku menyiapkan pratinjau untuk kamu setujui.")
    ]);

    const result = await runUnifiedTurn(
      turnInput(harness, {
        content: "Tolong jadwalkan draft laporan jam 10.30 selama satu jam",
        workspace: {
          events: [
            {
              id: "evt_rapat",
              title: "Rapat proyek",
              start_at: "2026-12-12T03:00:00Z",
              end_at: "2026-12-12T04:00:00Z",
              kind: "fixed"
            }
          ],
          sessions: [],
          commitments: []
        }
      })
    );

    expect(result.status).toBe("completed");
    if (result.status !== "completed") return;
    expect(result.receipts).toEqual([]);
    expect(result.applied_changes).toEqual([]);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]?.requires_approval).toBe(true);
    expect(harness.sseText()).toContain("event: proposal_preview");

    const toolResult = result.messages.find((message) => message.role === "toolResult");
    expect(toolResult?.role).toBe("toolResult");
    if (toolResult?.role === "toolResult") {
      const text = toolResult.content.map((block) => (block.type === "text" ? block.text : "")).join("");
      expect(text).toContain("requires_approval");
      expect(text).toContain("suggested_free_slots");
    }
  });

  it("lets the model refuse out-of-scope requests with zero tool calls", async () => {
    const harness = createHarness();
    harness.faux.setResponses([
      fauxAssistantMessage(
        "MalamIn tidak mengerjakan tugas atau mengirim ke LMS. Saya bisa membantu memecah langkah dan menjadwalkannya."
      )
    ]);

    const result = await runUnifiedTurn(
      turnInput(harness, { content: "Kumpulkan tugas ke LMS sekarang" })
    );

    expect(result.status).toBe("completed");
    if (result.status !== "completed") return;
    expect(result.text).toContain("MalamIn");
    expect(result.diagnostics.tools_used).toEqual([]);
    expect(result.receipts).toEqual([]);
    expect(result.proposals).toEqual([]);
    expect(harness.faux.state.callCount).toBe(1);
  });

  it("strips reasoning_details and thinking from follow-up LLM step in a multi-step tool loop", async () => {
    const harness = createHarness();
    const capturedContexts: TranscriptContext[] = [];
    harness.faux.setResponses([
      (context) => {
        capturedContexts.push(JSON.parse(JSON.stringify(context)) as TranscriptContext);
        const response = fauxAssistantMessage([
          fauxThinking("Analisis jadwal dulu"),
          fauxText("Saya cek jadwal dulu."),
          fauxToolCall("get_schedule_context", { window_days: 3 }, { id: "tc_reasoning_step1" })
        ]);
        const thinking = response.content[0] as unknown as Record<string, unknown>;
        thinking.thinkingSignature = "sig-opaque";
        thinking.reasoning_details = [{ type: "reasoning.encrypted", data: "opaque" }];
        const raw = response as unknown as Record<string, unknown>;
        raw.reasoning = "high";
        raw.reasoning_details = [{ type: "reasoning.encrypted", data: "opaque" }];
        raw.thinking = "raw thinking";
        raw.thinkingSignature = "msg-sig";
        return response;
      },
      (context) => {
        capturedContexts.push(JSON.parse(JSON.stringify(context)) as TranscriptContext);
        return fauxAssistantMessage("Jadwal sudah dicek.");
      }
    ]);

    const result = await runUnifiedTurn(
      turnInput(harness, { content: "Cek jadwalku tiga hari ke depan" })
    );

    expect(result.status).toBe("completed");
    expect(capturedContexts).toHaveLength(2);
    const stepTwoMessages = capturedContexts[1]!.messages as unknown as Array<Record<string, unknown>>;
    const stepOneAssistant = stepTwoMessages.find((message) => message.role === "assistant");
    expect(stepOneAssistant).toBeDefined();
    expect(stepOneAssistant).not.toHaveProperty("reasoning");
    expect(stepOneAssistant).not.toHaveProperty("reasoning_details");
    expect(stepOneAssistant).not.toHaveProperty("thinking");
    expect(stepOneAssistant).not.toHaveProperty("thinkingSignature");

    const blocks = stepOneAssistant!.content as Array<Record<string, unknown>>;
    expect(blocks.some((block) => block.type === "thinking" || block.type === "reasoning" || block.type === "redacted_thinking")).toBe(false);
    expect(blocks.find((block) => block.type === "text")).toMatchObject({
      type: "text",
      text: "Saya cek jadwal dulu."
    });
    expect(blocks.find((block) => block.type === "toolCall")).toMatchObject({
      type: "toolCall",
      id: "tc_reasoning_step1",
      name: "get_schedule_context"
    });
    for (const block of blocks) {
      expect(block).not.toHaveProperty("reasoning");
      expect(block).not.toHaveProperty("reasoning_details");
      expect(block).not.toHaveProperty("thinking");
      expect(block).not.toHaveProperty("thinkingSignature");
    }
    const toolResult = stepTwoMessages.find((message) => message.role === "toolResult");
    expect(toolResult).toMatchObject({
      role: "toolResult",
      toolCallId: "tc_reasoning_step1"
    });
  });

  it("logs the actual internal stream error with secrets redacted", async () => {
    const harness = createHarness();
    const logged: Array<{ details: Record<string, unknown>; message?: string }> = [];
    harness.faux.setResponses([
      fauxAssistantMessage("Gagal", {
        stopReason: "error",
        errorMessage:
          "Cannot read properties of undefined (reading 'x') for sk-abcdefghijklmnop"
      })
    ]);

    const result = await runUnifiedTurn(
      turnInput(harness, {
        content: "Halo",
        log: {
          error(details, message) {
            logged.push({ details, ...(message ? { message } : {}) });
          }
        }
      })
    );

    expect(result.status).toBe("failed");
    expect(logged).toHaveLength(1);
    expect(logged[0]?.message).toBe("AI agent internal error");
    expect(logged[0]?.details).toMatchObject({
      session_id: "ags_unified_test",
      mode: "chat",
      error_name: "AgentStreamError"
    });
    expect(String(logged[0]?.details.error_message)).toContain(
      "Cannot read properties of undefined"
    );
    expect(String(logged[0]?.details.error_message)).toContain("[REDACTED]");
    expect(JSON.stringify(logged[0])).not.toContain("sk-abcdefghijklmnop");
  });

  it("keeps non-network invalid_request_error provider errors informative", async () => {
    const harness = createHarness();
    harness.faux.setResponses([
      fauxAssistantMessage("Provider gagal", {
        stopReason: "error",
        errorMessage:
          '400: {"type":"invalid_request_error","message":"messages[2].reasoning_details: invalid Responses continuation"}'
      })
    ]);

    const result = await runUnifiedTurn(turnInput(harness, { content: "Halo" }));

    expect(result.status).toBe("failed");
    if (result.status !== "failed") return;
    expect(result.reason).toBe("provider_unavailable");
    expect(result.errorCode).toBe("provider_error");
    expect(result.errorMessage).toContain("invalid_request_error");
    expect(result.errorMessage).toContain("invalid Responses continuation");
    expect(result.errorMessage).not.toContain("Terjadi kesalahan internal");
  });

  it("does not crash on restored history whose toolCall block lost its name", async () => {
    const harness = createHarness();
    harness.faux.setResponses([fauxAssistantMessage("Baik, jadwalmu sudah kupahami.")]);

    const brokenHistory = [
      { role: "user", content: "Ujian Jumat 13.00–15.00", timestamp: Date.now() },
      {
        role: "assistant",
        content: [{ type: "toolCall", id: "tc_broken", arguments: {} }],
        api: "faux-ai",
        provider: "faux-ai",
        model: "faux-chat-1",
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } },
        stopReason: "toolUse",
        timestamp: Date.now()
      },
      {
        role: "toolResult",
        toolCallId: "tc_broken",
        toolName: "unknown_tool",
        content: [{ type: "text", text: "" }],
        isError: false,
        timestamp: Date.now()
      }
    ] as unknown as UnifiedTurnInput["history"];

    const result = await runUnifiedTurn(
      turnInput(harness, { content: "Lanjut, jadwalkan persiapannya", history: brokenHistory })
    );

    expect(result.status).toBe("completed");
  });
});

describe("unified skill prompt", () => {
  it("carries all six pillars, the five archetypes, and the mode marker", () => {
    const quick = buildUnifiedSystemPrompt("quick");
    expect(MALAMIN_UNIFIED_SKILL.allowlistedTools).toHaveLength(6);
    expect(quick).toContain("MODE: quick");
    for (const heading of [
      "## 1. IDENTITAS & SCOPE",
      "## 2. LIMA ARKETIPE KEGIATAN",
      "## 3. ATURAN `ask_user`",
      "## 4. PEMILIHAN JAM NATURAL",
      "## 5. KEJUJURAN STATUS",
      "## 6. FEW-SHOT"
    ]) {
      expect(quick).toContain(heading);
    }
    expect(quick).toContain("Contoh A");
    expect(quick).toContain("Contoh D");
    expect(quick).toMatch(/nol tool call/i);
    expect(quick).toContain("14 hari ke depan");
    expect(quick).toContain("JANGAN menyimpulkan hari itu kosong");
    expect(buildUnifiedSystemPrompt("chat")).toContain("MODE: chat");
  });
});
