import { DateTime } from "luxon";
import { z } from "./zod";

export const utcDateTimeSchema = z.string().datetime({ offset: false });
const localDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const localTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const idSchema = z.string().min(1).max(128);

export const tagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(32)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u);

export const tagsSchema = z
  .array(tagSchema)
  .max(8)
  .transform((items) => Array.from(new Set(items)));

export const taskStatusSchema = z.enum([
  "draft",
  "scheduled",
  "active",
  "completed",
  "archived"
]);

export const taskDraftStatusSchema = z.enum([
  "draft",
  "incomplete",
  "ready",
  "staged",
  "discarded"
]);

export const prioritySchema = z.enum(["low", "medium", "high"]);
export const energySchema = z.enum(["low", "medium", "high"]);
export const commitmentStatusSchema = z.enum(["active", "cancelled"]);

const blockKindSchema = z.enum(["fixed", "flexible"]);

const errorCodeSchema = z.enum([
  "INVALID_REQUEST",
  "AUTH_REQUIRED",
  "SESSION_EXPIRED",
  "OUT_OF_SCOPE_INTENT",
  "NOT_FOUND",
  "CONTEXT_VERSION_CONFLICT",
  "APPROVAL_REQUIRED",
  "CONSTRAINT_VIOLATION",
  "SYNC_CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "PLAN_EXPIRED",
  "INVALID_TIME_WINDOW",
  "VALIDATION_FAILED",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
  "PROVIDER_UNAVAILABLE",
  "PROVIDER_NOT_CONFIGURED",
  "INTEGRATION_AUTH_REQUIRED",
  "STORAGE_FAILURE"
]);

export const errorEnvelopeSchema = z.object({
  code: errorCodeSchema,
  message: z.string(),
  retryable: z.boolean(),
  details: z.record(z.string(), z.unknown()).default({}),
  requestId: z.string()
});

export const registerSchema = z.object({
  display_name: z.string().trim().min(1).max(80),
  timezone: z.string().min(1).max(64),
  pin: z.string().regex(/^\d{6,12}$/)
});

export const loginSchema = z.object({
  display_name: z.string().trim().min(1).max(80),
  pin: z.string().regex(/^\d{6,12}$/)
});

export const changePinRequestSchema = z.object({
  current_pin: z.string().regex(/^\d{6,12}$/),
  new_pin: z.string().regex(/^\d{6,12}$/)
});

export const resetAccountConfirmationText = "HAPUS SEMUA DATA" as const;

export const resetAccountRequestSchema = z.object({
  pin: z.string().regex(/^\d{6,12}$/),
  confirmation_text: z.literal(resetAccountConfirmationText)
});

export const resetAccountResponseSchema = z.object({
  reset: z.literal(true)
});

export const authStatusResponseSchema = z.object({
  account_exists: z.boolean()
});

export const accountSchema = z.object({
  id: idSchema,
  display_name: z.string(),
  timezone: z.string(),
  onboarding_completed: z.boolean(),
  version: z.number().int().positive(),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

export const sessionResponseSchema = z.object({
  token: z.string(),
  expires_at: utcDateTimeSchema,
  account: accountSchema
});

const planningDefaultsSchema = z.object({
  default_session_minutes: z.number().int().min(5).max(240),
  break_minutes: z.number().int().min(0).max(120)
});

export const tagSummarySchema = z.object({
  tag: z.string(),
  count: z.number().int().positive()
});

export const tagsListResponseSchema = z.object({
  items: z.array(tagSummarySchema)
});

export const taskDraftSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  title: z.string(),
  tags: z.array(z.string()),
  deadline: utcDateTimeSchema.nullable(),
  estimate_minutes: z.number().int().min(5).max(1440).nullable(),
  progress: z.number().int().min(0).max(100),
  priority: prioritySchema,
  energy_requirement: energySchema,
  commitment_id: idSchema.nullable(),
  notes: z.string(),
  missing_fields: z.array(z.string()),
  assumed_fields: z.array(z.string()),
  source: z.enum(["manual", "capture", "import"]),
  status: taskDraftStatusSchema,
  version: z.number().int().positive(),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

export const createTaskDraftSchema = z.object({
  title: z.string().trim().min(1).max(240),
  tags: tagsSchema.optional(),
  deadline: utcDateTimeSchema.nullable().optional(),
  estimate_minutes: z.number().int().min(5).max(1440).nullable().optional(),
  progress: z.number().int().min(0).max(100).optional(),
  priority: prioritySchema.optional(),
  energy_requirement: energySchema.optional().default("medium"),
  commitment_id: idSchema.nullable().optional(),
  notes: z.string().max(4000).optional(),
  source: z.enum(["manual", "capture", "import"]).optional()
});

export const updateTaskDraftSchema = z
  .object({
    title: z.string().trim().min(1).max(240).optional(),
    tags: tagsSchema.optional(),
    deadline: utcDateTimeSchema.nullable().optional(),
    estimate_minutes: z.number().int().min(5).max(1440).nullable().optional(),
    progress: z.number().int().min(0).max(100).optional(),
    priority: prioritySchema.optional(),
    energy_requirement: energySchema.optional(),
    commitment_id: idSchema.nullable().optional(),
    notes: z.string().max(4000).optional(),
    status: taskDraftStatusSchema.optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Minimal satu field harus diubah"
  });

export const updateTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(240).optional(),
    tags: tagsSchema.optional(),
    deadline: utcDateTimeSchema.nullable().optional(),
    estimate_minutes: z.number().int().min(5).max(1440).nullable().optional(),
    priority: prioritySchema.optional(),
    notes: z.string().max(4000).optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Minimal satu field harus diubah"
  });

export const taskSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  origin_draft_id: idSchema,
  tags: z.array(z.string()),
  title: z.string(),
  deadline: utcDateTimeSchema.nullable(),
  estimate_minutes: z.number().int().min(5).max(1440).nullable(),
  progress: z.number().int().min(0).max(100),
  priority: prioritySchema,
  energy_requirement: energySchema,
  commitment_id: idSchema.nullable(),
  notes: z.string(),
  source: z.enum(["manual", "capture", "import"]),
  status: taskStatusSchema,
  version: z.number().int().positive(),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

const focusProfileSchema = z.object({
  focus_start: localTimeSchema.optional(),
  focus_end: localTimeSchema.optional(),
  preferred_session_minutes: z.number().int().min(5).max(240).optional(),
  preferred_break_minutes: z.number().int().min(1).max(120).optional()
});

