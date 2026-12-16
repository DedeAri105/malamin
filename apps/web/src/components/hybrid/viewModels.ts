import type {
  AskUserQuestion,
  AssistantProposal,
  AssistantReceipt
} from "@malamin/core";
import type {
  AgentCaptureAppliedChange,
  AgentCaptureProposalView,
  AgentCaptureQuestion,
  AgentCaptureReceipt,
  AgentCaptureUnifiedProposal
} from "../../api/client";
import type {
  AskUserCardQuestion,
  HybridFlexibility,
  ProposalPreviewBlockModel,
  ProposalPreviewModel,
  ReceiptCardModel
} from "./types";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function firstRange(payload: Record<string, unknown> | null): {
  startAt: string | null;
  endAt: string | null;
  flexibility: HybridFlexibility;
} {
  if (!payload) return { startAt: null, endAt: null, flexibility: "flexible" };
  for (const key of ["after", "candidate", "anchor_event"]) {
    const record = asRecord(payload[key]);
    if (!record) continue;
    const startAt = asString(record.start_at);
    const endAt = asString(record.end_at);
    if (startAt && endAt) {
      return {
        startAt,
        endAt,
        flexibility: record.kind === "fixed" ? "fixed" : "flexible"
      };
    }
  }
  const blocks = Array.isArray(payload.blocks) ? payload.blocks : [];
  const firstBlock = asRecord(blocks[0]);
  if (firstBlock) {
    const startAt = asString(firstBlock.start_at);
    const endAt = asString(firstBlock.end_at);
    if (startAt && endAt) return { startAt, endAt, flexibility: "flexible" };
  }
  return { startAt: null, endAt: null, flexibility: "flexible" };
}

function looksConflicting(text: string): boolean {
  return /bentrok|konflik|tergeser|menabrak|tabrak/i.test(text);
}

function flexibilityFromText(text: string | null | undefined): HybridFlexibility | null {
  if (!text) return null;
  if (/\b(fleksibel|flexible)\b/i.test(text)) return "flexible";
  if (/\b(tetap|fixed)\b/i.test(text)) return "fixed";
  return null;
}

function flexibilityOfProposal(proposal: AssistantProposal): HybridFlexibility {
  const kindDiff = proposal.diff.find((item) =>
    /jenis|kind|block_kind/i.test(`${item.field} ${item.label}`)
  );
  return (
    flexibilityFromText(kindDiff?.after) ??
    flexibilityFromText(proposal.summary) ??
    (proposal.action_type === "schedule_direct_block" ? "flexible" : "fixed")
  );
}

function titleFromReceiptSummary(summary: string | undefined): string | null {
  if (!summary) return null;
  const match = summary.match(/^(.+?)\s*\((?:Tetap|Fleksibel|fixed|flexible)\)\s+tercatat\b/i);
  const title = match?.[1]?.trim();
  return title && title.length > 0 ? title : null;
}

function flexibilityOfChange(change: AgentCaptureAppliedChange | undefined): HybridFlexibility {
  return change?.after?.kind === "fixed" ? "fixed" : "flexible";
}

export function askUserQuestionsFromCapture(
  questions: AgentCaptureQuestion[]
): AskUserCardQuestion[] {
  return questions.map((question) => ({
    id: question.id,
    prompt: question.question,
    options: question.options,
    allowCustom: true
  }));
}

export function askUserQuestionsFromCore(
  questions: AskUserQuestion[]
): AskUserCardQuestion[] {
  return questions.map((question) => ({
    id: question.id,
    prompt: question.prompt,
    options: question.options,
    allowCustom: question.allow_custom
  }));
}

export function receiptFromCapture(input: {
  receipt: AgentCaptureReceipt;
  appliedChanges: AgentCaptureAppliedChange[];
  proposals: AgentCaptureUnifiedProposal[];
  fallbackTitle?: string;
}): ReceiptCardModel {
  const { receipt, appliedChanges, proposals } = input;
  const change = appliedChanges.find((item) => item.receipt_id === receipt.receipt_id);
  const proposal =
    proposals.find((item) => item.id === receipt.proposal_id) ??
    (proposals.length === 1 ? proposals[0] : undefined);
  const range = change?.after
    ? {
        startAt: change.after.start_at,
        endAt: change.after.end_at,
        flexibility: flexibilityOfChange(change)
      }
    : firstRange(proposal?.payload ?? null);
  const title =
    change?.after?.title ??
    proposal?.title ??
    input.fallbackTitle ??
    receipt.summary ??
    "Perubahan tercatat";
  return {
    receiptId: receipt.receipt_id,
    title,
    startAt: range.startAt,
    endAt: range.endAt,
    flexibility: range.flexibility,
    kind: "event",
    status: receipt.status ?? "applied",
    summary: receipt.summary,
    undoable: Boolean(receipt.proposal_id),
    proposalId: receipt.proposal_id ?? null
  };
}

