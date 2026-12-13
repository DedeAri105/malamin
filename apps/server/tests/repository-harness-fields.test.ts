import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runMigrations } from "../src/db";
import {
  createAgentCaptureSession,
  getAgentCaptureSession,
  parseAgentCaptureMessages,
  parseAgentCapturePendingQuestions,
  parseAgentCaptureProposalIds,
  parseAgentCaptureReceipt,
  updateAgentCaptureSession
} from "../src/repositories/agent-capture";
import { getAiSelection, upsertAiSelection } from "../src/repositories/ai";
import {
  getAvailability,
  getCommitment,
  insertAvailability,
  insertCommitment,
  updateAvailabilityRow,
  updateCommitmentRow
} from "../src/repositories/routine";
import {
  createAssistantSession,
  getAssistantSessionRow,
  parseAssistantSessionMessages,
  parseAssistantSessionPendingQuestions,
  updateAssistantSessionHarnessState
} from "../src/repositories/assistant";

const NOW = "2026-12-01T10:00:00.000Z";

let db: Database;

beforeEach(() => {
  db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  runMigrations(db);
  db.prepare(
    `INSERT INTO users (id, display_name, pin_hash, timezone, onboarding_completed, version, created_at, updated_at)
     VALUES ('usr_repo', 'Repo', 'hash', 'UTC', 0, 1, ?, ?)`
  ).run(NOW, NOW);
});

afterEach(() => {
  db.close(true);
});

describe("agent capture session harness fields", () => {
  it("defaults old sessions to an empty conversation in quick mode", () => {
    const created = createAgentCaptureSession(db, {
      accountId: "usr_repo",
      status: "waiting_for_user",
      originalText: "catat rapat besok",
      timezone: "Asia/Jakarta",
      createdAt: NOW
    });

    expect(created.messages_json).toBe("[]");
    expect(created.pending_tool_call_id).toBeNull();
    expect(created.pending_tool_name).toBeNull();
    expect(created.session_mode).toBe("quick");
    expect(parseAgentCaptureMessages(created)).toEqual([]);
  });

  it("persists messages, pending tool state, and session mode", () => {
    const created = createAgentCaptureSession(db, {
      accountId: "usr_repo",
      status: "waiting_for_user",
      originalText: "catat rapat besok",
      timezone: "Asia/Jakarta",
      createdAt: NOW
    });
    const messages = [
      { role: "user", content: "catat rapat besok" },
      { role: "assistant", content: null, toolCallId: "call_1" }
    ];

    const updated = updateAgentCaptureSession(db, {
      accountId: "usr_repo",
      sessionId: created.id,
      status: "waiting_for_confirmation",
      messages,
      pendingToolCallId: "call_1",
      pendingToolName: "create_commitment",
      sessionMode: "long",
      updatedAt: NOW
    });

    expect(updated?.messages_json).toBe(JSON.stringify(messages));
    expect(parseAgentCaptureMessages(updated!)).toEqual(messages);
    expect(updated?.pending_tool_call_id).toBe("call_1");
    expect(updated?.pending_tool_name).toBe("create_commitment");
    expect(updated?.session_mode).toBe("long");

    const cleared = updateAgentCaptureSession(db, {
      accountId: "usr_repo",
      sessionId: created.id,
      status: "waiting_for_confirmation",
      pendingToolCallId: null,
      pendingToolName: null,
      updatedAt: NOW
    });
    expect(cleared?.pending_tool_call_id).toBeNull();
    expect(cleared?.pending_tool_name).toBeNull();
    expect(cleared?.messages_json).toBe(JSON.stringify(messages));
    expect(getAgentCaptureSession(db, "usr_repo", created.id)?.session_mode).toBe("long");
  });
});