const availabilityWindowSchema = z
  .object({
    day: z.number().int().min(0).max(6),
    start: localTimeSchema,
    end: localTimeSchema
  })
  .refine((value) => value.start !== value.end, {
    message: "Window availability tidak boleh berdurasi nol."
  });

export const availabilitySchema = z.object({
  id: idSchema,
  account_id: idSchema,
  timezone: z.string(),
  sleep_start: localTimeSchema,
  sleep_end: localTimeSchema,
  quiet_hours_start: localTimeSchema,
  quiet_hours_end: localTimeSchema,
  weekly_windows: z.array(availabilityWindowSchema),
  ...focusProfileSchema.shape,
  version: z.number().int().positive(),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

export const saveAvailabilitySchema = z.object({
  timezone: z.string().min(1).max(64),
  sleep_start: localTimeSchema,
  sleep_end: localTimeSchema,
  quiet_hours_start: localTimeSchema,
  quiet_hours_end: localTimeSchema,
  weekly_windows: z.array(availabilityWindowSchema).max(21),
  ...focusProfileSchema.shape
});

export const commitmentSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  title: z.string(),
  start_at: utcDateTimeSchema,
  end_at: utcDateTimeSchema,
  source: z.enum(["manual", "calendar", "import"]),
  status: commitmentStatusSchema,
  block_kind: blockKindSchema.optional(),
  version: z.number().int().positive(),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

export const createCommitmentSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    start_at: utcDateTimeSchema,
    end_at: utcDateTimeSchema,
    source: z.enum(["manual", "calendar", "import"]).optional(),
    block_kind: blockKindSchema.default("fixed")
  })
  .refine((value) => DateTime.fromISO(value.end_at).toMillis() > DateTime.fromISO(value.start_at).toMillis(), {
    message: "end_at harus setelah start_at"
  });

export const updateCommitmentSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    start_at: utcDateTimeSchema.optional(),
    end_at: utcDateTimeSchema.optional(),
    block_kind: blockKindSchema.optional()
  })
  .refine(
    (value) =>
      value.start_at === undefined ||
      value.end_at === undefined ||
      DateTime.fromISO(value.end_at).toMillis() > DateTime.fromISO(value.start_at).toMillis(),
    { message: "end_at harus setelah start_at" }
  )
  .refine((value) => Object.keys(value).length > 0, {
    message: "Minimal satu field harus diubah"
  });

export const timeResolutionSchema = z.object({
  resolution_id: idSchema,
  status: z.enum(["resolved", "needs_clarification", "invalid"]),
  start_at: utcDateTimeSchema.nullable(),
  end_at: utcDateTimeSchema.nullable(),
  timezone: z.string(),
  source_window: z.enum(["explicit", "availability", "routine", "now"]).nullable(),
  assumptions: z.array(z.string()),
  requires_confirmation: z.boolean()
});


const createCaptureRequestSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  timezone: z.string().min(1).max(64),
  now: utcDateTimeSchema.optional(),
  source: z.enum(["web", "mobile", "import"]).optional(),
  clarification_id: idSchema.optional(),
  answers: z
    .record(z.string().trim().min(1).max(128), z.string().trim().min(1).max(1000))
    .optional()
});

const clarificationQuestionCodeSchema = z.enum([
  "MISSING_DEADLINE",
  "MISSING_ESTIMATE",
  "AMBIGUOUS_TIME_WINDOW",
  "CLARIFY_DETAILS"
]);

const clarificationQuestionFieldSchema = z.enum([
  "deadline",
  "estimate_minutes",
  "time_window",
  "notes"
]);

export const captureClarificationQuestionSchema = z.object({
  id: idSchema,
  code: clarificationQuestionCodeSchema,
  question: z.string().min(1).max(300),
  field: clarificationQuestionFieldSchema,
  options: z.array(z.string().trim().min(1).max(120)).max(5).optional()
});

const aiIntentSchema = z.enum([
  "capture_task",
  "clarify_task",
  "propose_preparation",
  "propose_plan",
  "explain_plan",
  "apply_plan",
  "record_outcome",
  "replan",
  "schedule_reminder",
  "manage_preference",
  "export_data",
  "out_of_scope"
]);

const aiCredentialTypeSchema = z.enum(["api_key", "oauth"]);

export const aiVerificationStatusSchema = z.enum(["untested", "verified", "failed"]);

export const aiErrorCategorySchema = z.enum(["auth", "model", "network", "rate_limit", "app_error"]);

export const aiProviderCredentialStatusSchema = z.object({
  provider: z.string().min(1).max(128),
  type: aiCredentialTypeSchema,
  configured: z.boolean(),
  verification_status: aiVerificationStatusSchema.optional(),
  verified_at: utcDateTimeSchema.nullable().optional(),
  last_error_category: aiErrorCategorySchema.nullable().optional(),
  last_latency_ms: z.number().int().nonnegative().nullable().optional()
});

const thinkingLevelSchema = z.enum(["off", "low", "medium", "high"]);

export const aiSelectionModeSchema = z.enum(["auto", "manual"]);

export const aiParameterOverridesSchema = z.object({
  temperature: z.number().optional(),
  max_output_tokens: z.number().int().optional(),
  thinking_level: thinkingLevelSchema.optional()
});

export const aiSelectionSchema = z.object({
  provider: z.string().min(1).max(128),
  model: z.string().min(1).max(200),
  mode: aiSelectionModeSchema.optional(),
  overrides: aiParameterOverridesSchema.optional()
});

export const aiStatusResponseSchema = z.object({
  providers: z.array(aiProviderCredentialStatusSchema),
  selection: aiSelectionSchema.nullable()
});

export const aiProvidersResponseSchema = z.object({
  providers: z.array(z.string().min(1))
});

export const aiModelInfoSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  contextWindow: z.number().int().nonnegative(),
  reasoning: z.boolean().optional()
});

export const aiModelsResponseSchema = z.object({
  provider: z.string().min(1),
  models: z.array(aiModelInfoSchema),
  source: z.enum(["live", "fallback"]).optional(),
  fetched_at: utcDateTimeSchema.nullable().optional(),
  warning: z.string().max(300).optional()
});

export const aiConnectionTestRequestSchema = z.object({
  provider: z.string().min(1).max(128),
  model: z.string().min(1).max(200)
});

