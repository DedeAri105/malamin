import type {
  Priority,
  TaskDraftStatus,
  TaskStatus,
  TimeResolution
} from "@malamin/core";

export const PRIORITY_LABELS: Record<Priority, string> = {
  low: "Rendah",
  medium: "Sedang",
  high: "Tinggi"
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  draft: "Belum Dijadwalkan",
  scheduled: "Terjadwal",
  active: "Sedang Berjalan",
  completed: "Selesai",
  archived: "Diarsipkan"
};

export const DRAFT_STATUS_LABELS: Record<TaskDraftStatus, string> = {
  draft: "Draft",
  incomplete: "Perlu Dilengkapi",
  ready: "Draft Siap",
  staged: "Sudah Jadi Kegiatan",
  discarded: "Dibuang"
};

export const SOURCE_WINDOW_LABELS: Record<
  NonNullable<TimeResolution["source_window"]>,
  string
> = {
  explicit: "Rentang Eksplisit",
  availability: "Ketersediaan Mingguan",
  routine: "Rutinitas Tidur/Bangun",
  now: "Waktu Saat Ini"
};

export const FIELD_LABELS: Record<string, string> = {
  title: "Judul kegiatan",
  tags: "Tag",
  deadline: "Target / Deadline",
  estimate_minutes: "Estimasi durasi",
  progress: "Progres",
  priority: "Prioritas",
  commitment_id: "Komitmen terkait",
  notes: "Catatan"
};

export function getFieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

/**
 * Strips duplicated "<taskTitle>: " or "<taskTitle> — " prefix from a session title
 * so step/action labels read naturally without repeating the parent task title.
 * Returns empty string if the session title is identical to the task title.
 */
export function formatSessionStepLabel(sessionTitle: string, taskTitle: string): string {
  const cleanSession = sessionTitle.trim();
  const cleanTask = taskTitle.trim();
  if (!cleanSession) return "";
  if (!cleanTask) return cleanSession;

  const lowerSession = cleanSession.toLowerCase();
  const lowerTask = cleanTask.toLowerCase();
  if (lowerSession === lowerTask) return "";

  for (const sep of [": ", " — ", " - "]) {
    if (lowerSession.startsWith(`${lowerTask}${sep}`)) {
      return cleanSession.slice(cleanTask.length + sep.length).trim();
    }
  }
  return cleanSession;
}

export function getSessionDisplayLabels(sessionTitle: string, taskTitle: string): {
  primary: string;
  context: string | null;
} {
  const stepLabel = formatSessionStepLabel(sessionTitle, taskTitle);
  if (stepLabel) {
    return { primary: stepLabel, context: taskTitle.trim() || null };
  }
  return {
    primary: taskTitle.trim() || sessionTitle.trim(),
    context: null
  };
}
