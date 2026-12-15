import { Database } from "bun:sqlite";
import type { FastifyRequest } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runMigrations, withTransaction } from "../src/db";
import {
  createAssistantSession,
  getAssistantProposal,
  insertAssistantMessage,
  insertAssistantProposal,
  type AssistantProposalRow
} from "../src/repositories/assistant";
import {
  getActivePlanRevision,
  getPlanningContextVersion,
  listPreparationStepsForTasks,
  toPlanRevision
} from "../src/repositories/planning";
import { getCommitment, insertCommitment } from "../src/repositories/routine";
import { getTask } from "../src/repositories/drafts";
import {
  applyProposalActionInTx,
  parseUndoSnapshot,
  undoProposalActionInTx
} from "../src/routes/assistant-apply";
import { applyUnifiedProposalIds } from "../src/services/unified-apply";

const NOW = "2026-12-02T09:00:00.000Z";
const ACCOUNT_ID = "usr_unified";

let db: Database;
let sessionId: string;
let messageId: string;

const request = {
  requestId: "req_test_unified",
  auth: { accountId: ACCOUNT_ID },
  method: "POST",
  url: "/v1/test/unified",
  headers: {},
  startedAt: Date.now()
} as unknown as FastifyRequest;

beforeEach(() => {
  db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  runMigrations(db);
  db.prepare(
    `INSERT INTO users (id, display_name, pin_hash, timezone, onboarding_completed, version, created_at, updated_at)
     VALUES (?, 'Unified', 'hash', 'UTC', 0, 1, ?, ?)`
  ).run(ACCOUNT_ID, NOW, NOW);
  createAssistantSession(db, {
    id: "ass_session",
    accountId: ACCOUNT_ID,
    title: "Asisten",
    createdAt: NOW,
    updatedAt: NOW
  });
  const message = insertAssistantMessage(db, {
    id: "ams_session",
    sessionId: "ass_session",
    accountId: ACCOUNT_ID,
    role: "assistant",
    content: "usulan",
    providerStatus: "not_used",
    toolsUsed: [],
    createdAt: NOW
  });
  sessionId = "ass_session";
  messageId = message.id;
});

afterEach(() => {
  db.close(true);
});

function insertHarnessProposal(
  payload: Record<string, unknown>,
  options: {
    actionType?: AssistantProposalRow["action_type"];
    expectedContextVersion?: number;
  } = {}
): AssistantProposalRow {
  return insertAssistantProposal(db, {
    id: `apr_${crypto.randomUUID()}`,
    sessionId,
    messageId,
    accountId: ACCOUNT_ID,
    actionType: options.actionType ?? "schedule_direct_block",
    title: "Usulan harness",
    summary: "Ringkas",
    payloadJson: JSON.stringify(payload),
    diff: [],
    proposalHash: `sha256:${crypto.randomUUID()}`,
    expectedContextVersion:
      options.expectedContextVersion ?? getPlanningContextVersion(db, ACCOUNT_ID),
    createdAt: NOW
  });
}

function undoLatestProposal(proposalId: string): void {
  const row = getAssistantProposal(db, ACCOUNT_ID, proposalId)!;
  const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
  const snapshot = parseUndoSnapshot(payload);
  expect(snapshot).not.toBeNull();
  undoProposalActionInTx({ db, accountId: ACCOUNT_ID, snapshot: snapshot!, now: NOW });
}