function kindOfProposal(proposal: AssistantProposal | null): ReceiptCardModel["kind"] {
  if (!proposal) return "event";
  if (
    proposal.action_type === "reschedule_plan" ||
    /blok strategi|rencana strategi/i.test(
      `${proposal.title} ${proposal.summary} ${proposal.diff
        .map((item) => `${item.label} ${item.after ?? ""}`)
        .join(" ")}`
    )
  ) {
    return "strategy_plan";
  }
  return proposal.schedule_diff && proposal.schedule_diff.changes.length > 0
    ? "schedule_change"
    : "event";
}

function appliedSummary(summary: string): string {
  return summary.replace(/\bmenunggu persetujuan\b\.?/gi, "sudah diterapkan.").trim();
}

function hasPendingSummary(summary: string | undefined): boolean {
  return Boolean(
    summary && /\b(menunggu persetujuan|menunggu approval|belum disetujui)\b/i.test(summary)
  );
}

export function isAppliedReceiptCard(receipt: ReceiptCardModel): boolean {
  if (receipt.status !== undefined && receipt.status !== "applied") return false;
  return !hasPendingSummary(receipt.summary);
}

function parseRangeFromDiff(after: string | null, before: string | null): {
  startAt: string | null;
  endAt: string | null;
} {
  const text = after ?? before ?? "";
  const match = text.match(
    /(\d{4}-\d{2}-\d{2}T[^\s]+)\s*[–-]\s*(\d{4}-\d{2}-\d{2}T[^\s]+)/
  );
  if (!match) return { startAt: null, endAt: null };
  return { startAt: match[1] ?? null, endAt: match[2] ?? null };
}

export function receiptFromAssistant(
  receipt: AssistantReceipt,
  proposals: AssistantProposal[]
): ReceiptCardModel {
  const proposal = proposals.find((item) => item.id === receipt.proposal_id) ?? null;
  const changed = proposal?.schedule_diff?.changes.find((item) => item.after !== null);
  const diffRange = parseRangeFromDiff(
    proposal?.diff.find((item) => /waktu|jadwal/i.test(item.label))?.after ?? null,
    proposal?.diff.find((item) => /waktu|jadwal/i.test(item.label))?.before ?? null
  );
  const startAt = changed?.after?.start_at ?? diffRange.startAt;
  const endAt = changed?.after?.end_at ?? diffRange.endAt;
  const kind = kindOfProposal(proposal);
  const status = receipt.status ?? "applied";
  return {
    receiptId: receipt.receipt_id,
    title:
      proposal?.title ??
      titleFromReceiptSummary(receipt.summary) ??
      receipt.summary ??
      "Perubahan tercatat",
    startAt,
    endAt,
    flexibility:
      flexibilityFromText(receipt.summary) ??
      (proposal ? flexibilityOfProposal(proposal) : null) ??
      "fixed",
    kind,
    status,
    summary:
      status === "applied" && receipt.summary
        ? appliedSummary(receipt.summary)
        : receipt.summary,
    undoable: Boolean(receipt.proposal_id),
    proposalId: receipt.proposal_id ?? null
  };
}

/** Receipt card data for an already applied proposal loaded from a session. */
export function receiptFromProposal(proposal: AssistantProposal): ReceiptCardModel {
  const changed = proposal.schedule_diff?.changes.find((item) => item.after !== null);
  const diffRange = parseRangeFromDiff(
    proposal.diff.find((item) => /waktu|jadwal/i.test(item.label))?.after ?? null,
    proposal.diff.find((item) => /waktu|jadwal/i.test(item.label))?.before ?? null
  );
  const kind = kindOfProposal(proposal);
  const status = proposal.status === "approved" ? "applied" : "pending";
  return {
    receiptId: `proposal:${proposal.id}`,
    title: proposal.title,
    startAt: changed?.after?.start_at ?? diffRange.startAt,
    endAt: changed?.after?.end_at ?? diffRange.endAt,
    flexibility: flexibilityOfProposal(proposal),
    kind,
    status,
    summary:
      proposal.status === "approved"
        ? appliedSummary(proposal.summary)
        : proposal.summary,
    undoable: proposal.status === "approved" && proposal.can_undo,
    proposalId: proposal.id
  };
}

