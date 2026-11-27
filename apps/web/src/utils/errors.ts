import type { ErrorCode } from "@malamin/core";

const FRIENDLY_MESSAGES: Record<ErrorCode, string> = {
  INVALID_REQUEST: "Permintaan belum bisa diproses. Periksa kembali data yang kamu kirim.",
  AUTH_REQUIRED: "Masuk kembali untuk melanjutkan.",
  SESSION_EXPIRED: "Sesi kamu sudah berakhir. Masuk kembali lalu lanjutkan.",
  OUT_OF_SCOPE_INTENT: "Permintaan ini berada di luar batas MalamIn. Pilih aksi yang tersedia.",
  NOT_FOUND: "Data yang kamu cari tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  CONTEXT_VERSION_CONFLICT: "Rencana sudah berubah di server. Muat ulang pratinjau sebelum menyetujui.",
  APPROVAL_REQUIRED: "Persetujuan diperlukan sebelum rencana ini bisa diterapkan.",
  CONSTRAINT_VIOLATION: "Rencana belum memenuhi satu atau lebih batas waktu. Periksa kembali detailnya.",
  SYNC_CONFLICT: "Data di server sudah lebih baru. Muat ulang sebelum menyimpan perubahan.",
  IDEMPOTENCY_CONFLICT: "Permintaan ini sudah pernah dipakai dengan data yang berbeda. Mulai ulang aksinya.",
  PLAN_EXPIRED: "Pratinjau rencana sudah kedaluwarsa. Buat pratinjau baru.",
  INVALID_TIME_WINDOW: "Rentang waktu belum valid. Periksa tanggal, jam, dan zona waktunya.",
  VALIDATION_FAILED: "Sebagian data belum sesuai. Periksa kolom yang ditandai lalu coba lagi.",
  RATE_LIMITED: "Terlalu banyak percobaan dalam waktu singkat. Tunggu sebentar lalu coba lagi.",
  INTERNAL_ERROR: "MalamIn belum bisa memproses permintaan ini. Coba lagi atau muat ulang halaman.",
  PROVIDER_UNAVAILABLE: "Provider AI sedang tidak dapat dipakai. Kamu tetap bisa membuat draft secara manual.",
  PROVIDER_NOT_CONFIGURED: "Capture AI belum aktif. Atur provider dan kunci API di Pengaturan → AI.",
  INTEGRATION_AUTH_REQUIRED: "Koneksi integrasi perlu diotorisasi ulang.",
  STORAGE_FAILURE: "Data belum bisa disimpan. Periksa ruang penyimpanan lalu coba lagi."
};

const TECHNICAL_PATTERN =
  /(?:SQLITE|ZodError|FetchError|TypeError|SyntaxError|ECONN|ERR_|undefined is not|Cannot read properties|stack trace)/i;

function cleanCandidate(message: string | undefined, code: ErrorCode): string | null {
  if (!message) return null;
  const withoutCode = message
    .replace(new RegExp(`\\b${code}\\b\\s*[:\\-]?\\s*`, "gi"), "")
    .trim();
  if (!withoutCode || TECHNICAL_PATTERN.test(withoutCode)) return null;
  return withoutCode;
}

export function friendlyErrorMessage(code: ErrorCode, message?: string): string {
  return cleanCandidate(message, code) ?? FRIENDLY_MESSAGES[code];
}