describe("unified apply: upsert_event", () => {
  it("auto-applies a free event, exposes Undo, and keeps conflicts pending", () => {
    const free = insertHarnessProposal({
      candidate: {
        title: "Fokus belajar",
        start_at: "2026-12-03T09:00:00Z",
        end_at: "2026-12-03T10:00:00Z",
        kind: "flexible"
      }
    });

    const applied = applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [free.id],
      request,
      now: NOW
    });

    expect(applied.appliedProposalIds).toEqual([free.id]);
    expect(applied.receipt).toMatchObject({
      status: "applied",
      undoable: true,
      proposal_id: free.id
    });
    const stored = getAssistantProposal(db, ACCOUNT_ID, free.id)!;
    expect(stored.status).toBe("approved");
    const storedPayload = JSON.parse(stored.payload_json) as Record<string, unknown>;
    expect(storedPayload.auto_applied).toBe(true);
    expect(typeof storedPayload.applied_context_version).toBe("number");

    const commitment = db
      .query("SELECT * FROM commitments WHERE account_id = ? AND title = 'Fokus belajar'")
      .get(ACCOUNT_ID) as { id: string; block_kind: string; status: string };
    expect(commitment.block_kind).toBe("flexible");
    expect(commitment.status).toBe("active");

    undoLatestProposal(free.id);
    expect(getCommitment(db, ACCOUNT_ID, commitment.id)?.status).toBe("cancelled");

    insertCommitment(db, {
      id: "cmt_busy",
      accountId: ACCOUNT_ID,
      title: "Rapat",
      startAt: "2026-12-04T09:00:00Z",
      endAt: "2026-12-04T10:00:00Z",
      source: "manual",
      createdAt: NOW
    });
    const conflicting = insertHarnessProposal({
      candidate: {
        title: "Bentrok",
        start_at: "2026-12-04T09:30:00Z",
        end_at: "2026-12-04T10:30:00Z",
        kind: "fixed"
      }
    });

    const pending = applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [conflicting.id],
      request,
      now: NOW
    });
    expect(pending.appliedProposalIds).toEqual([]);
    expect(pending.receipt).toMatchObject({ status: "pending", undoable: false });
    expect(pending.receipt.pending_proposals).toEqual([
      expect.objectContaining({ proposal_id: conflicting.id, reason: "conflict" })
    ]);
    expect(getAssistantProposal(db, ACCOUNT_ID, conflicting.id)?.status).toBe("pending");

    const approvedRow = getAssistantProposal(db, ACCOUNT_ID, conflicting.id)!;
    const approved = applyProposalActionInTx({
      db,
      accountId: ACCOUNT_ID,
      proposalRow: approvedRow,
      payload: JSON.parse(approvedRow.payload_json) as Record<string, unknown>,
      now: NOW,
      allowApprovedConflicts: true
    });
    expect(approved.undoSnapshot?.kind).toBe("unified_commitment");
  });

  it("updates an existing event from the harness before/after payload", () => {
    const commitment = insertCommitment(db, {
      id: "cmt_existing",
      accountId: ACCOUNT_ID,
      title: "Kelas",
      startAt: "2026-12-03T09:00:00Z",
      endAt: "2026-12-03T10:00:00Z",
      source: "manual",
      createdAt: NOW
    });
    const proposal = insertHarnessProposal(
      {
        event_id: commitment.id,
        before: {
          id: commitment.id,
          title: "Kelas",
          start_at: commitment.start_at,
          end_at: commitment.end_at,
          kind: "fixed"
        },
        after: {
          id: commitment.id,
          title: "Kelas lanjutan",
          start_at: "2026-12-03T10:00:00Z",
          end_at: "2026-12-03T11:00:00Z",
          kind: "flexible"
        }
      },
      { actionType: "update_commitment" }
    );

    const result = applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [proposal.id],
      request,
      now: NOW
    });
    expect(result.appliedProposalIds).toEqual([proposal.id]);
    const updated = getCommitment(db, ACCOUNT_ID, commitment.id)!;
    expect(updated.title).toBe("Kelas lanjutan");
    expect(updated.block_kind).toBe("flexible");
    expect(Date.parse(updated.start_at)).toBe(Date.parse("2026-12-03T10:00:00Z"));

    undoLatestProposal(proposal.id);
    const restored = getCommitment(db, ACCOUNT_ID, commitment.id)!;
    expect(restored.title).toBe("Kelas");
    expect(restored.block_kind).toBe("fixed");
    expect(Date.parse(restored.start_at)).toBe(Date.parse(commitment.start_at));
  });
});