function receiptMatchesProposal(receipt: ReceiptCardModel, proposal: AssistantProposal): boolean {
  const title = proposal.title.trim().toLowerCase();
  if (!title) return false;
  const summary = (receipt.summary ?? "").toLowerCase();
  if (summary.startsWith(`${title} (`) || summary.includes(`"${title}"`)) return true;
  const haystack = `${receipt.title} ${receipt.summary ?? ""}`.toLowerCase();
  return haystack.includes(title);
}

function sameReceiptCard(left: ReceiptCardModel, right: ReceiptCardModel): boolean {
  return (
    left.receiptId === right.receiptId &&
    left.title === right.title &&
    left.startAt === right.startAt &&
    left.endAt === right.endAt &&
    left.flexibility === right.flexibility &&
    left.kind === right.kind &&
    left.status === right.status &&
    left.summary === right.summary &&
    left.undoable === right.undoable &&
    left.proposalId === right.proposalId
  );
}

/**
 * Reconciles ephemeral SSE receipts with approved auto-applied proposals from
 * the same turn. Matches by proposal id first, then by the event title embedded
 * in the receipt summary, enriches missing date/kind fields, and keeps at most
 * one card per applied proposal.
 */
export function reconcileReceiptCards(
  receipts: readonly ReceiptCardModel[],
  proposals: readonly AssistantProposal[]
): ReceiptCardModel[] {
  const applicable = receipts.filter(isAppliedReceiptCard);
  if (applicable.length === 0) return [];
  if (proposals.length === 0) return [...applicable];
  const approved = proposals.filter((proposal) => proposal.status === "approved");
  if (approved.length === 0) return [...applicable];
  const claimed = new Set<string>();
  for (const receipt of applicable) {
    if (receipt.proposalId && approved.some((proposal) => proposal.id === receipt.proposalId)) {
      claimed.add(receipt.proposalId);
    }
  }
  let changed = applicable.length !== receipts.length;
  const seen = new Set<string>();
  const next: ReceiptCardModel[] = [];
  for (const receipt of applicable) {
    let proposal = receipt.proposalId
      ? approved.find((item) => item.id === receipt.proposalId)
      : undefined;
    if (!proposal && !receipt.proposalId) {
      proposal = approved.find(
        (item) => !claimed.has(item.id) && receiptMatchesProposal(receipt, item)
      );
      if (proposal) claimed.add(proposal.id);
    }
    if (!proposal) {
      next.push(receipt);
      continue;
    }
    if (seen.has(proposal.id)) {
      changed = true;
      continue;
    }
    seen.add(proposal.id);
    const modeled = receiptFromProposal(proposal);
    const merged: ReceiptCardModel = {
      receiptId: receipt.receiptId,
      title: proposal.title,
      startAt: receipt.startAt ?? modeled.startAt,
      endAt: receipt.endAt ?? modeled.endAt,
      flexibility:
        flexibilityFromText(receipt.summary) ??
        flexibilityFromText(receipt.title) ??
        modeled.flexibility,
      kind: modeled.kind,
      status: "applied",
      summary:
        receipt.summary && receipt.summary.trim().length > 0
          ? appliedSummary(receipt.summary)
          : modeled.summary,
      undoable: receipt.undoable || modeled.undoable,
      proposalId: proposal.id
    };
    if (!sameReceiptCard(receipt, merged)) changed = true;
    next.push(merged);
  }
  if (next.length !== applicable.length) changed = true;
  return changed ? next : [...receipts];
}

function blocksFromPayload(payload: Record<string, unknown>): ProposalPreviewBlockModel[] {
  const blocks = Array.isArray(payload.blocks) ? payload.blocks : [];
  return blocks
    .map((raw, index): ProposalPreviewBlockModel | null => {
      const block = asRecord(raw);
      if (!block) return null;
      const title = asString(block.title);
      if (!title) return null;
      return {
        id: `${index}:${title}`,
        title,
        startAt: asString(block.start_at),
        endAt: asString(block.end_at),
        reason: asString(block.reason) ?? "Dijadwalkan oleh AI.",
        enabledByDefault: true,
        editable: true
      } satisfies ProposalPreviewBlockModel;
    })
    .filter((block): block is ProposalPreviewBlockModel => block !== null);
}

