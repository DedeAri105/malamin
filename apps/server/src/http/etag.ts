import type { FastifyRequest } from "fastify";
import { invalidRequest, syncConflict } from "@malamin/core";

export function resourceEtag(version: number): string {
  return `"v${version}"`;
}

function headerValue(value: string | string[] | undefined): string | null {
  if (value === undefined) return null;
  return Array.isArray(value) ? value.join(",") : value;
}

function normalizeEtag(value: string): string {
  return value.trim().replace(/^W\//, "").replace(/^"(.*)"$/, "$1");
}

function matchesVersion(header: string, version: number): boolean {
  return header
    .split(",")
    .map(normalizeEtag)
    .some((candidate) => candidate === `v${version}` || candidate === String(version));
}

export function requireIfMatch(request: FastifyRequest, version: number): void {
  const header = headerValue(request.headers["if-match"]);
  if (!header) {
    throw invalidRequest("Header If-Match wajib diisi untuk mengubah data.");
  }
  if (!matchesVersion(header, version)) {
    throw syncConflict();
  }
}

export function hasIfNoneMatch(request: FastifyRequest): boolean {
  return headerValue(request.headers["if-none-match"]) !== null;
}

export function requireIfNoneMatchStar(request: FastifyRequest): void {
  const header = headerValue(request.headers["if-none-match"]);
  if (header === null) return;
  if (header.trim() !== "*") {
    throw invalidRequest("Gunakan If-None-Match: * untuk membuat data baru.");
  }
}