export const aiConnectionTestResponseSchema = z.object({
  provider: z.string().min(1).max(128),
  model: z.string().min(1).max(200),
  status: z.enum([
    "connected",
    "rate_limited",
    "auth",
    "model_access_disabled",
    "model_unavailable",
    "timeout",
    "provider_error"
  ]),
  category: aiErrorCategorySchema.optional(),
  latency_ms: z.number().int().nonnegative().optional(),
  verified: z.boolean().optional(),
  message: z.string().min(1).max(300),
  checked_at: utcDateTimeSchema
});

export const putAiCredentialRequestSchema = z
  .object({
    api_key: z.string().trim().min(1).max(4096).optional(),
    base_url: z.string().trim().url().max(512).optional()
  })
  .refine((value) => value.api_key !== undefined || value.base_url !== undefined, {
    message: "api_key atau base_url wajib diisi"
  });

export const deleteAiCredentialResponseSchema = z.object({
  provider: z.string().min(1),
  configured: z.literal(false)
});

export const capturePreparationStepSchema = z.object({
  title: z.string().min(1).max(240),
  description: z.string().max(1000),
  estimated_minutes: z.number().int().min(5).max(1440),
  order: z.number().int().min(1),
  energy_requirement: energySchema.optional().default("medium"),
  source: z.literal("ai_proposal"),
  needs_confirmation: z.literal(true)
});

export const capturePreparationProposalSchema = z.object({
  source: z.literal("ai_proposal"),
  status: z.literal("proposed"),
  steps: z.array(capturePreparationStepSchema).min(1).max(20)
});

const captureProviderStatusSchema = z.enum([
  "not_used",
  "not_configured",
  "used",
  "partial",
  "unavailable"
]);

const captureProviderErrorSchema = z.object({
  code: z.enum([
    "rate_limited",
    "auth",
    "model_access_disabled",
    "model_unavailable",
    "timeout",
    "internal_error",
    "provider_error"
  ]),
  message: z.string().max(300)
});

const captureActivitySchema = z.object({
  stage: z.enum([
    "reading_input",
    "resolving_time",
    "reading_context",
    "preparing_draft",
    "finalizing"
  ]),
  label: z.string().min(1).max(120)
});

const captureResponseSchema = z.object({
  disposition: z.enum(["draft_created", "needs_clarification", "out_of_scope"]),
  intent: aiIntentSchema,
  provider_status: captureProviderStatusSchema,
  provider_error: captureProviderErrorSchema.nullable(),
  clarification_id: idSchema.nullable(),
  questions: z.array(captureClarificationQuestionSchema).max(3),
  expires_at: utcDateTimeSchema.nullable(),
  explanation: z.string().nullable(),
  nearest_action: z.string().nullable(),
  draft: taskDraftSchema.nullable(),
  proposal: capturePreparationProposalSchema.nullable(),
  applied_commitment: commitmentSchema.nullable().optional(),
  expected_context_version: z.number().int().positive().nullable().optional(),
  assumptions: z.array(z.string()),
  requires_confirmation: z.boolean(),
  clarification_questions: z.array(z.string()).max(3),
  tools_used: z.array(z.string())
});

const captureUndoRequestSchema = z.object({
  expected_context_version: z.number().int().positive()
});

const captureUndoResponseSchema = z.object({
  draft_id: idSchema,
  commitment_id: idSchema.nullable(),
  context_version: z.number().int().positive()
});

export const deviceSessionSchema = z.object({
  id: idSchema,
  device_name: z.string(),
  platform: z.string(),
  is_current: z.boolean(),
  created_at: utcDateTimeSchema,
  last_used_at: utcDateTimeSchema,
  expires_at: utcDateTimeSchema,
  revoked_at: utcDateTimeSchema.nullable()
});

export const pairDeviceSchema = z.object({
  device_name: z.string().trim().min(1).max(80),
  display_name: z.string().trim().min(1).max(80),
  pin: z.string().regex(/^\d{6,12}$/)
});

export const createPairingTokenResponseSchema = z.object({
  token: z.string().min(1),
  expires_at: utcDateTimeSchema,
  pairing_url_hint: z.string().min(1).max(500).optional()
});

export const exchangePairingTokenRequestSchema = z.object({
  token: z.string().trim().min(1).max(512),
  device_name: z.string().trim().min(1).max(80).optional()
});

export const bootstrapSchema = z.object({
  account: accountSchema,
  availability: availabilitySchema.nullable(),
  commitments: z.array(commitmentSchema),
  active_session: z
    .object({
      id: idSchema,
      device_name: z.string(),
      created_at: utcDateTimeSchema,
      expires_at: utcDateTimeSchema
    })
    .nullable()
});

// --- Deterministic Planning, Approval, Revision, Reminder ---

const preparationStepStatusSchema = z.enum([
  "proposed",
  "confirmed",
  "scheduled",
  "completed",
  "skipped"
]);

const preparationStepSourceSchema = z.enum(["ai_proposal", "template", "user"]);

const preparationProposalStatusSchema = z.enum(["proposed", "confirmed", "discarded"]);

const planDraftStatusSchema = z.enum([
  "draft",
  "awaiting_approval",
  "rejected",
  "expired",
  "applied"
]);

const approvalStatusSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "expired",
  "consumed"
]);

export const planRevisionStatusSchema = z.enum(["active", "superseded"]);

export const reminderStatusSchema = z.enum([
  "scheduled",
  "snoozed",
  "delivered",
  "dismissed",
  "cancelled",
  "failed"
]);

const reminderKindSchema = z.enum(["session_start", "deadline_approaching"]);

const planDecisionSchema = z.enum(["approve", "request_changes", "reject"]);

export const planDistributionModeSchema = z.enum(["auto", "same_day", "spread_days"]);

const strategyAnchorEventSchema = z.object({
  kind: z.literal("fixed").default("fixed"),
  title: z.string().trim().min(1).max(160),
  start_at: utcDateTimeSchema,
  end_at: utcDateTimeSchema
});

export const strategyBlockSchema = z.object({
  title: z.string().trim().min(1).max(160),
  start_at: utcDateTimeSchema,
  end_at: utcDateTimeSchema,
  reason: z.string().trim().min(1).max(500),
  order: z.number().int().nonnegative()
});

export const strategyPlanSchema = z.object({
  anchor_event: strategyAnchorEventSchema.optional(),
  blocks: z.array(strategyBlockSchema).max(200)
});

export const planningWindowSchema = z.object({
  start_at: utcDateTimeSchema,
  end_at: utcDateTimeSchema,
  timezone: z.string().min(1).max(64)
});

