import type { Database } from "bun:sqlite";
import {
  captureResponseSchema,
  commitmentSchema,
  constraintViolation,
  createId,
  deriveDraftReadiness,
  invalidTimeWindow,
  isEndAfterStart,
  sanitizeCaptureTitle,
  taskDraftSchema,
  type CapturePreparationProposal,
  type CaptureProviderStatus,
  type Commitment,
  type Energy,
  type Priority
} from "@malamin/core";
import { nowIso, withTransaction } from "../db";
import { recordAudit } from "../http/audit";
import { getOrCreateDefaultAreaId } from "../repositories/areas";
import { insertTaskDraft, toTaskDraft } from "../repositories/drafts";
import {
  bumpPlanningContextVersion,
  getActivePlanRevision,
  getPlanningContextVersion,
  toPlanRevision
} from "../repositories/planning";
import { insertCommitment, listActiveCommitmentsInRange, toCommitment } from "../repositories/routine";

export type AgentCaptureProposal = {
  title: string;
  tags: string[];
  deadline: string | null;
  start_at: string | null;
  end_at: string | null;
  estimate_minutes: number | null;
  priority: Priority;
  energy_requirement?: Energy;
  notes: string;
  assumptions: string[];
  steps: Array<{
    title: string;
    description: string | null;
    estimated_minutes: number;
    order: number;
  }>;
};