describe("commitment block kind", () => {
  it("defaults to fixed and can be updated to flexible without losing other fields", () => {
    const fixed = insertCommitment(db, {
      id: "cmt_fixed",
      accountId: "usr_repo",
      title: "Kelas",
      startAt: "2026-12-02T09:00:00Z",
      endAt: "2026-12-02T10:00:00Z",
      source: "manual",
      createdAt: NOW
    });
    expect(fixed.block_kind).toBe("fixed");

    const flexible = insertCommitment(db, {
      id: "cmt_flexible",
      accountId: "usr_repo",
      title: "Belajar",
      startAt: "2026-12-02T11:00:00Z",
      endAt: "2026-12-02T12:00:00Z",
      source: "manual",
      createdAt: NOW,
      blockKind: "flexible"
    });
    expect(flexible.block_kind).toBe("flexible");

    const updated = updateCommitmentRow(db, {
      id: "cmt_fixed",
      accountId: "usr_repo",
      title: "Kelas (pindah)",
      startAt: "2026-12-02T09:30:00Z",
      endAt: "2026-12-02T10:30:00Z",
      status: "active",
      blockKind: "flexible",
      version: 2,
      updatedAt: NOW
    });
    expect(updated.block_kind).toBe("flexible");
    expect(updated.title).toBe("Kelas (pindah)");

    const preserved = updateCommitmentRow(db, {
      id: "cmt_fixed",
      accountId: "usr_repo",
      title: "Kelas (pindah lagi)",
      startAt: "2026-12-02T09:30:00Z",
      endAt: "2026-12-02T10:30:00Z",
      status: "active",
      version: 3,
      updatedAt: NOW
    });
    expect(preserved.block_kind).toBe("flexible");
    expect(getCommitment(db, "usr_repo", "cmt_fixed")?.block_kind).toBe("flexible");
  });
});

describe("availability focus preferences", () => {
  const baseAvailability = {
    id: "avl_repo",
    account_id: "usr_repo",
    timezone: "Asia/Jakarta",
    sleep_start: "23:00",
    sleep_end: "06:00",
    quiet_hours_start: "22:00",
    quiet_hours_end: "06:00",
    weekly_windows: [],
    version: 1,
    created_at: NOW,
    updated_at: NOW
  };

  it("stores null when not set and preserves omitted fields on update", () => {
    const created = insertAvailability(db, baseAvailability);
    expect(created.focus_start).toBeNull();
    expect(created.focus_end).toBeNull();
    expect(created.preferred_session_minutes).toBeNull();
    expect(created.preferred_break_minutes).toBeNull();

    const withFocus = updateAvailabilityRow(db, {
      ...baseAvailability,
      focus_start: "19:00",
      focus_end: "21:00",
      preferred_session_minutes: 45,
      preferred_break_minutes: 10,
      version: 2
    });
    expect(withFocus.focus_start).toBe("19:00");
    expect(withFocus.focus_end).toBe("21:00");
    expect(withFocus.preferred_session_minutes).toBe(45);
    expect(withFocus.preferred_break_minutes).toBe(10);

    const preserved = updateAvailabilityRow(db, {
      ...baseAvailability,
      version: 3
    });
    expect(preserved.focus_start).toBe("19:00");
    expect(preserved.preferred_session_minutes).toBe(45);

    const cleared = updateAvailabilityRow(db, {
      ...baseAvailability,
      focus_start: null,
      preferred_session_minutes: null,
      version: 4
    });
    expect(cleared.focus_start).toBeNull();
    expect(cleared.preferred_session_minutes).toBeNull();
    expect(cleared.focus_end).toBe("21:00");
    expect(getAvailability(db, "usr_repo")?.preferred_break_minutes).toBe(10);
  });
});

describe("AI selection mode and overrides", () => {
  it("defaults to auto with empty overrides and preserves values when omitted", () => {
    const created = upsertAiSelection(db, {
      account_id: "usr_repo",
      provider: "faux",
      model: "faux-chat-1",
      updated_at: NOW
    });
    expect(created.mode).toBe("auto");
    expect(created.overrides_json).toBe("{}");

    const manual = upsertAiSelection(db, {
      account_id: "usr_repo",
      provider: "faux",
      model: "faux-reason-1",
      mode: "manual",
      overrides_json: '{"temperature":0.2}',
      updated_at: NOW
    });
    expect(manual.mode).toBe("manual");
    expect(manual.overrides_json).toBe('{"temperature":0.2}');
    expect(manual.model).toBe("faux-reason-1");

    const preserved = upsertAiSelection(db, {
      account_id: "usr_repo",
      provider: "faux",
      model: "faux-chat-1",
      updated_at: NOW
    });
    expect(preserved.mode).toBe("manual");
    expect(preserved.overrides_json).toBe('{"temperature":0.2}');
    expect(getAiSelection(db, "usr_repo")?.model).toBe("faux-chat-1");
  });
});