export const plannerPolicySchema = z
  .object({
    min_session_minutes: z.number().int().min(5).max(240),
    max_session_minutes: z.number().int().min(5).max(240),
    break_minutes: z.number().int().min(0).max(120),
    min_lead_time_minutes: z.number().int().min(0).max(120)
  })
  .refine((value) => value.max_session_minutes >= value.min_session_minutes, {
    message: "max_session_minutes harus lebih besar atau sama dengan min_session_minutes."
  });

export const preparationStepSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  proposal_id: idSchema,
  task_id: idSchema,
  title: z.string(),
  description: z.string(),
  estimated_minutes: z.number().int().min(5).max(1440),
  order: z.number().int().min(1),
  status: preparationStepStatusSchema,
  energy_requirement: energySchema,
  source: preparationStepSourceSchema,
  needs_confirmation: z.boolean(),
  version: z.number().int().positive(),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

export const preparationProposalSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  task_id: idSchema,
  source: preparationStepSourceSchema,
  status: preparationProposalStatusSchema,
  steps: z.array(preparationStepSchema),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

export const createPreparationStepInputSchema = z.object({
  title: z.string().trim().min(1).max(240),
  description: z.string().max(1000).optional(),
  estimated_minutes: z.number().int().min(5).max(1440),
  order: z.number().int().min(1).optional(),
  energy_requirement: energySchema.optional().default("medium")
});

export const createPreparationProposalSchema = z.object({
  task_id: idSchema,
  source: preparationStepSourceSchema.optional(),
  steps: z.array(createPreparationStepInputSchema).min(1).max(20).optional()
});

export const updatePreparationStepSchema = z
  .object({
    title: z.string().trim().min(1).max(240).optional(),
    description: z.string().max(1000).optional(),
    estimated_minutes: z.number().int().min(5).max(1440).optional(),
    order: z.number().int().min(1).optional(),
    energy_requirement: energySchema.optional(),
    status: z.enum(["proposed", "confirmed", "skipped"]).optional(),
    needs_confirmation: z.boolean().optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Minimal satu field harus diubah"
  });

export const planDraftInputStepSchema = z.object({
  id: idSchema,
  task_id: idSchema,
  title: z.string().trim().min(1).max(240),
  estimated_minutes: z.number().int().min(5).max(1440),
  order: z.number().int().min(1),
  energy_requirement: energySchema.optional().default("medium")
});

export const sessionOverrideSchema = z.object({
  task_id: idSchema,
  preparation_step_id: idSchema.nullable(),
  start_at: utcDateTimeSchema
});

export const planSessionSchema = z.object({
  id: idSchema,
  task_id: idSchema,
  preparation_step_id: idSchema.nullable(),
  title: z.string(),
  start_at: utcDateTimeSchema,
  end_at: utcDateTimeSchema,
  duration_minutes: z.number().int().positive(),
  chunk_index: z.number().int().positive(),
  chunk_count: z.number().int().positive(),
  energy_requirement: energySchema,
  reason: z.string().min(1)
});

export const planConflictCodeSchema = z.enum([
  "WINDOW_TOO_SHORT",
  "DEADLINE_VIOLATION",
  "INSUFFICIENT_CAPACITY",
  "NO_AVAILABLE_SLOTS",
  "COMMITMENT_CONFLICT",
  "PINNED_CONFLICT",
  "PRIORITY_OVERRIDE"
]);

export const planConflictSchema = z.object({
  code: planConflictCodeSchema,
  message: z.string(),
  task_id: idSchema.nullable(),
  preparation_step_id: idSchema.nullable(),
  severity: z.enum(["blocking", "warning"]),
  details: z.record(z.string(), z.unknown()).default({})
});

const planAlternativeActionSchema = z.enum([
  "extend_window",
  "adjust_estimate",
  "edit_steps",
  "defer_lower_priority",
  "add_availability",
  "reduce_min_session"
]);

export const planAlternativeSchema = z.object({
  action: planAlternativeActionSchema,
  label: z.string(),
  description: z.string(),
  details: z.record(z.string(), z.unknown()).default({})
});

const planDiffEntrySchema = z.object({
  task_id: idSchema,
  preparation_step_id: idSchema.nullable(),
  title: z.string(),
  start_at: utcDateTimeSchema,
  end_at: utcDateTimeSchema
});

const planDiffSchema = z.object({
  before: z.array(planDiffEntrySchema),
  after: z.array(planDiffEntrySchema)
});

export const createPlanDraftSchema = z.object({
  task_ids: z.array(idSchema).min(1).max(50),
  preparation_steps: z.array(planDraftInputStepSchema).max(100).optional(),
  window: planningWindowSchema,
  current_energy: energySchema.optional().default("medium"),
  planning_mode: z.enum(["auto", "ai", "deterministic"]).optional().default("auto"),
  planning_note: z.string().trim().max(500).optional(),
  distribution: planDistributionModeSchema.optional(),
  session_overrides: z.array(sessionOverrideSchema).max(100).optional(),
  expected_context_version: z.number().int().positive().optional(),
  policy: z
    .object({
      min_session_minutes: z.number().int().min(5).max(240).optional(),
      max_session_minutes: z.number().int().min(5).max(240).optional(),
      break_minutes: z.number().int().min(0).max(120).optional(),
      min_lead_time_minutes: z.number().int().min(0).max(120).optional()
    })
    .optional()
});

export const planDraftSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  status: planDraftStatusSchema,
  planning_source: z.enum(["ai", "deterministic"]).optional().default("deterministic"),
  version: z.number().int().positive(),
  plan_hash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  expected_context_version: z.number().int().positive(),
  window: planningWindowSchema,
  current_energy: energySchema,
  distribution: planDistributionModeSchema.default("auto"),
  session_overrides: z.array(sessionOverrideSchema).max(100).default([]),
  task_ids: z.array(idSchema),
  preparation_steps: z.array(planDraftInputStepSchema),
  sessions: z.array(planSessionSchema),
  reasons: z.array(z.string()),
  assumptions: z.array(z.string()),
  conflicts: z.array(planConflictSchema),
  alternatives: z.array(planAlternativeSchema),
  diff: planDiffSchema,
  expires_at: utcDateTimeSchema,
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

export const approvalSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  draft_id: idSchema,
  plan_hash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  expected_context_version: z.number().int().positive(),
  scope: z.string(),
  status: approvalStatusSchema,
  approval_token: z.string().nullable(),
  expires_at: utcDateTimeSchema,
  decided_at: utcDateTimeSchema.nullable(),
  consumed_at: utcDateTimeSchema.nullable(),
  created_at: utcDateTimeSchema
});

