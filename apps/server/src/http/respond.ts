import type { FastifyReply } from "fastify";
import type { IdempotentOutcome } from "./idempotency";

export function sendOutcome(reply: FastifyReply, outcome: IdempotentOutcome): FastifyReply {
  reply.code(outcome.statusCode);
  for (const [name, value] of Object.entries(outcome.headers ?? {})) {
    reply.header(name, value);
  }
  return reply.send(outcome.body);
}
