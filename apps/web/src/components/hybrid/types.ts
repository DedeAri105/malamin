export type HybridFlexibility = "fixed" | "flexible";

/** Normalized data for the slim "Tercatat" receipt card. */
export interface ReceiptCardModel {
  receiptId: string;
  title: string;
  startAt: string | null;
  endAt: string | null;
  flexibility: HybridFlexibility;
  kind?: "event" | "strategy_plan" | "schedule_change";
  status?: "applied" | "pending" | "rejected" | "failed";
  summary?: string;
  undoable: boolean;
  proposalId: string | null;
}

export interface AskUserCardQuestion {
  id: string;
  prompt: string;
  options?: string[];
  allowCustom: boolean;
}

export interface ProposalPreviewBlockModel {
  id: string;
  title: string;
  startAt: string | null;
  endAt: string | null;
  reason: string;
  enabledByDefault: boolean;
  editable?: boolean;
}

export interface ProposalPreviewAnchorModel {
  title: string;
  startAt: string;
  endAt: string;
}

export type ProposalPreviewKind = "strategy_plan" | "event" | "schedule_change";

/** Normalized data shared by the strategy-plan and conflict proposal cards. */
export interface ProposalPreviewModel {
  proposalId: string;
  title: string;
  summary: string;
  kind: ProposalPreviewKind;
  anchorEvent: ProposalPreviewAnchorModel | null;
  blocks: ProposalPreviewBlockModel[];
  hasConflict: boolean;
  displacedCount: number;
}

export interface ProposalApplySelection {
  blockIds: string[];
  times: Record<string, { startAt: string; endAt: string }>;
}
