import { DateTime } from "luxon";
import type { PlanRevision, ReminderKind } from "./contracts";
import { constraintViolation, invalidTimeWindow } from "./errors";
import { isValidIanaZone } from "./time";

export type QuietHoursConfig = {
  timezone: string;
  quiet_hours_start: string;
  quiet_hours_end: string;
};

export type DerivedReminderDraft = {
  revision_id: string;
  task_id: string;
  preparation_step_id: string | null;
  session_id: string | null;
  kind: ReminderKind;
  title: string;
  action_label: string;
  scheduled_at: string;
  next_attempt_at: string;
};

function parseClock(value: string): { hour: number; minute: number } {
  const [hour, minute] = value.split(":");
  return { hour: Number(hour), minute: Number(minute) };
}

function toIsoUtc(dt: DateTime): string {
  return dt.toUTC().toISO({ suppressMilliseconds: true }) as string;
}

export function isInQuietHours(
  instantUtcIso: string,
  quietHours: QuietHoursConfig
): boolean {
  if (!isValidIanaZone(quietHours.timezone)) {
    throw invalidTimeWindow("Timezone IANA quiet hours tidak valid.", {
      timezone: quietHours.timezone
    });
  }
  const startClock = parseClock(quietHours.quiet_hours_start);
  const endClock = parseClock(quietHours.quiet_hours_end);
  const startMinutes = startClock.hour * 60 + startClock.minute;
  const endMinutes = endClock.hour * 60 + endClock.minute;

  if (startMinutes === endMinutes) return false;

  const local = DateTime.fromISO(instantUtcIso, { setZone: true }).setZone(quietHours.timezone);
  const currentMinutes = local.hour * 60 + local.minute;

  if (startMinutes < endMinutes) {
    // Same-day quiet hours, e.g., 13:00 - 15:00
    return currentMinutes >= startMinutes && currentMinutes < endMinutes;
  }

  // Overnight quiet hours crossing midnight, e.g., 22:00 - 07:00
  return currentMinutes >= startMinutes || currentMinutes < endMinutes;
}

export function shiftOutOfQuietHours(
  instantUtcIso: string,
  quietHours: QuietHoursConfig | null
): string {
  if (!quietHours) return instantUtcIso;
  if (!isInQuietHours(instantUtcIso, quietHours)) return instantUtcIso;

  const startClock = parseClock(quietHours.quiet_hours_start);
  const endClock = parseClock(quietHours.quiet_hours_end);
  const startMinutes = startClock.hour * 60 + startClock.minute;
  const endMinutes = endClock.hour * 60 + endClock.minute;

  const local = DateTime.fromISO(instantUtcIso, { setZone: true }).setZone(quietHours.timezone);
  const currentMinutes = local.hour * 60 + local.minute;

  let targetLocal: DateTime;
  if (startMinutes < endMinutes) {
    // Same-day quiet hours -> shift to today's quiet_hours_end
    targetLocal = local.set({
      hour: endClock.hour,
      minute: endClock.minute,
      second: 0,
      millisecond: 0
    });
  } else if (currentMinutes >= startMinutes) {
    // Late evening part of overnight quiet hours -> shift to next day's quiet_hours_end
    targetLocal = local.plus({ days: 1 }).set({
      hour: endClock.hour,
      minute: endClock.minute,
      second: 0,
      millisecond: 0
    });
  } else {
    // Early morning part of overnight quiet hours -> shift to today's quiet_hours_end
    targetLocal = local.set({
      hour: endClock.hour,
      minute: endClock.minute,
      second: 0,
      millisecond: 0
    });
  }

  return toIsoUtc(targetLocal);
}

export function deriveRemindersFromRevision(input: {
  revision: Pick<PlanRevision, "id" | "status" | "sessions" | "window">;
  quietHours: QuietHoursConfig | null;
  now: string;
  leadMinutes?: number;
}): DerivedReminderDraft[] {
  if (input.revision.status !== "active") {
    throw constraintViolation("Reminder hanya boleh diturunkan dari PlanRevision yang aktif.", {
      revision_id: input.revision.id,
      status: input.revision.status
    });
  }

  const leadMinutes = input.leadMinutes ?? 15;
  const nowDt = DateTime.fromISO(input.now, { setZone: true }).toUTC();
  const reminders: DerivedReminderDraft[] = [];

  for (const session of input.revision.sessions) {
    const sessionStart = DateTime.fromISO(session.start_at, { setZone: true }).toUTC();
    // Sessions that already started (or passed) must not produce a past-dated reminder.
    if (sessionStart <= nowDt) continue;
    let candidate = sessionStart.minus({ minutes: leadMinutes });
    if (candidate < nowDt) {
      candidate = nowDt;
    }

    const scheduledAt = shiftOutOfQuietHours(toIsoUtc(candidate), input.quietHours);
    if (DateTime.fromISO(scheduledAt, { setZone: true }).toMillis() > sessionStart.toMillis()) {
      continue;
    }

    reminders.push({
      revision_id: input.revision.id,
      task_id: session.task_id,
      preparation_step_id: session.preparation_step_id,
      session_id: session.id,
      kind: "session_start",
      title: `Mulai sesi: ${session.title}`,
      action_label: "Mulai sesi fokus",
      scheduled_at: scheduledAt,
      next_attempt_at: scheduledAt
    });
  }

  return reminders;
}
