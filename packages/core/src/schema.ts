import { z, ZodError } from "./zod";
import {
  areaStatusSchema,
  calendarViewSchema,
  commitmentStatusSchema,
  deviceSessionSchema,
  planRevisionStatusSchema,
  reminderStatusSchema,
  taskDraftStatusSchema,
  taskStatusSchema,
  utcDateTimeSchema
} from "./contracts";

export type AnyZodType = z.ZodType;

export const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().min(1).optional()
});

export const areaListQuerySchema = pageQuerySchema.extend({
  status: areaStatusSchema.optional()
});

export const taskDraftListQuerySchema = pageQuerySchema.extend({
  status: taskDraftStatusSchema.optional()
});

export const taskListQuerySchema = pageQuerySchema.extend({
  status: taskStatusSchema.optional(),
  area_id: z.string().min(1).max(128).optional(),
  deadline_from: z.string().datetime({ offset: false }).optional(),
  deadline_to: z.string().datetime({ offset: false }).optional()
});

export const commitmentListQuerySchema = pageQuerySchema.extend({
  status: commitmentStatusSchema.optional()
});

export const planRevisionListQuerySchema = pageQuerySchema.extend({
  status: planRevisionStatusSchema.optional()
});

export const reminderListQuerySchema = pageQuerySchema.extend({
  status: reminderStatusSchema.optional(),
  revision_id: z.string().min(1).max(128).optional()
});

export const todayQuerySchema = z.object({
  timezone: z.string().min(1).max(64).optional()
});

export const calendarQuerySchema = z.object({
  start_at: utcDateTimeSchema,
  end_at: utcDateTimeSchema,
  timezone: z.string().min(1).max(64),
  view: calendarViewSchema.default("week")
});

export const aiModelsQuerySchema = z.object({
  provider: z.string().trim().min(1).max(128)
});

export const deviceSessionListSchema = z.object({
  items: z.array(deviceSessionSchema)
});

export function pagedSchema(items: AnyZodType) {
  return z.object({
    items: z.array(items),
    next_cursor: z.string().nullable(),
    has_more: z.boolean()
  });
}

export function pathParamSchema(name: string) {
  return z.object({ [name]: z.string().min(1) });
}

export { ZodError };
