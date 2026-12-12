import { describe, expect, it } from "vitest";
import {
  aiModelInfoSchema,
  aiParameterOverridesSchema,
  aiSelectionModeSchema,
  aiSelectionSchema,
  assistantProposalSchema,
  assistantStreamEventSchema,
  capturePreparationStepSchema,
  commitmentSchema,
  createCommitmentSchema,
  createPairingTokenResponseSchema,
  createPlanDraftSchema,
  createPreparationStepInputSchema,
  createReplanRequestSchema,
  createTaskDraftSchema,
  errorEnvelopeSchema,
  exchangePairingTokenRequestSchema,
  planConflictCodeSchema,
  planDecisionRequestSchema,
  planDraftInputStepSchema,
  registerSchema,
  reviseAssistantProposalRequestSchema,
  saveAvailabilitySchema,
  sendAssistantMessageRequestSchema,
  strategyPlanSchema,
  tagSchema,
  tagsSchema,
  updateCommitmentSchema
} from "../src/contracts";

describe("canonical contracts", () => {
  it("accepts a local account registration", () => {
    expect(
      registerSchema.parse({
        display_name: "Rani",
        timezone: "Asia/Jakarta",
        pin: "246810"
      }).display_name
    ).toBe("Rani");
  });

  it("rejects a short PIN", () => {
    expect(() =>
      registerSchema.parse({
        display_name: "Rani",
        timezone: "Asia/Jakarta",
        pin: "1234"
      })
    ).toThrow();
  });

  it("accepts a structured manual draft", () => {
    const draft = createTaskDraftSchema.parse({
      title: "Presentasi Etika Profesi",
      tags: ["  Kuliah ", "SPK", "kuliah"],
      priority: "high",
      energy_requirement: "medium"
    });

    expect(draft.title).toBe("Presentasi Etika Profesi");
    expect(draft.tags).toEqual(["kuliah", "spk"]);
    expect(draft.priority).toBe("high");
  });

  it("validates, normalizes, dedupes, and caps tags", () => {
    expect(tagSchema.parse("  Kerja_Tim-1 ")).toBe("kerja_tim-1");
    expect(tagsSchema.parse(["Kuliah", "kuliah", "SPK 2"])).toEqual(["kuliah", "spk 2"]);
    expect(() => tagSchema.parse("")).toThrow();
    expect(() => tagSchema.parse("-mulai-dash")).toThrow();
    expect(() => tagSchema.parse("a".repeat(33))).toThrow();
    expect(() =>
      tagsSchema.parse(["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"])
    ).toThrow();
  });

  it("keeps requestId as the documented error exception", () => {
    const error = errorEnvelopeSchema.parse({
      code: "INVALID_REQUEST",
      message: "Permintaan tidak valid.",
      retryable: false,
      details: {},
      requestId: "req_12345678"
    });

    expect(error.requestId).toBe("req_12345678");
  });

  it("makes energy fields optional on input schemas with medium default", () => {
    expect(createTaskDraftSchema.parse({ title: "Belajar" }).energy_requirement).toBe("medium");
    expect(
      createPreparationStepInputSchema.parse({ title: "Langkah 1", estimated_minutes: 30 })
        .energy_requirement
    ).toBe("medium");
    expect(
      planDraftInputStepSchema.parse({
        id: "stp_1",
        task_id: "tsk_1",
        title: "Langkah 1",
        estimated_minutes: 30,
        order: 1
      }).energy_requirement
    ).toBe("medium");
    expect(
      capturePreparationStepSchema.parse({
        title: "Langkah 1",
        description: "Desc",
        estimated_minutes: 30,
        order: 1,
        source: "ai_proposal",
        needs_confirmation: true
      }).energy_requirement
    ).toBe("medium");

    const planReq = createPlanDraftSchema.parse({
      task_ids: ["tsk_1"],
      window: {
        start_at: "2026-11-27T08:00:00Z",
        end_at: "2026-11-27T12:00:00Z",
        timezone: "Asia/Jakarta"
      },
      session_overrides: [
        {
          task_id: "tsk_1",
          preparation_step_id: null,
          start_at: "2026-11-27T09:00:00Z"
        }
      ]
    });
    expect(planReq.current_energy).toBe("medium");
    expect(planReq.session_overrides).toHaveLength(1);

    const replanReq = createReplanRequestSchema.parse({
      reason: "Rapat mundur",
      window: {
        start_at: "2026-11-27T08:00:00Z",
        end_at: "2026-11-27T12:00:00Z",
        timezone: "Asia/Jakarta"
      }
    });
    expect(replanReq.current_energy).toBe("medium");
    expect(planConflictCodeSchema.parse("PINNED_CONFLICT")).toBe("PINNED_CONFLICT");

    const decisionReq = planDecisionRequestSchema.parse({
      decision: "request_changes",
      plan_hash: `sha256:${"a".repeat(64)}`,
      expected_context_version: 1,
      changes: {
        session_overrides: [
          {
            task_id: "tsk_1",
            preparation_step_id: "stp_1",
            start_at: "2026-11-27T10:00:00Z"
          }
        ]
      }
    });
    expect(decisionReq.changes?.session_overrides).toHaveLength(1);
  });

  it("validates Phase B assistant retry, schedule_diff, revise, and SSE stream schemas", () => {
    const msg = sendAssistantMessageRequestSchema.parse({
      content: "Atur ulang jadwal",
      timezone: "Asia/Jakarta",
      retry_of_message_id: "msg_prev_1"
    });
    expect(msg.retry_of_message_id).toBe("msg_prev_1");

    const proposal = assistantProposalSchema.parse({
      id: "apr_1",
      session_id: "ses_1",
      message_id: "msg_1",
      action_type: "reschedule_plan",
      title: "Jadwal ulang",
      summary: "Ringkasan",
      diff: [],
      proposal_hash: "hash_1",
      expected_context_version: 1,
      status: "pending",
      applied_resource_id: null,
      decided_at: null,
      created_at: "2026-11-27T08:00:00Z"
    });
    expect(proposal.schedule_diff).toBeNull();

    const revised = reviseAssistantProposalRequestSchema.parse({
      proposal_hash: "hash_1",
      session_overrides: [
        {
          task_id: "tsk_1",
          preparation_step_id: null,
          start_at: "2026-11-27T10:00:00Z"
        }
      ]
    });
    expect(revised.session_overrides).toHaveLength(1);

    expect(
      assistantStreamEventSchema.parse({
        event: "thinking",
        data: { delta: "Menganalisis..." }
      }).event
    ).toBe("thinking");
    expect(
      assistantStreamEventSchema.parse({
        event: "text",
        data: { delta: "Halo", reset: true }
      })
    ).toEqual({ event: "text", data: { delta: "Halo", reset: true } });
    expect(
      assistantStreamEventSchema.parse({
        event: "step",
        data: { tool: "propose_reschedule", label: "Menyusun jadwal", status: "start" }
      }).event
    ).toBe("step");
  });
});