describe("unified apply: strategy_plan", () => {
  it("commits anchor, task, active revision, and strategy json in one transaction", () => {
    const proposal = insertHarnessProposal(
      {
        anchor_event: {
          title: "Ujian akhir",
          start_at: "2026-12-05T09:00:00Z",
          end_at: "2026-12-05T11:00:00Z"
        },
        blocks: [
          {
            title: "Latihan soal",
            start_at: "2026-12-05T13:00:00Z",
            end_at: "2026-12-05T14:00:00Z",
            reason: "Latihan pagi",
            order: 0
          },
          {
            title: "Review catatan",
            start_at: "2026-12-05T15:00:00Z",
            end_at: "2026-12-05T16:00:00Z",
            reason: "Review sore",
            order: 1
          }
        ],
        summary: "Persiapan ujian akhir"
      },
      { actionType: "reschedule_plan" }
    );

    const result = applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [proposal.id],
      request,
      now: NOW
    });
    expect(result.appliedProposalIds).toEqual([proposal.id]);

    const anchor = db
      .query("SELECT * FROM commitments WHERE account_id = ? AND title = 'Ujian akhir'")
      .get(ACCOUNT_ID) as { id: string; block_kind: string };
    expect(anchor.block_kind).toBe("fixed");

    const revisionRow = getActivePlanRevision(db, ACCOUNT_ID)!;
    const revision = toPlanRevision(revisionRow);
    expect(revision.sessions.map((session) => session.title)).toEqual([
      "Latihan soal",
      "Review catatan"
    ]);
    expect(revisionRow.strategy_json).not.toBe("{}");
    expect(revisionRow.strategy_json).toContain("Persiapan ujian akhir");
    const task = getTask(db, ACCOUNT_ID, revision.sessions[0]!.task_id)!;
    expect(Date.parse(task.deadline!)).toBe(Date.parse("2026-12-05T09:00:00Z"));
    expect(task.status).toBe("scheduled");

    // (a) Satu PreparationStep per blok strategi, dengan judul dan urutan tepat.
    const stepRows = listPreparationStepsForTasks(db, ACCOUNT_ID, [task.id]);
    expect(stepRows.map((step) => step.title)).toEqual(["Latihan soal", "Review catatan"]);
    expect(stepRows.map((step) => step.step_order)).toEqual([1, 2]);
    expect(stepRows.map((step) => step.description)).toEqual(["Latihan pagi", "Review sore"]);
    expect(stepRows.map((step) => step.estimated_minutes)).toEqual([60, 60]);
    expect(stepRows.map((step) => step.status)).toEqual(["scheduled", "scheduled"]);
    expect(stepRows.map((step) => step.needs_confirmation)).toEqual([0, 0]);
    expect(stepRows.map((step) => step.source)).toEqual(["ai_proposal", "ai_proposal"]);
    expect(new Set(stepRows.map((step) => step.proposal_id)).size).toBe(1);
    const proposalRow = db
      .query(
        "SELECT source, status FROM preparation_proposals WHERE account_id = ? AND task_id = ?"
      )
      .get(ACCOUNT_ID, task.id) as { source: string; status: string };
    expect(proposalRow).toEqual({ source: "ai_proposal", status: "proposed" });

    // (b) Setiap sesi pada revision aktif menunjuk step pasangannya (bukan null).
    expect(revision.sessions.map((session) => session.preparation_step_id)).toEqual(
      stepRows.map((step) => step.id)
    );

    // (c) preparation_steps pada revision aktif memuat step yang sama.
    expect(revision.preparation_steps.map((step) => step.id)).toEqual(
      stepRows.map((step) => step.id)
    );
    expect(revision.preparation_steps.map((step) => step.title)).toEqual([
      "Latihan soal",
      "Review catatan"
    ]);
    expect(revision.preparation_steps.map((step) => step.order)).toEqual([1, 2]);
    expect(revision.preparation_steps.map((step) => step.task_id)).toEqual([task.id, task.id]);

    undoLatestProposal(proposal.id);
    expect(getActivePlanRevision(db, ACCOUNT_ID)).toBeNull();
    expect(getTask(db, ACCOUNT_ID, task.id)?.status).toBe("archived");
    expect(getCommitment(db, ACCOUNT_ID, anchor.id)?.status).toBe("cancelled");
    // Undo menghapus proposal + steps task strategi: tidak ada baris yatim
    // yang bisa muncul lagi lewat listPreparationStepsForTasks.
    expect(listPreparationStepsForTasks(db, ACCOUNT_ID, [task.id])).toEqual([]);
    const remainingProposals = db
      .query("SELECT COUNT(*) AS c FROM preparation_proposals WHERE account_id = ? AND task_id = ?")
      .get(ACCOUNT_ID, task.id) as { c: number };
    expect(remainingProposals.c).toBe(0);
    const remainingSteps = db
      .query("SELECT COUNT(*) AS c FROM preparation_steps WHERE account_id = ? AND task_id = ?")
      .get(ACCOUNT_ID, task.id) as { c: number };
    expect(remainingSteps.c).toBe(0);
  });

  it("uses payload title and deadline, and stores only the summary as notes", () => {
    const proposal = insertHarnessProposal(
      {
        title: "Ujian Akhir Basis Data",
        anchor_event: {
          title: "Ujian akhir",
          start_at: "2026-12-05T09:00:00Z",
          end_at: "2026-12-05T11:00:00Z"
        },
        blocks: [
          {
            title: "Latihan soal",
            start_at: "2026-12-03T13:00:00Z",
            end_at: "2026-12-03T14:00:00Z",
            reason: "Latihan pagi",
            order: 0
          },
          {
            title: "Review catatan",
            start_at: "2026-12-04T15:00:00Z",
            end_at: "2026-12-04T16:00:00Z",
            reason: "Review sore",
            order: 1
          }
        ],
        summary: "Persiapan ujian akhir yang terstruktur.",
        deadline: "2026-12-10T23:59:00Z"
      },
      { actionType: "reschedule_plan" }
    );

    const result = applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [proposal.id],
      request,
      now: NOW
    });
    expect(result.appliedProposalIds).toEqual([proposal.id]);

    const revision = toPlanRevision(getActivePlanRevision(db, ACCOUNT_ID)!);
    const task = getTask(db, ACCOUNT_ID, revision.sessions[0]!.task_id)!;
    expect(task.title).toBe("Ujian Akhir Basis Data");
    // payload.deadline menang atas anchor.start_at yang lebih awal.
    expect(task.deadline).toBe("2026-12-10T23:59:00Z");
    expect(task.notes).toBe("Persiapan ujian akhir yang terstruktur.");
    expect(task.notes).not.toContain("Latihan soal");
    expect(task.notes).not.toContain("Review catatan");

    const draft = db
      .query("SELECT title, deadline, notes FROM task_drafts WHERE id = ?")
      .get(task.origin_draft_id) as { title: string; deadline: string; notes: string };
    expect(draft).toEqual({
      title: "Ujian Akhir Basis Data",
      deadline: "2026-12-10T23:59:00Z",
      notes: "Persiapan ujian akhir yang terstruktur."
    });
  });

  it("falls back to the anchor title when payload title is absent", () => {
    const proposal = insertHarnessProposal(
      {
        anchor_event: {
          title: "Ujian akhir",
          start_at: "2026-12-05T09:00:00Z",
          end_at: "2026-12-05T11:00:00Z"
        },
        blocks: [
          {
            title: "Latihan soal",
            start_at: "2026-12-03T13:00:00Z",
            end_at: "2026-12-03T14:00:00Z",
            reason: "Latihan pagi",
            order: 0
          }
        ],
        summary: "Persiapan ujian akhir yang menyeluruh."
      },
      { actionType: "reschedule_plan" }
    );

    const result = applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [proposal.id],
      request,
      now: NOW
    });
    expect(result.appliedProposalIds).toEqual([proposal.id]);

    const revision = toPlanRevision(getActivePlanRevision(db, ACCOUNT_ID)!);
    const task = getTask(db, ACCOUNT_ID, revision.sessions[0]!.task_id)!;
    expect(task.title).toBe("Ujian akhir");
    expect(task.deadline).toBe("2026-12-05T09:00:00Z");
    expect(task.notes).toBe("Persiapan ujian akhir yang menyeluruh.");
  });

  it("falls back to the first ordered block when title and anchor are absent", () => {
    const proposal = insertHarnessProposal(
      {
        blocks: [
          {
            title: "Review catatan",
            start_at: "2026-12-04T15:00:00Z",
            end_at: "2026-12-04T16:00:00Z",
            reason: "Review sore",
            order: 1
          },
          {
            title: "Latihan soal",
            start_at: "2026-12-03T13:00:00Z",
            end_at: "2026-12-03T14:00:00Z",
            reason: "Latihan pagi",
            order: 0
          }
        ]
      },
      { actionType: "reschedule_plan" }
    );

    const result = applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [proposal.id],
      request,
      now: NOW
    });
    expect(result.appliedProposalIds).toEqual([proposal.id]);

    const revision = toPlanRevision(getActivePlanRevision(db, ACCOUNT_ID)!);
    expect(revision.sessions.map((session) => session.title)).toEqual([
      "Latihan soal",
      "Review catatan"
    ]);
    const task = getTask(db, ACCOUNT_ID, revision.sessions[0]!.task_id)!;
    expect(task.title).toBe("Latihan soal");
    expect(task.notes).toBe("");
    expect(task.deadline).toBe("2026-12-04T16:00:00Z");
  });

  it("throws 409 on a revalidated conflict and on a stale context version", () => {
    insertCommitment(db, {
      id: "cmt_blocker",
      accountId: ACCOUNT_ID,
      title: "Rapat",
      startAt: "2026-12-05T13:00:00Z",
      endAt: "2026-12-05T14:00:00Z",
      source: "manual",
      createdAt: NOW
    });
    const conflicting = insertHarnessProposal(
      {
        blocks: [
          {
            title: "Belajar",
            start_at: "2026-12-05T13:30:00Z",
            end_at: "2026-12-05T14:30:00Z",
            reason: "Bentrok"
          }
        ]
      },
      { actionType: "reschedule_plan" }
    );
    expect(() =>
      applyUnifiedProposalIds(db, {
        accountId: ACCOUNT_ID,
        proposalIds: [conflicting.id],
        request,
        now: NOW
      })
    ).toThrowError(/bertabrakan/i);
    expect(getActivePlanRevision(db, ACCOUNT_ID)).toBeNull();
    expect(getAssistantProposal(db, ACCOUNT_ID, conflicting.id)?.status).toBe("pending");

    const stale = insertHarnessProposal(
      {
        blocks: [
          {
            title: "Belajar",
            start_at: "2026-12-06T09:00:00Z",
            end_at: "2026-12-06T10:00:00Z",
            reason: "Waktu lain"
          }
        ]
      },
      {
        actionType: "reschedule_plan",
        expectedContextVersion: getPlanningContextVersion(db, ACCOUNT_ID) + 5
      }
    );
    expect(() =>
      applyUnifiedProposalIds(db, {
        accountId: ACCOUNT_ID,
        proposalIds: [stale.id],
        request,
        now: NOW
      })
    ).toThrowError(/Konteks perencanaan/i);
  });
});

