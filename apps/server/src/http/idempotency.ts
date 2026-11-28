import type { Database } from "bun:sqlite";
import type { FastifyRequest } from "fastify";
import {
  createId,
  idempotencyConflict,
  invalidRequest
} from "@malamin/core";
import { nowIso, withTransaction } from "../db";
import {
  deleteIdempotency,
  findIdempotency,
  insertIdempotency
} from "../repositories/platform";
import { sha256Hex } from "./security";

export type MutationResult = {
  statusCode: number;
  body: unknown;
  headers?: Record<string, string>;
};

export type PreparedAsyncMutation = {
  commit: () => MutationResult;
};

export type IdempotentOutcome = MutationResult & { replayed: boolean };

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,200}$/;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

type IdempotencyOptions = {
  method: string;
  path: string;
  payload: unknown;
  required: boolean;
  cacheResponse?: boolean;
};

const inFlightAsync = new Map<
  string,
  { requestHash: string; promise: Promise<IdempotentOutcome> }
>();

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return Object.fromEntries(entries.map(([key, entryValue]) => [key, canonicalize(entryValue)]));
  }
  return value;
}

function parseStoredHeaders(value: string): Record<string, string> {
  const parsed: unknown = JSON.parse(value);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  return Object.fromEntries(
    Object.entries(parsed as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string"
    )
  );
}

export function executeIdempotent(
  db: Database,
  request: FastifyRequest,
  options: IdempotencyOptions,
  work: () => MutationResult
): IdempotentOutcome {
  const header = request.headers["idempotency-key"];
  const key = typeof header === "string" ? header.trim() : "";
  const scope = request.auth?.accountId ?? "anonymous";

  if (!key) {
    if (options.required) {
      throw invalidRequest("Permintaan tidak lengkap. Coba kirim ulang dari aplikasi.");
    }
    return { ...withTransaction(db, work), replayed: false };
  }

  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw invalidRequest("Permintaan tidak valid. Coba kirim ulang dari aplikasi.");
  }

  const requestHash = sha256Hex(JSON.stringify(canonicalize(options.payload)));

  return withTransaction(db, () => {
    const existing = findIdempotency(db, scope, options.method, options.path, key);

    if (existing) {
      if (existing.expires_at <= nowIso()) {
        deleteIdempotency(db, existing.id);
      } else if (existing.request_hash !== requestHash) {
        throw idempotencyConflict();
      } else {
        return {
          statusCode: existing.response_status,
          body: JSON.parse(existing.response_body) as unknown,
          headers: parseStoredHeaders(existing.response_headers),
          replayed: true
        };
      }
    }

    const result = work();
    if (options.cacheResponse === false) {
      return { ...result, replayed: false };
    }
    const now = nowIso();
    insertIdempotency(db, {
      id: createId("idm"),
      scope,
      method: options.method,
      path: options.path,
      key,
      request_hash: requestHash,
      response_status: result.statusCode,
      response_body: JSON.stringify(result.body ?? null),
      response_headers: JSON.stringify(result.headers ?? {}),
      created_at: now,
      expires_at: new Date(Date.parse(now) + RETENTION_MS).toISOString()
    });
    return { ...result, replayed: false };
  });
}

/**
 * Async-safe idempotency wrapper for routes that perform awaited I/O (DPAPI credential
 * writes or Pi agent runs) outside a synchronous `bun:sqlite` transaction.
 */
export async function executeIdempotentAsync(
  db: Database,
  request: FastifyRequest,
  options: IdempotencyOptions,
  work: () => Promise<PreparedAsyncMutation>
): Promise<IdempotentOutcome> {
  const header = request.headers["idempotency-key"];
  const key = typeof header === "string" ? header.trim() : "";
  const scope = request.auth?.accountId ?? "anonymous";

  if (!key) {
    if (options.required) {
      throw invalidRequest("Permintaan tidak lengkap. Coba kirim ulang dari aplikasi.");
    }
    const prepared = await work();
    return { ...withTransaction(db, prepared.commit), replayed: false };
  }

  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw invalidRequest("Permintaan tidak valid. Coba kirim ulang dari aplikasi.");
  }

  const requestHash = sha256Hex(JSON.stringify(canonicalize(options.payload)));

  const preflight = withTransaction(db, (): IdempotentOutcome | null => {
    const existing = findIdempotency(db, scope, options.method, options.path, key);
    if (!existing) return null;
    if (existing.expires_at <= nowIso()) {
      deleteIdempotency(db, existing.id);
      return null;
    }
    if (existing.request_hash !== requestHash) {
      throw idempotencyConflict();
    }
    return {
      statusCode: existing.response_status,
      body: JSON.parse(existing.response_body) as unknown,
      headers: parseStoredHeaders(existing.response_headers),
      replayed: true
    };
  });

  if (preflight) return preflight;

  const flightKey = `${scope}\u0000${options.method}\u0000${options.path}\u0000${key}`;
  const existingFlight = inFlightAsync.get(flightKey);
  if (existingFlight) {
    if (existingFlight.requestHash !== requestHash) {
      throw idempotencyConflict();
    }
    return existingFlight.promise;
  }

  const promise = Promise.resolve().then(async (): Promise<IdempotentOutcome> => {
    const prepared = await work();

    return withTransaction(db, () => {
      const existing = findIdempotency(db, scope, options.method, options.path, key);
      if (existing && existing.expires_at > nowIso()) {
        if (existing.request_hash !== requestHash) {
          throw idempotencyConflict();
        }
        return {
          statusCode: existing.response_status,
          body: JSON.parse(existing.response_body) as unknown,
          headers: parseStoredHeaders(existing.response_headers),
          replayed: true
        };
      }
      if (existing) {
        deleteIdempotency(db, existing.id);
      }

      const result = prepared.commit();

      if (options.cacheResponse === false) {
        return { ...result, replayed: false };
      }

      const now = nowIso();
      insertIdempotency(db, {
        id: createId("idm"),
        scope,
        method: options.method,
        path: options.path,
        key,
        request_hash: requestHash,
        response_status: result.statusCode,
        response_body: JSON.stringify(result.body ?? null),
        response_headers: JSON.stringify(result.headers ?? {}),
        created_at: now,
        expires_at: new Date(Date.parse(now) + RETENTION_MS).toISOString()
      });
      return { ...result, replayed: false };
    });
  });

  inFlightAsync.set(flightKey, { requestHash, promise });
  try {
    return await promise;
  } finally {
    if (inFlightAsync.get(flightKey)?.promise === promise) {
      inFlightAsync.delete(flightKey);
    }
  }
}
