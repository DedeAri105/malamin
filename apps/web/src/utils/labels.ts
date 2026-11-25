import type {
  AreaType,
  Energy,
  Priority,
  TaskDraftStatus,
  TaskStatus,
  TimeResolution
} from "@malamin/core";

export const AREA_TYPE_OPTIONS: ReadonlyArray<{ value: AreaType; label: string }> = [
  { value: "academic", label: "Akademik / Kuliah" },
  { value: "work", label: "Pekerjaan" },
  { value: "project", label: "Proyek" },
  { value: "personal", label: "Pribadi" },
  { value: "health", label: "Kesehatan" },
  { value: "social", label: "Sosial / Komunitas" },
  { value: "custom", label: "Kustom" }
];

export function getAreaTypeLabel(type: AreaType): string {
  return AREA_TYPE_OPTIONS.find((item) => item.value === type)?.label ?? type;
}

export const PRIORITY_LABELS: Record<Priority, string> = {
  low: "Rendah",
  medium: "Sedang",
  high: "Tinggi"
};

export const ENERGY_LABELS: Record<Energy, string> = {
  low: "Energi Ringan",
  medium: "Energi Sedang",
  high: "Fokus Tinggi"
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
  ready: "Siap Dijadikan Kegiatan",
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
  area_id: "Area",
  deadline: "Target / Deadline",
  estimate_minutes: "Estimasi durasi",
  progress: "Progres",
  priority: "Prioritas",
  energy_requirement: "Kebutuhan energi",
  commitment_id: "Komitmen terkait",
  notes: "Catatan"
};

export function getFieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}