describe("unified apply: schedule_change", () => {
  it("shifts an event and restores it with Undo", () => {
    const commitment = insertCommitment(db, {
      id: "cmt_shift",
      accountId: ACCOUNT_ID,
      title: "Olahraga",
      startAt: "2026-12-03T07:00:00Z",
      endAt: "2026-12-03T08:00:00Z",
      source: "manual",
      createdAt: NOW
    });
    const proposal = insertHarnessProposal(
      {
        target: "event",
        target_id: commitment.id,
        action: "shift",
        before: {
          id: commitment.id,
          title: commitment.title,
          start_at: commitment.start_at,
          end_at: commitment.end_at,
          kind: "fixed"
        },
        after: {
          id: commitment.id,
          title: commitment.title,
          start_at: "2026-12-03T18:00:00Z",
          end_at: "2026-12-03T19:00:00Z",
          kind: "fixed"
        },
        reason: "Pindah sore"
      },
      { actionType: "reschedule_plan" }
    );

    const result = applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [proposal.id],
      request,
      now: NOW
    });
    expect(result.appliedProposalIds).toEqual([proposal.id]);
    const shifted = getCommitment(db, ACCOUNT_ID, commitment.id)!;
    expect(Date.parse(shifted.start_at)).toBe(Date.parse("2026-12-03T18:00:00Z"));

    undoLatestProposal(proposal.id);
    const restored = getCommitment(db, ACCOUNT_ID, commitment.id)!;
    expect(Date.parse(restored.start_at)).toBe(Date.parse(commitment.start_at));
    expect(Date.parse(restored.end_at)).toBe(Date.parse(commitment.end_at));
  });

  it("edits a session inside the active revision and restores it with Undo", () => {
    const strategy = insertHarnessProposal(
      {
        blocks: [
          {
            title: "Menulis",
            start_at: "2026-12-07T09:00:00Z",
            end_at: "2026-12-07T10:00:00Z",
            reason: "Sesi pagi"
          }
        ],
        summary: "Rencana menulis"
      },
      { actionType: "reschedule_plan" }
    );
    applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [strategy.id],
      request,
      now: NOW
    });
    const revisionRow = getActivePlanRevision(db, ACCOUNT_ID)!;
    const session = toPlanRevision(revisionRow).sessions[0]!;

    const proposal = insertHarnessProposal(
      {
        target: "session",
        target_id: session.id,
        action: "shift",
        before: session,
        after: { ...session, start_at: "2026-12-07T10:30:00Z", end_at: "2026-12-07T11:30:00Z" },
        reason: "Geser"
      },
      { actionType: "reschedule_plan" }
    );

    const result = applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [proposal.id],
      request,
      now: NOW
    });
    expect(result.appliedProposalIds).toEqual([proposal.id]);
    const shifted = toPlanRevision(getActivePlanRevision(db, ACCOUNT_ID)!).sessions[0]!;
    expect(Date.parse(shifted.start_at)).toBe(Date.parse("2026-12-07T10:30:00Z"));

    undoLatestProposal(proposal.id);
    const restored = toPlanRevision(getActivePlanRevision(db, ACCOUNT_ID)!).sessions[0]!;
    expect(Date.parse(restored.start_at)).toBe(Date.parse(session.start_at));
    expect(Date.parse(restored.end_at)).toBe(Date.parse(session.end_at));
  });

  it("renames an event without touching its schedule", () => {
    const commitment = insertCommitment(db, {
      id: "cmt_rename",
      accountId: ACCOUNT_ID,
      title: "Baca",
      startAt: "2026-12-08T09:00:00Z",
      endAt: "2026-12-08T10:00:00Z",
      source: "manual",
      createdAt: NOW
    });
    const proposal = insertHarnessProposal(
      {
        target: "event",
        target_id: commitment.id,
        action: "update_details",
        before: { id: commitment.id, title: "Baca" },
        after: { id: commitment.id, title: "Baca buku" }
      },
      { actionType: "update_commitment" }
    );

    applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [proposal.id],
      request,
      now: NOW
    });
    expect(getCommitment(db, ACCOUNT_ID, commitment.id)?.title).toBe("Baca buku");
  });

  it("cancels an event and brings it back with Undo", () => {
    const commitment = insertCommitment(db, {
      id: "cmt_cancel",
      accountId: ACCOUNT_ID,
      title: "Konsultasi",
      startAt: "2026-12-09T09:00:00Z",
      endAt: "2026-12-09T10:00:00Z",
      source: "manual",
      createdAt: NOW
    });
    const proposal = insertHarnessProposal(
      {
        target: "event",
        target_id: commitment.id,
        action: "cancel",
        before: { id: commitment.id, title: commitment.title },
        after: null,
        reason: "Batal"
      },
      { actionType: "cancel_commitment" }
    );

    applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [proposal.id],
      request,
      now: NOW
    });
    expect(getCommitment(db, ACCOUNT_ID, commitment.id)?.status).toBe("cancelled");

    undoLatestProposal(proposal.id);
    expect(getCommitment(db, ACCOUNT_ID, commitment.id)?.status).toBe("active");
  });

  it("moves a session deadline and restores it with Undo", () => {
    const strategy = insertHarnessProposal(
      {
        blocks: [
          {
            title: "Riset",
            start_at: "2026-12-10T09:00:00Z",
            end_at: "2026-12-10T10:00:00Z",
            reason: "Sesi riset"
          }
        ]
      },
      { actionType: "reschedule_plan" }
    );
    applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [strategy.id],
      request,
      now: NOW
    });
    const session = toPlanRevision(getActivePlanRevision(db, ACCOUNT_ID)!).sessions[0]!;
    const previousDeadline = getTask(db, ACCOUNT_ID, session.task_id)?.deadline ?? null;

    const proposal = insertHarnessProposal(
      {
        target: "session",
        target_id: session.id,
        action: "shift",
        before: session,
        after: {
          ...session,
          start_at: "2026-12-10T10:30:00Z",
          end_at: "2026-12-10T11:30:00Z",
          deadline: "2026-12-10T12:00:00Z"
        }
      },
      { actionType: "reschedule_plan" }
    );

    applyUnifiedProposalIds(db, {
      accountId: ACCOUNT_ID,
      proposalIds: [proposal.id],
      request,
      now: NOW
    });
    expect(getTask(db, ACCOUNT_ID, session.task_id)?.deadline).toBe("2026-12-10T12:00:00Z");

    undoLatestProposal(proposal.id);
    expect(getTask(db, ACCOUNT_ID, session.task_id)?.deadline).toBe(previousDeadline);
  });
});

describe("unified apply: transaction ownership", () => {
  it("composes with a caller-owned transaction instead of nesting BEGIN", () => {
    const proposal = insertHarnessProposal({
      candidate: {
        title: "Di dalam transaksi",
        start_at: "2026-12-11T09:00:00Z",
        end_at: "2026-12-11T10:00:00Z",
        kind: "fixed"
      }
    });

    const result = withTransaction(db, () =>
      applyUnifiedProposalIds(db, {
        accountId: ACCOUNT_ID,
        proposalIds: [proposal.id],
        request,
        now: NOW
      })
    );

    expect(result.appliedProposalIds).toEqual([proposal.id]);
    expect(getAssistantProposal(db, ACCOUNT_ID, proposal.id)?.status).toBe("approved");
  });
});