describe("agent capture unified wiring fields", () => {
  it("defaults proposal ids, receipt, and pending questions for old rows", () => {
    const created = createAgentCaptureSession(db, {
      accountId: "usr_repo",
      status: "waiting_for_user",
      originalText: "catat rapat besok",
      timezone: "Asia/Jakarta",
      createdAt: NOW
    });

    expect(created.proposal_ids_json).toBe("[]");
    expect(created.receipt_json).toBeNull();
    expect(created.pending_questions_json).toBeNull();
    expect(parseAgentCaptureProposalIds(created)).toEqual([]);
    expect(parseAgentCaptureReceipt(created)).toBeNull();
    expect(parseAgentCapturePendingQuestions(created)).toEqual([]);
  });

  it("persists proposal ids, receipt, and pending questions and can clear them", () => {
    const created = createAgentCaptureSession(db, {
      accountId: "usr_repo",
      status: "waiting_for_user",
      originalText: "catat rapat besok",
      timezone: "Asia/Jakarta",
      createdAt: NOW
    });
    const receipt = { receipt_id: "rct_1", status: "applied", undoable: true };
    const questions = [{ id: "q1", prompt: "Jam berapa?", allow_custom: true }];

    const updated = updateAgentCaptureSession(db, {
      accountId: "usr_repo",
      sessionId: created.id,
      status: "waiting_for_user",
      proposalIds: ["prp_1", "prp_2"],
      receipt,
      pendingQuestions: questions,
      updatedAt: NOW
    });

    expect(parseAgentCaptureProposalIds(updated!)).toEqual(["prp_1", "prp_2"]);
    expect(parseAgentCaptureReceipt(updated!)).toEqual(receipt);
    expect(parseAgentCapturePendingQuestions(updated!)).toEqual(questions);

    const cleared = updateAgentCaptureSession(db, {
      accountId: "usr_repo",
      sessionId: created.id,
      status: "waiting_for_user",
      proposalIds: [],
      receipt: null,
      pendingQuestions: null,
      updatedAt: NOW
    });
    expect(parseAgentCaptureProposalIds(cleared!)).toEqual([]);
    expect(cleared?.receipt_json).toBeNull();
    expect(cleared?.pending_questions_json).toBeNull();
  });
});

describe("assistant session unified wiring fields", () => {
  it("defaults to an empty conversation and persists pending tool state", () => {
    createAssistantSession(db, {
      id: "ass_repo",
      accountId: "usr_repo",
      title: "Asisten",
      createdAt: NOW,
      updatedAt: NOW
    });

    const created = getAssistantSessionRow(db, "usr_repo", "ass_repo")!;
    expect(created.messages_json).toBe("[]");
    expect(created.pending_tool_call_id).toBeNull();
    expect(created.pending_tool_name).toBeNull();
    expect(created.pending_questions_json).toBeNull();
    expect(parseAssistantSessionMessages(created)).toEqual([]);
    expect(parseAssistantSessionPendingQuestions(created)).toEqual([]);

    const messages = [
      { role: "user", content: "halo" },
      { role: "assistant", content: null, toolCallId: "call_1" }
    ];
    const questions = [{ id: "q1", prompt: "Mau jam berapa?", allow_custom: true }];
    const updated = updateAssistantSessionHarnessState(db, {
      accountId: "usr_repo",
      sessionId: "ass_repo",
      messages,
      pendingToolCallId: "call_1",
      pendingToolName: "ask_user",
      pendingQuestions: questions,
      updatedAt: NOW
    });

    expect(parseAssistantSessionMessages(updated!)).toEqual(messages);
    expect(updated?.pending_tool_call_id).toBe("call_1");
    expect(updated?.pending_tool_name).toBe("ask_user");
    expect(parseAssistantSessionPendingQuestions(updated!)).toEqual(questions);

    const cleared = updateAssistantSessionHarnessState(db, {
      accountId: "usr_repo",
      sessionId: "ass_repo",
      pendingToolCallId: null,
      pendingToolName: null,
      pendingQuestions: null,
      updatedAt: NOW
    });
    expect(cleared?.pending_tool_call_id).toBeNull();
    expect(cleared?.pending_tool_name).toBeNull();
    expect(cleared?.pending_questions_json).toBeNull();
    expect(cleared?.messages_json).toBe(JSON.stringify(messages));
  });
});