function anchorFromDiff(
  entries: Array<{ label: string; after: string | null }>
): ProposalPreviewModel["anchorEvent"] {
  const entry = entries.find((item) => /acara inti|anchor/i.test(item.label));
  if (!entry?.after) return null;
  const match = entry.after.match(
    /^(.*?)\s+(\d{4}-\d{2}-\d{2}T[^\s]+)\s*[–-]\s*(\d{4}-\d{2}-\d{2}T[^\s]+)$/
  );
  if (!match) return null;
  return {
    title: (match[1] ?? "Acara").trim(),
    startAt: match[2]!,
    endAt: match[3]!
  };
}

function anchorFromPayload(
  payload: Record<string, unknown>
): ProposalPreviewModel["anchorEvent"] {
  const anchor = asRecord(payload.anchor_event);
  if (!anchor) return null;
  const title = asString(anchor.title);
  const startAt = asString(anchor.start_at);
  const endAt = asString(anchor.end_at);
  if (!title || !startAt || !endAt) return null;
  return { title, startAt, endAt };
}

export function proposalPreviewFromCapture(
  proposal: AgentCaptureProposalView,
  unifiedProposal?: AgentCaptureUnifiedProposal
): ProposalPreviewModel {
  const payload = unifiedProposal?.payload ?? null;
  const kind: ProposalPreviewModel["kind"] =
    unifiedProposal?.kind ??
    (payload && Array.isArray(payload.blocks) ? "strategy_plan" : "event");
  const payloadBlocks = payload ? blocksFromPayload(payload) : [];
  const fallbackBlock: ProposalPreviewBlockModel | null =
    proposal.start_at && proposal.end_at
      ? {
          id: "capture:primary",
          title: proposal.title,
          startAt: proposal.start_at,
          endAt: proposal.end_at,
          reason:
            proposal.assumptions[0] ??
            proposal.notes ??
            "Blok ini disusun dari usulan AI.",
          enabledByDefault: true,
          editable: true
        }
      : null;
  const blocks =
    payloadBlocks.length > 0 ? payloadBlocks : fallbackBlock ? [fallbackBlock] : [];
  const combinedText = `${unifiedProposal?.title ?? proposal.title} ${
    unifiedProposal?.summary ?? proposal.notes
  }`;
  return {
    proposalId: unifiedProposal?.id ?? proposal.title,
    title: unifiedProposal?.title ?? proposal.title,
    summary: unifiedProposal?.summary ?? proposal.notes,
    kind,
    anchorEvent:
      (payload ? anchorFromPayload(payload) : null) ??
      anchorFromDiff(unifiedProposal?.diff ?? []),
    blocks,
    hasConflict: looksConflicting(combinedText),
    displacedCount: 0
  };
}

export function proposalPreviewFromAssistant(
  proposal: AssistantProposal
): ProposalPreviewModel {
  const changes = proposal.schedule_diff?.changes ?? [];
  const scheduleBlocks: ProposalPreviewBlockModel[] = changes.map((change, index) => ({
    id: `${proposal.id}:${change.key || index}`,
    title: change.title,
    startAt: change.after?.start_at ?? change.before?.start_at ?? null,
    endAt: change.after?.end_at ?? change.before?.end_at ?? null,
    reason:
      change.change === "moved"
        ? "Jadwal digeser agar tidak bentrok dengan blok lain."
        : change.change === "added"
          ? "Blok baru ditambahkan ke kalender."
          : change.change === "removed"
            ? "Blok lama akan dihapus."
            : "Jadwal tetap, hanya ikut ditampilkan.",
    enabledByDefault: change.change !== "removed",
    editable: change.after !== null
  }));
  const diffBlocks: ProposalPreviewBlockModel[] = proposal.diff
    .filter((entry) => !/acara inti|anchor/i.test(entry.label))
    .map((entry, index) => ({
      id: `${proposal.id}:diff:${index}`,
      title: entry.label,
      startAt: null,
      endAt: null,
      reason: entry.after ?? entry.before ?? proposal.summary,
      enabledByDefault: true
    }));
  const blocks = scheduleBlocks.length > 0 ? scheduleBlocks : diffBlocks;
  const kind: ProposalPreviewModel["kind"] =
    proposal.action_type === "reschedule_plan"
      ? "strategy_plan"
      : changes.length > 0
        ? "schedule_change"
        : "event";
  const movedCount = changes.filter((change) => change.change === "moved").length;
  return {
    proposalId: proposal.id,
    title: proposal.title,
    summary: proposal.summary,
    kind,
    anchorEvent: anchorFromDiff(proposal.diff),
    blocks,
    hasConflict: looksConflicting(`${proposal.title} ${proposal.summary}`) || movedCount > 0,
    displacedCount: movedCount
  };
}
