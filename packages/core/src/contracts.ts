import { DateTime } from "luxon";
import { z } from "./zod";

export const utcDateTimeSchema = z.string().datetime({ offset: false });
export const localDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const localTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const idSchema = z.string().min(1).max(128);

export const areaTypeSchema = z.enum([
  "academic",
  "work",
  "project",
  "personal",
  "health",
  "social",
  "custom"
]);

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
export const areaStatusSchema = z.enum(["active", "archived"]);
export const commitmentStatusSchema = z.enum(["active", "cancelled"]);

export const errorCodeSchema = z.enum([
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

export const planningDefaultsSchema = z.object({
  default_session_minutes: z.number().int().min(5).max(240),
  break_minutes: z.number().int().min(0).max(120)
});

export const areaSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  type: areaTypeSchema,
  display_name: z.string(),
  planning_defaults: planningDefaultsSchema,
  source_ids: z.array(idSchema),
  status: areaStatusSchema,
  is_default: z.boolean(),
  version: z.number().int().positive(),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

export const createAreaSchema = z.object({
  type: areaTypeSchema,
  display_name: z.string().trim().min(1).max(80),
  planning_defaults: planningDefaultsSchema.optional()
});

export const updateAreaSchema = z
  .object({
    type: areaTypeSchema.optional(),
    display_name: z.string().trim().min(1).max(80).optional(),
    planning_defaults: planningDefaultsSchema.optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Minimal satu field harus diubah"
  });

export const taskDraftSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  title: z.string(),
  area_id: idSchema.nullable(),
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
  area_id: idSchema.nullable().optional(),
  deadline: utcDateTimeSchema.nullable().optional(),
  estimate_minutes: z.number().int().min(5).max(1440).nullable().optional(),
  progress: z.number().int().min(0).max(100).optional(),
  priority: prioritySchema.optional(),
  energy_requirement: energySchema.optional(),
  commitment_id: idSchema.nullable().optional(),
  notes: z.string().max(4000).optional(),
  source: z.enum(["manual", "capture", "import"]).optional()
});

export const updateTaskDraftSchema = z
  .object({
    title: z.string().trim().min(1).max(240).optional(),
    area_id: idSchema.nullable().optional(),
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

export const taskSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  origin_draft_id: idSchema,
  area_id: idSchema,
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

export const availabilityWindowSchema = z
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
  weekly_windows: z.array(availabilityWindowSchema).max(21)
});

export const commitmentSchema = z.object({
  id: idSchema,
  account_id: idSchema,
  title: z.string(),
  start_at: utcDateTimeSchema,
  end_at: utcDateTimeSchema,
  source: z.enum(["manual", "calendar", "import"]),
  status: commitmentStatusSchema,
  version: z.number().int().positive(),
  created_at: utcDateTimeSchema,
  updated_at: utcDateTimeSchema
});

export const createCommitmentSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    start_at: utcDateTimeSchema,
    end_at: utcDateTimeSchema,
    source: z.enum(["manual", "calendar", "import"]).optional()
  })
  .refine((value) => DateTime.fromISO(value.end_at).toMillis() > DateTime.fromISO(value.start_at).toMillis(), {
    message: "end_at harus setelah start_at"
  });

export const updateCommitmentSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    start_at: utcDateTimeSchema.optional(),
    end_at: utcDateTimeSchema.optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Minimal satu field harus diubah"
  });

export const timeResolutionRequestSchema = z.object({
  expression: z.string().trim().min(1).max(160).optional(),
  start_at: utcDateTimeSchema.optional(),
  end_at: utcDateTimeSchema.optional(),
  now: utcDateTimeSchema.optional(),
  timezone: z.string().min(1).max(64)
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

export const captureSchema = z.object({
  input_text: z.string().trim().min(1).max(4000),
  source: z.enum(["manual", "capture", "import"]).optional(),
  timezone: z.string().min(1).max(64),
  now: utcDateTimeSchema.optional()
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

export const bootstrapSchema = z.object({
  account: accountSchema,
  areas: z.array(areaSchema),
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

export type AreaType = z.infer<typeof areaTypeSchema>;
export type TaskStatus = z.infer<typeof taskStatusSchema>;
export type TaskDraftStatus = z.infer<typeof taskDraftStatusSchema>;
export type Priority = z.infer<typeof prioritySchema>;
export type Energy = z.infer<typeof energySchema>;
export type ErrorCode = z.infer<typeof errorCodeSchema>;
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;
export type Account = z.infer<typeof accountSchema>;
export type SessionResponse = z.infer<typeof sessionResponseSchema>;
export type Area = z.infer<typeof areaSchema>;
export type AreaStatus = z.infer<typeof areaStatusSchema>;
export type PlanningDefaults = z.infer<typeof planningDefaultsSchema>;
export type CommitmentStatus = z.infer<typeof commitmentStatusSchema>;
export type TaskDraft = z.infer<typeof taskDraftSchema>;
export type Task = z.infer<typeof taskSchema>;
export type Availability = z.infer<typeof availabilitySchema>;
export type Commitment = z.infer<typeof commitmentSchema>;
export type TimeResolution = z.infer<typeof timeResolutionSchema>;
export type DeviceSession = z.infer<typeof deviceSessionSchema>;
export type PairDevice = z.infer<typeof pairDeviceSchema>;
export type Bootstrap = z.infer<typeof bootstrapSchema>;