export function commitAgentCaptureProposal(input: {
  db: Database;
  request: Parameters<typeof recordAudit>[1];
  accountId: string;
  proposal: AgentCaptureProposal;
  providerStatus: CaptureProviderStatus;
  providerError: { code: string; message: string } | null;
  provider: string | null;
  model: string | null;
  toolsUsed: string[];
  blockedTools: string[];
  estimatedCostUsd: number;
  thinkingChars: number;
}) {
  const { db, accountId } = input;
  const proposal = input.proposal;
  const title = sanitizeCaptureTitle(proposal.title);
  const readiness = deriveDraftReadiness({ estimate_minutes: proposal.estimate_minutes });
  const assumedFields: string[] = [...readiness.assumed_fields];
  if (proposal.deadline && proposal.assumptions.length > 0 && !assumedFields.includes("deadline")) {
    assumedFields.push("deadline");
  }

  let preparation: CapturePreparationProposal | null = null;
  if (proposal.steps.length > 0) {
    preparation = {
      source: "ai_proposal",
      status: "proposed",
      steps: proposal.steps.map((step, index) => ({
        title: step.title,
        description: step.description || "",
        estimated_minutes: step.estimated_minutes,
        order: step.order || index + 1,
        energy_requirement: "medium",
        source: "ai_proposal",
        needs_confirmation: true
      }))
    };
  }

  if ((proposal.start_at === null) !== (proposal.end_at === null)) {
    throw invalidTimeWindow("Rentang kegiatan harus memiliki start_at dan end_at.");
  }
  if (proposal.start_at && proposal.end_at && !isEndAfterStart(proposal.start_at, proposal.end_at)) {
    throw invalidTimeWindow("end_at harus setelah start_at.");
  }

  let appliedCommitment: Commitment | null = null;
  let expectedContextVersion: number | null = null;
  const draftId = createId("tdr");

  const createdRow = withTransaction(db, () => {
    const createdAt = nowIso();
    if (proposal.start_at && proposal.end_at) {
      const conflicts = listActiveCommitmentsInRange(db, accountId, proposal.start_at, proposal.end_at);
      if (conflicts.length > 0) {
        const conflict = toCommitment(conflicts[0]!);
        const duplicate =
          conflict.title.trim().toLowerCase() === title.trim().toLowerCase() &&
          Date.parse(conflict.start_at) === Date.parse(proposal.start_at) &&
          Date.parse(conflict.end_at) === Date.parse(proposal.end_at);
        throw constraintViolation(
          duplicate
            ? `Kegiatan “${conflict.title}” sudah ada di Kalender pada waktu yang sama.`
            : `Rentang waktu bertabrakan dengan “${conflict.title}”. Pilih waktu lain sebelum menyimpan.`,
          {
            commitment_id: conflict.id,
            start_at: conflict.start_at,
            end_at: conflict.end_at
          }
        );
      }
      const activeRevisionRow = getActivePlanRevision(db, accountId);
      const activeRevision = activeRevisionRow ? toPlanRevision(activeRevisionRow) : null;
      const rangeStart = Date.parse(proposal.start_at);
      const rangeEnd = Date.parse(proposal.end_at);
      const overlappingSession = (activeRevision?.sessions ?? []).find(
        (session) =>
          Date.parse(session.start_at) < rangeEnd && Date.parse(session.end_at) > rangeStart
      );
      if (overlappingSession) {
        throw constraintViolation(
          `Rentang waktu bertabrakan dengan jadwal “${overlappingSession.title}” pada rencana aktif. Pilih waktu lain sebelum menyimpan.`,
          {
            session_id: overlappingSession.id,
            task_id: overlappingSession.task_id,
            start_at: overlappingSession.start_at,
            end_at: overlappingSession.end_at
          }
        );
      }
      const commitment = insertCommitment(db, {
        id: createId("cmt"),
        accountId,
        title,
        startAt: proposal.start_at,
        endAt: proposal.end_at,
        source: "manual",
        createdAt,
        captureOriginId: draftId
      });
      appliedCommitment = toCommitment(commitment);
      bumpPlanningContextVersion(db, accountId, createdAt);
      expectedContextVersion = getPlanningContextVersion(db, accountId);
    }

    const defaultAreaId = getOrCreateDefaultAreaId(db, accountId);
    const row = insertTaskDraft(db, {
      id: draftId,
      account_id: accountId,
      title,
      area_id: defaultAreaId,
      tags: proposal.tags,
      deadline: proposal.start_at ?? proposal.deadline,
      estimate_minutes: proposal.estimate_minutes,
      progress: 0,
      priority: proposal.priority,
      energy_requirement: proposal.energy_requirement ?? "medium",
      commitment_id: appliedCommitment?.id ?? null,
      notes: proposal.notes,
      missing_fields: readiness.missing_fields,
      assumed_fields: assumedFields,
      source: "capture",
      status: readiness.status,
      staged_task_id: null,
      version: 1,
      created_at: createdAt,
      updated_at: createdAt
    });

    recordAudit(db, input.request, {
      action: "capture.create",
      resourceType: "task_draft",
      resourceId: row.id,
      statusCode: 200,
      details: {
        intent: "capture_task",
        provider_status: input.providerStatus,
        provider_error: input.providerError,
        provider: input.provider,
        model: input.model,
        tools_used: input.toolsUsed,
        blocked_tools: input.blockedTools,
        has_proposal: preparation !== null,
        commitment_id: appliedCommitment?.id ?? null,
        estimated_cost_usd: input.estimatedCostUsd,
        thinking_chars: input.thinkingChars,
        agent_session: true
      }
    });

    return row;
  });

  return captureResponseSchema.parse({
    disposition: "draft_created",
    intent: "capture_task",
    provider_status: input.providerStatus,
    provider_error: input.providerError,
    clarification_id: null,
    questions: [],
    expires_at: null,
    explanation: null,
    nearest_action: null,
    draft: taskDraftSchema.parse(toTaskDraft(createdRow)),
    proposal: preparation,
    applied_commitment: appliedCommitment ? commitmentSchema.parse(appliedCommitment) : null,
    expected_context_version: expectedContextVersion,
    assumptions: proposal.assumptions,
    requires_confirmation: proposal.assumptions.length > 0 || readiness.missing_fields.length > 0,
    clarification_questions: [],
    tools_used: input.toolsUsed
  });
}