export const planDecisionRequestSchema = z.object({
  decision: planDecisionSchema,
  plan_hash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  expected_context_version: z.number().int().positive(),
  approval_token: z.string().min(1).optional(),
  note: z.string().max(500).optional(),
  changes: z
    .object({
      window: planningWindowSchema.optional(),
      current_energy: energySchema.optional(),
      distribution: planDistributionModeSchema.optional(),
      session_overrides: z.array(sessionOverrideSchema).max(100).optional(),
      preparation_steps: z.array(planDraftInputStepSchema).max(100).optional(),
      policy: z
        .object({
          min_session_minutes: z.number().int().min(5).max(240).optional(),
          max_session_minutes: z.number().int().min(5).max(240).optional(),
          break_minutes: z.number().int().min(0).max(120).optional(),
          min_lead_time_minutes: z.number().int().min(0).max(120).optional()
        })
        .optional()
    })
    .optional()
});

export const planDecisionResponseSchema = z.object({
  draft: planDraftSchema,
  approval: approvalSchema.nullable()
});

export const applyPlanRequestSchema = z.object({
  draft_id: idSchema,
  plan_hash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  expected_context_version: z.number().int().positive(),
  approval_token: z.string().min(1)
});

export const planRevisionSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  revision_number: z.number().int().positive(),
  planning_source: z.enum(["ai", "deterministic"]).optional().default("deterministic"),
  source_draft_id: idSchema,
  approval_id: idSchema,
  plan_hash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  context_version: z.number().int().positive(),
  status: planRevisionStatusSchema,
  window: planningWindowSchema,
  task_ids: z.array(idSchema),
  preparation_steps: z.array(planDraftInputStepSchema),
  sessions: z.array(planSessionSchema),
  reasons: z.array(z.string()),
  assumptions: z.array(z.string()),
  created_at: utcDateTimeSchema,
  superseded_at: utcDateTimeSchema.nullable()
});

export const reminderSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  revision_id: idSchema,
  task_id: idSchema,
  preparation_step_id: idSchema.nullable(),
  session_id: idSchema.nullable(),
  kind: reminderKindSchema,
  title: z.string(),
  action_label: z.string(),
  scheduled_at: utcDateTimeSchema,
  next_attempt_at: utcDateTimeSchema,
  status: reminderStatusSchema,
  retry_count: z.number().int().min(0),
  version: z.number().int().positive(),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

export const applyPlanResponseSchema = z.object({
  revision: planRevisionSchema,
  reminders: z.array(reminderSchema),
  audit_event_id: idSchema
});

export const createReplanRequestSchema = z.object({
  reason: z.string().trim().min(1).max(500),
  task_ids: z.array(idSchema).min(1).max(50).optional(),
  preparation_steps: z.array(planDraftInputStepSchema).max(100).optional(),
  window: planningWindowSchema,
  current_energy: energySchema.optional().default("medium"),
  distribution: planDistributionModeSchema.optional(),
  session_overrides: z.array(sessionOverrideSchema).max(100).optional(),
  expected_context_version: z.number().int().positive().optional(),
  policy: z
    .object({
      min_session_minutes: z.number().int().min(5).max(240).optional(),
      max_session_minutes: z.number().int().min(5).max(240).optional(),
      break_minutes: z.number().int().min(0).max(120).optional(),
      min_lead_time_minutes: z.number().int().min(0).max(120).optional()
    })
    .optional()
});

export const snoozeReminderSchema = z
  .object({
    minutes: z.number().int().min(1).max(1440).optional(),
    until: utcDateTimeSchema.optional()
  })
  .refine((value) => value.minutes !== undefined || value.until !== undefined, {
    message: "Isi minutes atau until untuk menunda reminder."
  });

// --- Focus Sessions, Outcomes, and Daily Lifecycle ---

const focusSessionStatusSchema = z.enum(["active", "completed", "cancelled"]);
const outcomeResultSchema = z.enum(["completed", "partial", "stuck", "skipped"]);

export const focusSessionSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  task_id: idSchema,
  preparation_step_id: idSchema.nullable(),
  plan_session_id: idSchema.nullable(),
  status: focusSessionStatusSchema,
  started_at: utcDateTimeSchema,
  ended_at: utcDateTimeSchema.nullable(),
  notes: z.string(),
  version: z.number().int().positive(),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

export const outcomeSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  task_id: idSchema,
  focus_session_id: idSchema,
  result: outcomeResultSchema,
  actual_minutes: z.number().int().min(0).max(1440),
  notes: z.string(),
  barriers: z.string(),
  occurred_at: utcDateTimeSchema,
  version: z.number().int().positive(),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

export const startFocusSessionSchema = z.object({
  task_id: idSchema,
  preparation_step_id: idSchema.nullable().optional().default(null),
  plan_session_id: idSchema.nullable().optional().default(null),
  notes: z.string().trim().max(1000).optional().default("")
});

export const finishFocusSessionSchema = z.object({
  result: outcomeResultSchema,
  actual_minutes: z.number().int().min(0).max(1440).optional(),
  notes: z.string().trim().max(1000).optional().default(""),
  barriers: z.string().trim().max(500).optional().default("")
});

export const finishFocusSessionResponseSchema = z.object({
  focus_session: focusSessionSchema,
  outcome: outcomeSchema
});

export const focusSessionListResponseSchema = z.object({
  items: z.array(focusSessionSchema)
});

export const outcomeListResponseSchema = z.object({
  items: z.array(outcomeSchema)
});

export const focusSessionListQuerySchema = z.object({
  task_id: idSchema.optional(),
  status: focusSessionStatusSchema.optional()
});

export const outcomeListQuerySchema = z.object({
  task_id: idSchema.optional()
});

// --- Three-View Read Endpoints (Hari Ini & Kalender) ---

export const calendarViewSchema = z.enum(["day", "week"]);

const todayActiveRevisionSchema = z.object({
  id: idSchema,
  revision_number: z.number().int().positive(),
  plan_hash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  context_version: z.number().int().positive(),
  window: planningWindowSchema,
  created_at: utcDateTimeSchema
});

const todaySessionItemSchema = planSessionSchema.extend({
  revision_id: idSchema,
  task_title: z.string(),
  tags: z.array(z.string()),
  is_ongoing: z.boolean()
});

const todayPriorityItemSchema = z.object({
  task_id: idSchema,
  tags: z.array(z.string()),
  title: z.string(),
  status: taskStatusSchema,
  priority: prioritySchema,
  deadline: utcDateTimeSchema.nullable(),
  progress: z.number().int().min(0).max(100),
  next_session_at: utcDateTimeSchema.nullable()
});

