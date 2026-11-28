import { describe, expect, it } from "vitest";
import {
  assistantProposalSchema,
  assistantStreamEventSchema,
  capturePreparationStepSchema,
  createPlanDraftSchema,
  createPreparationStepInputSchema,
  createReplanRequestSchema,
  createTaskDraftSchema,
  errorEnvelopeSchema,
  planConflictCodeSchema,
  planDecisionRequestSchema,
  planDraftInputStepSchema,
  registerSchema,
  reviseAssistantProposalRequestSchema,
  sendAssistantMessageRequestSchema,
  tagSchema,
  tagsSchema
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
