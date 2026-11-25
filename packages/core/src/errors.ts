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