const todayProgressSchema = z.object({
  completed_tasks_count: z.number().int().min(0),
  total_active_tasks_count: z.number().int().min(0),
  scheduled_sessions_count: z.number().int().min(0),
  total_planned_minutes: z.number().int().min(0),
  average_task_progress: z.number().int().min(0).max(100)
});

const todayQuietHoursSchema = z.object({
  start: localTimeSchema,
  end: localTimeSchema
});

const todayFocusItemSchema = focusSessionSchema.extend({
  task_title: z.string(),
  tags: z.array(z.string())
});

const todayReminderItemSchema = reminderSchema.extend({
  task_title: z.string(),
  tags: z.array(z.string())
});

export const todayResponseSchema = z.object({
  date: localDateSchema,
  now: utcDateTimeSchema,
  timezone: z.string(),
  context_version: z.number().int().positive(),
  active_revision: todayActiveRevisionSchema.nullable(),
  next_session: todaySessionItemSchema.nullable(),
  sessions: z.array(todaySessionItemSchema),
  priorities: z.array(todayPriorityItemSchema),
  progress: todayProgressSchema,
  commitments: z.array(commitmentSchema),
  nearest_commitments: z.array(commitmentSchema),
  active_focus: todayFocusItemSchema.nullable(),
  reminders: z.array(todayReminderItemSchema),
  quiet_hours: todayQuietHoursSchema.nullable(),
  unscheduled_tasks_count: z.number().int().min(0)
});

const calendarSessionItemSchema = planSessionSchema.extend({
  revision_id: idSchema,
  task_title: z.string(),
  tags: z.array(z.string())
});

const calendarDeadlineItemSchema = z.object({
  task_id: idSchema,
  tags: z.array(z.string()),
  title: z.string(),
  deadline: utcDateTimeSchema,
  status: taskStatusSchema,
  priority: prioritySchema,
  progress: z.number().int().min(0).max(100)
});

export const calendarResponseSchema = z.object({
  view: calendarViewSchema,
  start_at: utcDateTimeSchema,
  end_at: utcDateTimeSchema,
  timezone: z.string(),
  active_revision_id: idSchema.nullable(),
  commitments: z.array(commitmentSchema),
  sessions: z.array(calendarSessionItemSchema),
  deadlines: z.array(calendarDeadlineItemSchema),
  unscheduled: z.array(taskSchema)
});

// --- Assistant Consultation & Diff Approval Cards ---

const assistantProposalActionTypeSchema = z.enum([
  "update_availability",
  "create_commitment",
  "update_commitment",
  "cancel_commitment",
  "create_task_draft",
  "update_task",
  "archive_task",
  "reschedule_plan",
  "schedule_direct_block"
]);

const assistantProposalStatusSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "expired",
  "reverted"
]);

export const assistantProposalDiffItemSchema = z.object({
  field: z.string(),
  label: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable()
});

export const assistantScheduleChangeItemSchema = z.object({
  key: z.string(),
  task_id: idSchema,
  preparation_step_id: idSchema.nullable(),
  title: z.string(),
  change: z.enum(["moved", "added", "removed", "unchanged"]),
  before: z
    .object({
      start_at: utcDateTimeSchema,
      end_at: utcDateTimeSchema
    })
    .nullable(),
  after: z
    .object({
      start_at: utcDateTimeSchema,
      end_at: utcDateTimeSchema
    })
    .nullable()
});

export const assistantScheduleDiffSchema = z.object({
  timezone: z.string(),
  changes: z.array(assistantScheduleChangeItemSchema)
});

export const assistantProposalSchema = z.object({
  id: idSchema,
  session_id: idSchema,
  message_id: idSchema,
  action_type: assistantProposalActionTypeSchema,
  title: z.string(),
  summary: z.string(),
  diff: z.array(assistantProposalDiffItemSchema),
  schedule_diff: assistantScheduleDiffSchema.nullable().default(null),
  auto_applied: z.boolean().default(false),
  can_undo: z.boolean().default(false),
  proposal_hash: z.string(),
  expected_context_version: z.number().int().positive(),
  status: assistantProposalStatusSchema,
  applied_resource_id: z.string().nullable(),
  decided_at: utcDateTimeSchema.nullable(),
  created_at: utcDateTimeSchema
});

export const assistantMessageSchema = z.object({
  id: idSchema,
  session_id: idSchema,
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  provider_status: captureProviderStatusSchema,
  tools_used: z.array(z.string()),
  input_tokens: z.number().int().nonnegative().nullable(),
  context_window: z.number().int().nonnegative().nullable(),
  created_at: utcDateTimeSchema
});

export const assistantSessionSummarySchema = z.object({
  id: idSchema,
  title: z.string(),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema,
  message_count: z.number().int().min(0),
  pending_proposals_count: z.number().int().min(0)
});

export const assistantSessionListResponseSchema = z.object({
  items: z.array(assistantSessionSummarySchema)
});

export const assistantSessionDetailSchema = z.object({
  session: assistantSessionSummarySchema,
  messages: z.array(assistantMessageSchema),
  proposals: z.array(assistantProposalSchema)
});

export const createAssistantSessionRequestSchema = z.object({
  title: z.string().trim().min(1).max(120).optional()
});

export const sendAssistantMessageRequestSchema = z.object({
  content: z.string().trim().min(1).max(4000),
  timezone: z.string().min(1).max(64),
  now: utcDateTimeSchema.optional(),
  retry_of_message_id: idSchema.optional(),
  execution_mode: z.enum(["smart_auto", "confirm_all"]).optional().default("smart_auto")
});

export const sendAssistantMessageResponseSchema = z.object({
  session: assistantSessionSummarySchema,
  user_message: assistantMessageSchema,
  assistant_message: assistantMessageSchema,
  proposals: z.array(assistantProposalSchema),
  provider_status: captureProviderStatusSchema,
  provider_error: captureProviderErrorSchema.nullable(),
  tools_used: z.array(z.string())
});

export const approveAssistantProposalRequestSchema = z.object({
  proposal_hash: z.string().min(1)
});

export const approveAssistantProposalResponseSchema = z.object({
  proposal: assistantProposalSchema,
  applied_resource_id: z.string(),
  context_version: z.number().int().positive()
});

export const undoAssistantProposalResponseSchema = z.object({
  proposal: assistantProposalSchema,
  context_version: z.number().int().positive()
});

export const rejectAssistantProposalResponseSchema = z.object({
  proposal: assistantProposalSchema
});

