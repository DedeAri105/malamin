const REDACTED = "[REDACTED]";

const SECRET_KEY_NAMES = new Set([
  "api_key",
  "apikey",
  "authorization",
  "cookie",
  "key",
  "password",
  "pin",
  "pin_hash",
  "refresh",
  "refresh_token",
  "access",
  "access_token",
  "id_token",
  "client_secret",
  "private_key",
  "secret",
  "session_token",
  "token",
  "token_hash",
  "wrappedkey",
  "wrapped_key"
]);

const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  // JWTs (header.payload.signature) can leak without a Bearer prefix.
  /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g,
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bgsk_[A-Za-z0-9_-]{16,}\b/g,
  /\bxai-[A-Za-z0-9_-]{16,}\b/g,
  /\bor-v1-[A-Za-z0-9_-]{16,}\b/g,
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{16,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g
];

export function redactString(input: string, extraSecrets: readonly string[] = []): string {
  let output = input;
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 6) {
      output = output.split(secret).join(REDACTED);
    }
  }
  for (const pattern of SECRET_VALUE_PATTERNS) {
    output = output.replace(pattern, REDACTED);
  }
  return output;
}

export function redactUnknown(value: unknown, extraSecrets: readonly string[] = []): unknown {
  if (typeof value === "string") {
    return redactString(value, extraSecrets);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactUnknown(item, extraSecrets));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_NAMES.has(k.toLowerCase())) {
        out[k] = REDACTED;
      } else {
        out[k] = redactUnknown(v, extraSecrets);
      }
    }
    return out;
  }
  return value;
}

export function redactRecord(
  details: Record<string, unknown>,
  extraSecrets: readonly string[] = []
): Record<string, unknown> {
  return redactUnknown(details, extraSecrets) as Record<string, unknown>;
}
