import { describe, expect, it } from "vitest";
import type { AssistantProposal } from "@malamin/core";
import {
  applyStreamEvent,
  deriveProposalPreview,
  normalizeStreamEvent,
  type AssistantStreamingState
} from "../src/hooks/useAssistantController";

function emptyState(): AssistantStreamingState {
  return {
    startedAtMs: 1_000,
    thinkingText: "",
    textBuffer: "",
    steps: [],
    hasThinking: false
  };
}

function proposal(overrides: Partial<AssistantProposal> = {}): AssistantProposal {
  return {
    id: "aprop_1",
    session_id: "sess_1",
    message_id: "amsg_1",
    action_type: "update_availability",
    title: "Perbarui jam tidur",
    summary: "Jam tidur digeser.",
    diff: [],
    schedule_diff: null,
    auto_applied: false,
    can_undo: false,
    proposal_hash: "hash_1",
    expected_context_version: 1,
    status: "pending",
    applied_resource_id: null,
    decided_at: null,
    created_at: "2026-12-13T00:00:00Z",
    ...overrides
  };
}

describe("assistant stream reducer", () => {
  it("normalizes stream frames from the API contract", () => {
    expect(
      normalizeStreamEvent({ event: "thinking", data: { delta: "Membaca jadwal" } })
    ).toEqual({ kind: "thinking", delta: "Membaca jadwal" });
    expect(
      normalizeStreamEvent({ event: "text", data: { delta: "Halo", reset: true } })
    ).toEqual({ kind: "text", delta: "Halo", reset: true });
    expect(
      normalizeStreamEvent({
        event: "step",
        data: { tool: "ask_user", label: "Menanyakan detail", status: "start" }
      })
    ).toEqual({
      kind: "step",
      tool: "ask_user",
      label: "Menanyakan detail",
      status: "start"
    });
  });

  it("ignores frames that are not thinking, text, or step", () => {
    expect(normalizeStreamEvent({ event: "final", data: {} })).toBeNull();
    expect(
      normalizeStreamEvent({
        event: "receipt",
        data: { session_id: "sess_1", receipt_id: "rct_1" }
      })
    ).toBeNull();
  });

  it("accumulates thinking and text, honoring an explicit text reset", () => {
    let state = emptyState();
    state = applyStreamEvent(state, { kind: "thinking", delta: "A" });
    state = applyStreamEvent(state, { kind: "thinking", delta: "B" });
    expect(state.thinkingText).toBe("AB");
    expect(state.hasThinking).toBe(true);

    state = applyStreamEvent(state, { kind: "text", delta: "Halo" });
    state = applyStreamEvent(state, { kind: "text", delta: " dunia" });
    expect(state.textBuffer).toBe("Halo dunia");

    state = applyStreamEvent(state, { kind: "text", delta: "Baru", reset: true });
    expect(state.textBuffer).toBe("Baru");
  });

  it("opens a step on start and closes the latest matching step on end", () => {
    let state = emptyState();
    state = applyStreamEvent(state, {
      kind: "step",
      tool: "ask_user",
      label: "Menanyakan detail",
      status: "start"
    });
    state = applyStreamEvent(state, {
      kind: "step",
      tool: "propose_change",
      label: "Menyusun usulan",
      status: "start"
    });
    state = applyStreamEvent(state, {
      kind: "step",
      tool: "ask_user",
      label: "Pertanyaan terkirim",
      status: "end"
    });

    expect(state.steps).toHaveLength(2);
    expect(state.steps[0]).toMatchObject({
      tool: "ask_user",
      status: "end",
      label: "Pertanyaan terkirim"
    });
    expect(state.steps[1]).toMatchObject({ tool: "propose_change", status: "start" });
  });

  it("records an unmatched end as a completed step instead of dropping it", () => {
    const state = applyStreamEvent(emptyState(), {
      kind: "step",
      tool: "ask_user",
      label: "Selesai",
      status: "end"
    });

    expect(state.steps).toEqual([
      { id: "ask_user-1", tool: "ask_user", label: "Selesai", status: "end" }
    ]);
  });
});

describe("proposal preview derivation", () => {
  it("keeps a streamed preview visible until its server copy exists", () => {
    const streamed = proposal({ id: "aprop_streamed" });
    expect(deriveProposalPreview([], streamed)).toBe(streamed);
  });

  it("prefers the fresh server copy while the proposal is still pending", () => {
    const streamed = proposal({ id: "aprop_1" });
    const live = proposal({ id: "aprop_1", proposal_hash: "hash_server" });
    expect(deriveProposalPreview([live], streamed)).toBe(live);
  });

  it("moves to the next pending proposal once the streamed one is decided", () => {
    const streamed = proposal({ id: "aprop_1" });
    const decided = proposal({ id: "aprop_1", status: "approved" });
    const next = proposal({ id: "aprop_2" });

    expect(deriveProposalPreview([decided, next], streamed)?.id).toBe("aprop_2");
    expect(deriveProposalPreview([decided], streamed)).toBeNull();
  });
});