export const reviseAssistantProposalRequestSchema = z.object({
  proposal_hash: z.string().min(1),
  session_overrides: z.array(sessionOverrideSchema).min(1).max(100)
});

export const reviseAssistantProposalResponseSchema = z.object({
  proposal: assistantProposalSchema
});

const askUserQuestionSchema = z.object({
  id: idSchema,
  prompt: z.string().trim().min(1).max(2000),
  options: z.array(z.string().trim().min(1).max(200)).max(10).optional(),
  allow_custom: z.boolean()
});

const proposalPreviewSchema = z.object({
  session_id: idSchema,
  proposal: assistantProposalSchema
});

const assistantReceiptSchema = z.object({
  session_id: idSchema,
  receipt_id: idSchema,
  status: z.enum(["applied", "rejected", "failed"]).optional(),
  summary: z.string().trim().min(1).max(2000).optional(),
  proposal_id: idSchema.nullable().optional(),
  created_at: utcDateTimeSchema.optional()
});

export const assistantStreamEventSchema = z.discriminatedUnion("event", [
  z.object({
    event: z.literal("thinking"),
    data: z.object({
      delta: z.string()
    })
  }),
  z.object({
    event: z.literal("text"),
    data: z.object({
      delta: z.string(),
      reset: z.boolean().optional()
    })
  }),
  z.object({
    event: z.literal("step"),
    data: z.object({
      tool: z.string(),
      label: z.string(),
      status: z.enum(["start", "end"])
    })
  }),
  z.object({
    event: z.literal("activity"),
    data: captureActivitySchema
  }),
  z.object({
    event: z.literal("ask_user"),
    data: z.object({
      session_id: idSchema,
      tool_call_id: idSchema,
      questions: z.array(askUserQuestionSchema).min(1).max(10)
    })
  }),
  z.object({
    event: z.literal("proposal_preview"),
    data: proposalPreviewSchema
  }),
  z.object({
    event: z.literal("receipt"),
    data: assistantReceiptSchema
  }),
  z.object({
    event: z.literal("final"),
    data: z.unknown()
  }),
  z.object({
    event: z.literal("error"),
    data: z.object({
      code: errorCodeSchema,
      message: z.string(),
      retryable: z.boolean(),
      requestId: z.string().min(1).optional()
    })
  })
]);

export const assistantSessionExportSchema = z.object({
  exported_at: utcDateTimeSchema,
  session: assistantSessionSummarySchema,
  messages: z.array(assistantMessageSchema),
  proposals: z.array(assistantProposalSchema)
});

export type TagSummary = z.infer<typeof tagSummarySchema>;
export type TagsListResponse = z.infer<typeof tagsListResponseSchema>;
export type TaskStatus = z.infer<typeof taskStatusSchema>;
export type TaskDraftStatus = z.infer<typeof taskDraftStatusSchema>;
export type Priority = z.infer<typeof prioritySchema>;
export type Energy = z.infer<typeof energySchema>;
export type ErrorCode = z.infer<typeof errorCodeSchema>;
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;
export type Account = z.infer<typeof accountSchema>;
export type AuthStatusResponse = z.infer<typeof authStatusResponseSchema>;
export type SessionResponse = z.infer<typeof sessionResponseSchema>;
export type PlanningDefaults = z.infer<typeof planningDefaultsSchema>;
export type CommitmentStatus = z.infer<typeof commitmentStatusSchema>;
export type TaskDraft = z.infer<typeof taskDraftSchema>;
export type Task = z.infer<typeof taskSchema>;
export type Availability = z.infer<typeof availabilitySchema>;
export type Commitment = z.infer<typeof commitmentSchema>;
export type TimeResolution = z.infer<typeof timeResolutionSchema>;
export type DeviceSession = z.infer<typeof deviceSessionSchema>;
type PairDevice = z.infer<typeof pairDeviceSchema>;
export type Bootstrap = z.infer<typeof bootstrapSchema>;
export type PreparationStepStatus = z.infer<typeof preparationStepStatusSchema>;
export type PreparationStepSource = z.infer<typeof preparationStepSourceSchema>;
export type PreparationProposalStatus = z.infer<typeof preparationProposalStatusSchema>;
export type PlanDraftStatus = z.infer<typeof planDraftStatusSchema>;
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;
export type PlanRevisionStatus = z.infer<typeof planRevisionStatusSchema>;
export type ReminderStatus = z.infer<typeof reminderStatusSchema>;
export type ReminderKind = z.infer<typeof reminderKindSchema>;
type PlanDecision = z.infer<typeof planDecisionSchema>;
export type PlanDistributionMode = z.infer<typeof planDistributionModeSchema>;
export type PlanningWindow = z.infer<typeof planningWindowSchema>;
export type PlannerPolicy = z.infer<typeof plannerPolicySchema>;
export type PreparationStep = z.infer<typeof preparationStepSchema>;
export type PreparationProposal = z.infer<typeof preparationProposalSchema>;
export type PlanDraftInputStep = z.infer<typeof planDraftInputStepSchema>;
export type SessionOverride = z.infer<typeof sessionOverrideSchema>;
export type PlanSession = z.infer<typeof planSessionSchema>;
type PlanConflictCode = z.infer<typeof planConflictCodeSchema>;
export type PlanConflict = z.infer<typeof planConflictSchema>;
type PlanAlternativeAction = z.infer<typeof planAlternativeActionSchema>;
export type PlanAlternative = z.infer<typeof planAlternativeSchema>;
export type PlanDiffEntry = z.infer<typeof planDiffEntrySchema>;
export type PlanDiff = z.infer<typeof planDiffSchema>;
export type PlanDraft = z.infer<typeof planDraftSchema>;
export type Approval = z.infer<typeof approvalSchema>;
export type PlanDecisionRequest = z.infer<typeof planDecisionRequestSchema>;
export type PlanDecisionResponse = z.infer<typeof planDecisionResponseSchema>;
export type ApplyPlanRequest = z.infer<typeof applyPlanRequestSchema>;
export type PlanRevision = z.infer<typeof planRevisionSchema>;
export type Reminder = z.infer<typeof reminderSchema>;
export type ApplyPlanResponse = z.infer<typeof applyPlanResponseSchema>;
export type CreateReplanRequest = z.infer<typeof createReplanRequestSchema>;
export type SnoozeReminderRequest = z.infer<typeof snoozeReminderSchema>;
export type FocusSessionStatus = z.infer<typeof focusSessionStatusSchema>;
export type OutcomeResult = z.infer<typeof outcomeResultSchema>;
export type FocusSession = z.infer<typeof focusSessionSchema>;
export type Outcome = z.infer<typeof outcomeSchema>;
export type StartFocusSessionRequest = z.infer<typeof startFocusSessionSchema>;
export type FinishFocusSessionRequest = z.infer<typeof finishFocusSessionSchema>;
export type FinishFocusSessionResponse = z.infer<typeof finishFocusSessionResponseSchema>;
export type FocusSessionListResponse = z.infer<typeof focusSessionListResponseSchema>;
export type OutcomeListResponse = z.infer<typeof outcomeListResponseSchema>;
export type TodayFocusItem = z.infer<typeof todayFocusItemSchema>;
export type TodayReminderItem = z.infer<typeof todayReminderItemSchema>;
export type CalendarView = z.infer<typeof calendarViewSchema>;
type TodayActiveRevision = z.infer<typeof todayActiveRevisionSchema>;
type TodaySessionItem = z.infer<typeof todaySessionItemSchema>;
type TodayPriorityItem = z.infer<typeof todayPriorityItemSchema>;
type TodayProgress = z.infer<typeof todayProgressSchema>;
export type TodayResponse = z.infer<typeof todayResponseSchema>;
export type CalendarSessionItem = z.infer<typeof calendarSessionItemSchema>;
export type CalendarDeadlineItem = z.infer<typeof calendarDeadlineItemSchema>;
export type CalendarResponse = z.infer<typeof calendarResponseSchema>;
type AiIntent = z.infer<typeof aiIntentSchema>;
export type AiProviderCredentialStatus = z.infer<typeof aiProviderCredentialStatusSchema>;
export type AiVerificationStatus = z.infer<typeof aiVerificationStatusSchema>;
export type AiErrorCategory = z.infer<typeof aiErrorCategorySchema>;
export type ChangePinRequest = z.infer<typeof changePinRequestSchema>;
export type ResetAccountRequest = z.infer<typeof resetAccountRequestSchema>;
export type ResetAccountResponse = z.infer<typeof resetAccountResponseSchema>;
export type AiSelection = z.infer<typeof aiSelectionSchema>;
export type AiStatusResponse = z.infer<typeof aiStatusResponseSchema>;
export type AiProvidersResponse = z.infer<typeof aiProvidersResponseSchema>;
export type AiModelInfo = z.infer<typeof aiModelInfoSchema>;
export type AiModelsResponse = z.infer<typeof aiModelsResponseSchema>;

