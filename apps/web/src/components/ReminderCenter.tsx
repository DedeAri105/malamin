import { useState } from "react";
import type { TodayReminderItem } from "@malamin/core";
import { api, ApiError } from "../api/client";
import { Button, ErrorBanner, StatusPill } from "./ui";
import { CalendarClockIcon, ClockIcon } from "./Icons";
import { formatDateTimeInZone } from "../utils/time";

export interface ReminderCenterProps {
  reminders: TodayReminderItem[];
  timezone: string;
  onChanged: () => Promise<void> | void;
}

export function ReminderCenter({ reminders, timezone, onChanged }: ReminderCenterProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | string | null>(null);

  if (reminders.length === 0) return null;

  const snooze = async (reminder: TodayReminderItem) => {
    setBusyId(reminder.id);
    setError(null);
    try {
      await api.snoozeReminder(reminder.id, 10, reminder.version);
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menunda reminder.");
    } finally {
      setBusyId(null);
    }
  };

  const dismiss = async (reminder: TodayReminderItem) => {
    setBusyId(reminder.id);
    setError(null);
    try {
      await api.dismissReminder(reminder.id, reminder.version);
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err : "Gagal menutup reminder.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      aria-label="Pengingat"
      className="rounded-xl border border-border bg-surface p-5 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-ink">Pengingat</h2>
        <StatusPill tone="warning" icon={<ClockIcon size={12} />}>
          {reminders.length} aktif
        </StatusPill>
      </div>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      <ul className="space-y-2">
        {reminders.map((reminder) => {
          const due = Date.parse(reminder.next_attempt_at) <= Date.now();
          return (
            <li
              key={reminder.id}
              className="rounded-lg border border-border bg-canvas p-3 text-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-ink break-words">{reminder.title}</p>
                  <p className="text-xs text-muted">
                    {reminder.task_title} · {reminder.action_label}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {due ? "Sudah waktunya" : "Berikutnya"}{" "}
                    {formatDateTimeInZone(reminder.next_attempt_at, timezone)}
                    {reminder.status === "snoozed" ? " · ditunda" : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void snooze(reminder)}
                    loading={busyId === reminder.id}
                    disabled={busyId !== null}
                  >
                    Tunda 10 mnt
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void dismiss(reminder)}
                    disabled={busyId !== null}
                  >
                    Tutup
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="flex items-center gap-1.5 text-xs text-muted">
        <CalendarClockIcon size={13} /> Menunda atau menutup pengingat tidak mengubah jadwal.
      </p>
    </section>
  );
}
