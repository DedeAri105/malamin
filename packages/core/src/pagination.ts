import { invalidRequest } from "./errors";

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 100;

export function clampPageLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_PAGE_LIMIT;
  if (!Number.isInteger(limit) || limit < 1) {
    throw invalidRequest("limit harus bilangan bulat minimal 1.");
  }
  return Math.min(limit, MAX_PAGE_LIMIT);
}

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeCursor(values: Record<string, string>): string {
  return toBase64Url(JSON.stringify(values));
}

export function decodeCursor(cursor: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(fromBase64Url(cursor));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("cursor bukan object");
    }
    const entries = Object.entries(parsed);
    if (entries.length === 0 || entries.some(([, value]) => typeof value !== "string")) {
      throw new Error("cursor tidak lengkap");
    }
    return Object.fromEntries(entries) as Record<string, string>;
  } catch {
    throw invalidRequest("Cursor tidak valid.");
  }
}
