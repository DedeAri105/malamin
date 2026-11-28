import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AppError, ZodError, type ErrorCode } from "@malamin/core";
import { generateRequestId, initializeRequestContext } from "./context";

type ErrorBody = {
  code: ErrorCode;
  message: string;
  retryable: boolean;
  details: Record<string, unknown>;
  requestId: string;
};

function envelope(
  code: ErrorCode,
  message: string,
  requestId: string,
  retryable = false,
  details: Record<string, unknown> = {}
): ErrorBody {
  return { code, message, retryable, details, requestId };
}

function zodDetails(error: ZodError): Record<string, unknown> {
  return {
    issues: error.issues.map((issue) => ({
      path: issue.path.map((part) => String(part)).join("."),
      code: issue.code,
      message: issue.message
    }))
  };
}

type ErrorHandlingOptions = {
  spaFallback?: (
    request: FastifyRequest,
    reply: FastifyReply
  ) => FastifyReply | undefined;
};

export function installErrorHandling(
  app: FastifyInstance,
  options: ErrorHandlingOptions = {}
): void {
  app.setErrorHandler((error, request, reply) => {
    const requestId = request.requestId ?? generateRequestId();
    reply.header("X-Request-Id", requestId);

    if (error instanceof AppError) {
      return reply
        .code(error.statusCode)
        .send(envelope(error.code, error.message, requestId, error.retryable, error.details));
    }

    if (error instanceof ZodError) {
      return reply
        .code(422)
        .send(
          envelope("VALIDATION_FAILED", "Payload tidak valid.", requestId, false, zodDetails(error))
        );
    }

    const structural = error as { code?: unknown; statusCode?: unknown };
    if (
      typeof structural.statusCode === "number" &&
      structural.statusCode >= 400 &&
      structural.statusCode < 500
    ) {
      const message =
        structural.code === "FST_ERR_CTP_INVALID_JSON_BODY"
          ? "Body JSON tidak valid."
          : "Permintaan tidak valid.";
      return reply
        .code(structural.statusCode)
        .send(envelope("INVALID_REQUEST", message, requestId));
    }

    return reply
      .code(500)
      .send(envelope("INTERNAL_ERROR", "Terjadi kesalahan internal.", requestId));
  });

  app.setNotFoundHandler(async (request, reply) => {
    if (!request.requestId) initializeRequestContext(request, reply);
    const fallback = options.spaFallback?.(request, reply);
    if (fallback) return fallback;
    return reply
      .code(404)
      .send(
        envelope(
          "NOT_FOUND",
          "Endpoint tidak ditemukan.",
          request.requestId ?? generateRequestId()
        )
      );
  });
}