describe("additive harness contracts", () => {
  const TIMESTAMP = "2026-12-12T08:00:00Z";

  it("keeps old commitment payloads parseable and defaults block_kind on create", () => {
    const commitment = commitmentSchema.parse({
      id: "cmt_1",
      account_id: "usr_1",
      title: "Rapat",
      start_at: TIMESTAMP,
      end_at: "2026-12-12T09:00:00Z",
      source: "manual",
      status: "active",
      version: 1,
      created_at: TIMESTAMP,
      updated_at: TIMESTAMP
    });
    expect(commitment.block_kind).toBeUndefined();

    const created = createCommitmentSchema.parse({
      title: "Rapat",
      start_at: TIMESTAMP,
      end_at: "2026-12-12T09:00:00Z"
    });
    expect(created.block_kind).toBe("fixed");

    const flexible = createCommitmentSchema.parse({
      title: "Rapat",
      start_at: TIMESTAMP,
      end_at: "2026-12-12T09:00:00Z",
      block_kind: "flexible"
    });
    expect(flexible.block_kind).toBe("flexible");
  });

  it("still rejects an empty commitment update after block_kind becomes optional", () => {
    expect(() => updateCommitmentSchema.parse({})).toThrow();
    expect(updateCommitmentSchema.parse({ block_kind: "flexible" }).block_kind).toBe("flexible");
  });

  it("keeps old availability payloads parseable and accepts focus profile fields", () => {
    const oldPayload = {
      timezone: "Asia/Jakarta",
      sleep_start: "23:00",
      sleep_end: "06:00",
      quiet_hours_start: "22:00",
      quiet_hours_end: "06:00",
      weekly_windows: []
    };
    const parsedOld = saveAvailabilitySchema.parse(oldPayload);
    expect(parsedOld.focus_start).toBeUndefined();
    expect(parsedOld.preferred_session_minutes).toBeUndefined();

    const parsed = saveAvailabilitySchema.parse({
      ...oldPayload,
      focus_start: "09:00",
      focus_end: "12:00",
      preferred_session_minutes: 50,
      preferred_break_minutes: 10
    });
    expect(parsed.preferred_session_minutes).toBe(50);
    expect(parsed.focus_start).toBe("09:00");
  });

  it("adds reasoning flags and AI parameter override contracts", () => {
    expect(
      aiModelInfoSchema.parse({ id: "m_1", name: "Model", contextWindow: 200000 }).reasoning
    ).toBeUndefined();
    expect(
      aiModelInfoSchema.parse({ id: "m_1", name: "Model", contextWindow: 200000, reasoning: true })
        .reasoning
    ).toBe(true);

    expect(aiSelectionModeSchema.parse("auto")).toBe("auto");
    expect(aiSelectionModeSchema.parse("manual")).toBe("manual");
    expect(
      aiParameterOverridesSchema.parse({
        temperature: 0.5,
        max_output_tokens: 2048,
        thinking_level: "low"
      })
    ).toEqual({ temperature: 0.5, max_output_tokens: 2048, thinking_level: "low" });
    expect(
      aiSelectionSchema.parse({
        provider: "openai",
        model: "gpt-5",
        mode: "manual",
        overrides: { temperature: 0.5 }
      })
    ).toEqual({
      provider: "openai",
      model: "gpt-5",
      mode: "manual",
      overrides: { temperature: 0.5 }
    });
    expect(aiSelectionSchema.parse({ provider: "openai", model: "gpt-5" }).mode).toBeUndefined();
  });

  it("parses strategy plans with a fixed anchor event and ordered blocks", () => {
    const plan = strategyPlanSchema.parse({
      anchor_event: {
        kind: "fixed",
        title: "Kuliah",
        start_at: TIMESTAMP,
        end_at: "2026-12-12T10:00:00Z"
      },
      blocks: [
        {
          title: "Belajar",
          start_at: "2026-12-12T10:15:00Z",
          end_at: "2026-12-12T11:05:00Z",
          reason: "Deadline dekat",
          order: 0
        }
      ]
    });
    expect(plan.anchor_event?.kind).toBe("fixed");
    expect(plan.blocks[0]?.order).toBe(0);

    const withoutAnchor = strategyPlanSchema.parse({ blocks: [] });
    expect(withoutAnchor.anchor_event).toBeUndefined();
    expect(
      strategyPlanSchema.parse({
        anchor_event: { title: "Rapat", start_at: TIMESTAMP, end_at: "2026-12-12T09:00:00Z" },
        blocks: []
      }).anchor_event?.kind
    ).toBe("fixed");
  });

  it("parses QR pairing request and response contracts", () => {
    const response = createPairingTokenResponseSchema.parse({
      token: "pair_tok_1",
      expires_at: TIMESTAMP,
      pairing_url_hint: "https://malamin.local/pair"
    });
    expect(response.pairing_url_hint).toBe("https://malamin.local/pair");
    expect(
      createPairingTokenResponseSchema.parse({ token: "pair_tok_1", expires_at: TIMESTAMP })
        .pairing_url_hint
    ).toBeUndefined();

    expect(exchangePairingTokenRequestSchema.parse({ token: "pair_tok_1" }).device_name).toBeUndefined();
    expect(
      exchangePairingTokenRequestSchema.parse({ token: "pair_tok_1", device_name: "Pixel 9" })
        .device_name
    ).toBe("Pixel 9");
  });

  it("keeps old SSE events and parses the new agent events", () => {
    expect(
      assistantStreamEventSchema.parse({
        event: "activity",
        data: { stage: "reading_input", label: "Membaca input" }
      }).event
    ).toBe("activity");
    expect(
      assistantStreamEventSchema.parse({ event: "final", data: { disposition: "draft_created" } })
        .event
    ).toBe("final");
    expect(
      assistantStreamEventSchema.parse({
        event: "error",
        data: {
          code: "INTERNAL_ERROR",
          message: "Permintaan gagal diproses.",
          retryable: true,
          requestId: "req_1"
        }
      }).event
    ).toBe("error");

    const ask = assistantStreamEventSchema.parse({
      event: "ask_user",
      data: {
        session_id: "ses_1",
        tool_call_id: "call_1",
        questions: [
          {
            id: "q_1",
            prompt: "Kapan kamu ingin belajar?",
            options: ["Pagi", "Malam"],
            allow_custom: true
          }
        ]
      }
    });
    expect(ask.event).toBe("ask_user");

    const proposal = assistantProposalSchema.parse({
      id: "apr_1",
      session_id: "ses_1",
      message_id: "msg_1",
      action_type: "reschedule_plan",
      title: "Jadwal ulang",
      summary: "Ringkasan",
      diff: [],
      proposal_hash: "hash_1",
      expected_context_version: 1,
      status: "pending",
      applied_resource_id: null,
      decided_at: null,
      created_at: TIMESTAMP
    });
    expect(
      assistantStreamEventSchema.parse({
        event: "proposal_preview",
        data: { session_id: "ses_1", proposal }
      }).event
    ).toBe("proposal_preview");

    expect(
      assistantStreamEventSchema.parse({
        event: "receipt",
        data: {
          session_id: "ses_1",
          receipt_id: "rcp_1",
          status: "applied",
          summary: "Proposal diterapkan.",
          created_at: TIMESTAMP
        }
      }).event
    ).toBe("receipt");
  });
});