export type AiConnectionTestRequest = z.infer<typeof aiConnectionTestRequestSchema>;

export type AiConnectionTestResponse = z.infer<typeof aiConnectionTestResponseSchema>;
export type PutAiCredentialRequest = z.infer<typeof putAiCredentialRequestSchema>;
export type DeleteAiCredentialResponse = z.infer<typeof deleteAiCredentialResponseSchema>;
export type CreateCaptureRequest = z.infer<typeof createCaptureRequestSchema>;
type ClarificationQuestionCode = z.infer<typeof clarificationQuestionCodeSchema>;
type ClarificationQuestionField = z.infer<typeof clarificationQuestionFieldSchema>;
export type CaptureClarificationQuestion = z.infer<typeof captureClarificationQuestionSchema>;
export type CapturePreparationStep = z.infer<typeof capturePreparationStepSchema>;
export type CapturePreparationProposal = z.infer<typeof capturePreparationProposalSchema>;
export type CaptureProviderStatus = z.infer<typeof captureProviderStatusSchema>;
export type CaptureActivity = z.infer<typeof captureActivitySchema>;
export type CaptureResponse = z.infer<typeof captureResponseSchema>;
export type AssistantProposalActionType = z.infer<typeof assistantProposalActionTypeSchema>;
export type AssistantProposalStatus = z.infer<typeof assistantProposalStatusSchema>;
export type AssistantProposalDiffItem = z.infer<typeof assistantProposalDiffItemSchema>;
export type AssistantScheduleChangeItem = z.infer<typeof assistantScheduleChangeItemSchema>;
export type AssistantScheduleDiff = z.infer<typeof assistantScheduleDiffSchema>;
export type AssistantProposal = z.infer<typeof assistantProposalSchema>;
export type AssistantMessage = z.infer<typeof assistantMessageSchema>;
export type AssistantSessionSummary = z.infer<typeof assistantSessionSummarySchema>;
export type AssistantSessionListResponse = z.infer<typeof assistantSessionListResponseSchema>;
export type AssistantSessionDetail = z.infer<typeof assistantSessionDetailSchema>;
export type CreateAssistantSessionRequest = z.infer<typeof createAssistantSessionRequestSchema>;
export type SendAssistantMessageRequest = z.infer<typeof sendAssistantMessageRequestSchema>;
export type SendAssistantMessageResponse = z.infer<typeof sendAssistantMessageResponseSchema>;
export type ApproveAssistantProposalRequest = z.infer<typeof approveAssistantProposalRequestSchema>;
export type ApproveAssistantProposalResponse = z.infer<typeof approveAssistantProposalResponseSchema>;
export type UndoAssistantProposalResponse = z.infer<typeof undoAssistantProposalResponseSchema>;
export type RejectAssistantProposalResponse = z.infer<typeof rejectAssistantProposalResponseSchema>;
export type ReviseAssistantProposalRequest = z.infer<typeof reviseAssistantProposalRequestSchema>;
export type ReviseAssistantProposalResponse = z.infer<typeof reviseAssistantProposalResponseSchema>;
export type AssistantStreamEvent = z.infer<typeof assistantStreamEventSchema>;
export type AssistantSessionExport = z.infer<typeof assistantSessionExportSchema>;
export type BlockKind = z.infer<typeof blockKindSchema>;
type FocusProfile = z.infer<typeof focusProfileSchema>;
export type AiSelectionMode = z.infer<typeof aiSelectionModeSchema>;
type StrategyAnchorEvent = z.infer<typeof strategyAnchorEventSchema>;
type StrategyBlock = z.infer<typeof strategyBlockSchema>;
export type StrategyPlan = z.infer<typeof strategyPlanSchema>;
type CreatePairingTokenResponse = z.infer<typeof createPairingTokenResponseSchema>;
type ExchangePairingTokenRequest = z.infer<typeof exchangePairingTokenRequestSchema>;
export type AskUserQuestion = z.infer<typeof askUserQuestionSchema>;
type ProposalPreview = z.infer<typeof proposalPreviewSchema>;
export type AssistantReceipt = z.infer<typeof assistantReceiptSchema>;
