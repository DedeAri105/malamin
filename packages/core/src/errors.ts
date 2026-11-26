import type { ErrorCode } from "./contracts";

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly details: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    options: { retryable?: boolean; details?: Record<string, unknown>; cause?: unknown } = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details ?? {};
  }
}

export function invalidRequest(message: string, details: Record<string, unknown> = {}): AppError {
  return new AppError(400, "INVALID_REQUEST", message, { details });
}

export function validationFailed(message: string, details: Record<string, unknown> = {}): AppError {
  return new AppError(422, "VALIDATION_FAILED", message, { details });
}

export function notFound(message = "Data tidak ditemukan"): AppError {
  return new AppError(404, "NOT_FOUND", message);
}

export function syncConflict(message = "Data sudah berubah. Muat ulang sebelum menyimpan."): AppError {
  return new AppError(412, "SYNC_CONFLICT", message);
}

export function storageFailure(cause: unknown): AppError {
  return new AppError(500, "STORAGE_FAILURE", "Penyimpanan gagal. Tidak ada perubahan yang disimpan.", {
    cause
  });
}

export function authRequired(message = "Sesi tidak valid. Masuk kembali."): AppError {
  return new AppError(401, "AUTH_REQUIRED", message);
}

export function sessionExpired(message = "Sesi sudah berakhir. Masuk kembali."): AppError {
  return new AppError(401, "SESSION_EXPIRED", message);
}

export function idempotencyConflict(message = "Permintaan ini sudah pernah diproses dengan isi berbeda. Muat ulang lalu coba lagi."): AppError {
  return new AppError(409, "IDEMPOTENCY_CONFLICT", message);
}

export function constraintViolation(
  message: string,
  details: Record<string, unknown> = {}
): AppError {
  return new AppError(409, "CONSTRAINT_VIOLATION", message, { details });
}

export function invalidTimeWindow(message: string, details: Record<string, unknown> = {}): AppError {
  return new AppError(422, "INVALID_TIME_WINDOW", message, { details });
}

export function internalError(message = "Terjadi kesalahan internal."): AppError {
  return new AppError(500, "INTERNAL_ERROR", message);
}

export function rateLimited(message = "Terlalu banyak percobaan. Coba lagi nanti."): AppError {
  return new AppError(429, "RATE_LIMITED", message, { retryable: true });
}

export function approvalRequired(
  message = "Persetujuan valid diperlukan sebelum menerapkan rencana.",
  details: Record<string, unknown> = {}
): AppError {
  return new AppError(409, "APPROVAL_REQUIRED", message, { details });
}

export function contextVersionConflict(
  message = "Konteks rencana berubah. Muat ulang pratinjau sebelum menyetujui.",
  details: Record<string, unknown> = {}
): AppError {
  return new AppError(409, "CONTEXT_VERSION_CONFLICT", message, { details });
}

export function planExpired(
  message = "Draft rencana sudah kedaluwarsa. Buat draft baru.",
  details: Record<string, unknown> = {}
): AppError {
  return new AppError(410, "PLAN_EXPIRED", message, { details });
}
