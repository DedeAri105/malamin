import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { join } from "node:path";
import type {
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore
} from "@earendil-works/pi-ai";
import { createWindowsDpapiProtector, type KeyProtector } from "./dpapi";
import { createEnvMasterKeyProtector, createUnavailableProtector } from "./env-key-protector";

const PROVIDER_ID_PATTERN = /^[a-zA-Z0-9._-]{1,128}$/;
const FILE_SUFFIX = ".cred.json";
const VERIFICATION_SUFFIX = ".verification.json";
const RECORD_VERSION = 1;

/** Env key inside the encrypted api-key credential that carries `base_url` (custom-openai). */
export const CREDENTIAL_BASE_URL_ENV_KEY = "MALAMIN_BASE_URL";

export type ProviderVerificationStatus = "untested" | "verified" | "failed";
export type ProviderErrorCategory = "auth" | "model" | "network" | "rate_limit" | "app_error";

/**
 * Non-secret metadata about the last connection test for one provider.
 * `credential_fingerprint` is a SHA-256 hash (never the key itself) tying the
 * record to the credential it was measured against.
 */
export type ProviderVerificationRecord = {
  providerId: string;
  verification_status: ProviderVerificationStatus;
  verified_at: string | null;
  last_error_category: ProviderErrorCategory | null;
  last_latency_ms: number | null;
  credential_fingerprint?: string;
};

export type RecordProviderVerificationInput = {
  verification_status: Exclude<ProviderVerificationStatus, "untested">;
  verified_at: string | null;
  last_error_category: ProviderErrorCategory | null;
  last_latency_ms: number | null;
};

/** Extracts the stored `base_url` from an api-key credential, if any. */
export function getCredentialBaseUrl(credential: Credential | undefined): string | undefined {
  if (!credential || credential.type !== "api_key") return undefined;
  const value =
    credential.env?.[CREDENTIAL_BASE_URL_ENV_KEY] ?? credential.env?.["base_url"];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/** Hash of the secret-bearing parts of a credential; safe to persist/compare, never the key. */
export function credentialFingerprint(credential: Credential | undefined): string | undefined {
  if (!credential) return undefined;
  const keyPart =
    credential.type === "api_key"
      ? (credential.key ?? "")
      : (credential.access ?? "") + "\0" + (credential.refresh ?? "");
  const material = `${credential.type}\0${keyPart}\0${getCredentialBaseUrl(credential) ?? ""}`;
  return createHash("sha256").update(material, "utf8").digest("hex");
}

type EncryptedCredentialRecord = {
  version: 1;
  providerId: string;
  type: Credential["type"];
  wrappedKey: string;
  iv: string;
  authTag: string;
  ciphertext: string;
  /**
   * Plaintext copy of `base_url` for custom-openai (not a secret; may be shown
   * in status). The authoritative value also lives inside the encrypted
   * payload (`credential.env[CREDENTIAL_BASE_URL_ENV_KEY]`).
   */
  baseUrl?: string;
  updatedAt: string;
};

function assertValidProviderId(providerId: string): void {
  if (!PROVIDER_ID_PATTERN.test(providerId) || providerId === "." || providerId === "..") {
    throw new Error(`Provider ID tidak valid: ${providerId}`);
  }
}

function checkAborted(options?: AuthOperationOptions): void {
  if (options?.signal?.aborted) {
    throw options.signal.reason ?? new Error("Operasi credential dibatalkan.");
  }
}

/**
 * Persistent BYOK credential store implementing `@earendil-works/pi-ai`'s `CredentialStore`.
 *
 * Security model:
 * - One file per `providerId` inside `directory` (`<providerId>.cred.json`).
 * - Each credential is encrypted with AES-256-GCM using a fresh 32-byte random data key
 *   and 12-byte random IV.
 * - The 32-byte data key is wrapped by an injected protector: Windows DPAPI locally,
 *   or `MALAMIN_MASTER_KEY` for portable Linux/self-host deployment. No plaintext API
 *   key or raw master key is written to disk, SQLite, logs, or exports.
 * - `delete(providerId)` removes the file containing both ciphertext and wrapped key.
 * - `list()` inspects only non-secret `{ providerId, type }` metadata without decrypting.
 */
export class EncryptedCredentialStore implements CredentialStore {
  private readonly directory: string;
  private readonly protector: KeyProtector;
  private readonly chains = new Map<string, Promise<void>>();

  constructor(directory: string, protector: KeyProtector) {
    this.directory = directory;
    this.protector = protector;
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
  }

  private filePath(providerId: string): string {
    assertValidProviderId(providerId);
    return join(this.directory, `${providerId}${FILE_SUFFIX}`);
  }

  private enqueue<T>(providerId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(providerId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.chains.set(providerId, tail);

    return previous
      .catch(() => undefined)
      .then(task)
      .finally(() => {
        release();
        if (this.chains.get(providerId) === tail) {
          this.chains.delete(providerId);
        }
      });
  }

  private readRecordSync(providerId: string): EncryptedCredentialRecord | null {
    const path = this.filePath(providerId);
    if (!existsSync(path)) return null;
    const raw = readFileSync(path, "utf8");
    const parsed = JSON.parse(raw) as Partial<EncryptedCredentialRecord>;
    if (
      parsed.version !== RECORD_VERSION ||
      parsed.providerId !== providerId ||
      (parsed.type !== "api_key" && parsed.type !== "oauth") ||
      typeof parsed.wrappedKey !== "string" ||
      typeof parsed.iv !== "string" ||
      typeof parsed.authTag !== "string" ||
      typeof parsed.ciphertext !== "string" ||
      (parsed.baseUrl !== undefined && typeof parsed.baseUrl !== "string")
    ) {
      throw new Error(`Format file credential rusak untuk provider ${providerId}.`);
    }
    return parsed as EncryptedCredentialRecord;
  }

  private decryptRecord(record: EncryptedCredentialRecord): Credential {
    const wrappedKey = new Uint8Array(Buffer.from(record.wrappedKey, "base64"));
    const dataKey = this.protector.unprotect(wrappedKey);
    try {
      const iv = Buffer.from(record.iv, "base64");
      const authTag = Buffer.from(record.authTag, "base64");
      const ciphertext = Buffer.from(record.ciphertext, "base64");
      const decipher = createDecipheriv("aes-256-gcm", dataKey, iv);
      decipher.setAAD(Buffer.from(record.providerId, "utf8"));
      decipher.setAuthTag(authTag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
        "utf8"
      );
      return JSON.parse(plaintext) as Credential;
    } finally {
      dataKey.fill(0);
    }
  }

  private encryptRecord(providerId: string, credential: Credential): EncryptedCredentialRecord {
    const dataKey = randomBytes(32);
    try {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", dataKey, iv);
      cipher.setAAD(Buffer.from(providerId, "utf8"));
      const serialized = Buffer.from(JSON.stringify(credential), "utf8");
      const ciphertext = Buffer.concat([cipher.update(serialized), cipher.final()]);
      const authTag = cipher.getAuthTag();
      const wrappedKey = this.protector.protect(new Uint8Array(dataKey));

      const baseUrl = getCredentialBaseUrl(credential);
      return {
        version: RECORD_VERSION,
        providerId,
        type: credential.type,
        wrappedKey: Buffer.from(wrappedKey).toString("base64"),
        iv: iv.toString("base64"),
        authTag: authTag.toString("base64"),
        ciphertext: ciphertext.toString("base64"),
        ...(baseUrl !== undefined ? { baseUrl } : {}),
        updatedAt: new Date().toISOString()
      };
    } finally {
      dataKey.fill(0);
    }
  }

  private writeRecordAtomicSync(providerId: string, record: EncryptedCredentialRecord): void {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const targetPath = this.filePath(providerId);
    const tempPath = `${targetPath}.${randomBytes(6).toString("hex")}.tmp`;
    writeFileSync(tempPath, JSON.stringify(record, null, 2), { encoding: "utf8", mode: 0o600 });
    renameSync(tempPath, targetPath);
  }

  async read(providerId: string, options?: AuthOperationOptions): Promise<Credential | undefined> {
    checkAborted(options);
    assertValidProviderId(providerId);
    const record = this.readRecordSync(providerId);
    if (!record) return undefined;
    return this.decryptRecord(record);
  }

  async list(options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
    checkAborted(options);
    if (!existsSync(this.directory)) return [];
    const entries = readdirSync(this.directory)
      .filter((name) => name.endsWith(FILE_SUFFIX))
      .sort();

    const infos: CredentialInfo[] = [];
    for (const filename of entries) {
      const providerId = filename.slice(0, -FILE_SUFFIX.length);
      if (!PROVIDER_ID_PATTERN.test(providerId)) continue;
      const record = this.readRecordSync(providerId);
      if (!record) continue;
      infos.push({
        providerId: record.providerId,
        type: record.type
      });
    }
    return infos;
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions
  ): Promise<Credential | undefined> {
    checkAborted(options);
    assertValidProviderId(providerId);

    return this.enqueue(providerId, async () => {
      checkAborted(options);
      const existingRecord = this.readRecordSync(providerId);
      const current = existingRecord ? this.decryptRecord(existingRecord) : undefined;
      const next = await fn(current);
      if (next === undefined) {
        return current;
      }
      const encrypted = this.encryptRecord(providerId, next);
      this.writeRecordAtomicSync(providerId, encrypted);
      // A new/changed credential invalidates any earlier verification result.
      this.deleteVerificationSync(providerId);
      return next;
    });
  }

  private verificationFilePath(providerId: string): string {
    assertValidProviderId(providerId);
    return join(this.directory, `${providerId}${VERIFICATION_SUFFIX}`);
  }

  private deleteVerificationSync(providerId: string): void {
    const path = this.verificationFilePath(providerId);
    if (existsSync(path)) {
      unlinkSync(path);
    }
  }

  private readVerificationSync(providerId: string): ProviderVerificationRecord | null {
    const path = this.verificationFilePath(providerId);
    if (!existsSync(path)) return null;
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<ProviderVerificationRecord>;
      const categories: readonly string[] = ["auth", "model", "network", "rate_limit", "app_error"];
      if (
        parsed.providerId !== providerId ||
        (parsed.verification_status !== "verified" && parsed.verification_status !== "failed" && parsed.verification_status !== "untested") ||
        (parsed.verified_at !== null && typeof parsed.verified_at !== "string") ||
        (parsed.last_error_category !== null && !categories.includes(parsed.last_error_category ?? "")) ||
        (parsed.last_latency_ms !== null && (typeof parsed.last_latency_ms !== "number" || !Number.isInteger(parsed.last_latency_ms) || parsed.last_latency_ms < 0))
      ) {
        return null;
      }
      return {
        providerId,
        verification_status: parsed.verification_status,
        verified_at: parsed.verified_at ?? null,
        last_error_category: (parsed.last_error_category ?? null) as ProviderErrorCategory | null,
        last_latency_ms: parsed.last_latency_ms ?? null,
        ...(typeof parsed.credential_fingerprint === "string" ? { credential_fingerprint: parsed.credential_fingerprint } : {})
      };
    } catch {
      return null;
    }
  }

  private writeVerificationAtomicSync(providerId: string, record: ProviderVerificationRecord): void {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const targetPath = this.verificationFilePath(providerId);
    const tempPath = `${targetPath}.${randomBytes(6).toString("hex")}.tmp`;
    writeFileSync(tempPath, JSON.stringify(record, null, 2), { encoding: "utf8", mode: 0o600 });
    renameSync(tempPath, targetPath);
  }

  /**
   * Synchronous plaintext `base_url` lookup (custom-openai). Tries the
   * plaintext record field first, then the encrypted payload. Returns
   * `undefined` when no base URL is stored or the record cannot be read.
   */
  readStoredBaseUrlSync(providerId: string): string | undefined {
    try {
      const record = this.readRecordSync(providerId);
      if (!record) return undefined;
      if (typeof record.baseUrl === "string" && record.baseUrl.trim().length > 0) {
        return record.baseUrl.trim();
      }
      return getCredentialBaseUrl(this.decryptRecord(record));
    } catch {
      return undefined;
    }
  }

  async readStoredBaseUrl(providerId: string): Promise<string | undefined> {
    assertValidProviderId(providerId);
    const syncValue = this.readStoredBaseUrlSync(providerId);
    if (syncValue !== undefined) return syncValue;
    try {
      return getCredentialBaseUrl(await this.read(providerId));
    } catch {
      return undefined;
    }
  }

  async readVerification(providerId: string): Promise<ProviderVerificationRecord | null> {
    assertValidProviderId(providerId);
    return this.readVerificationSync(providerId);
  }

  /**
   * Persists the last connection-test result for a provider (mode 0600, no
   * secrets — only a credential fingerprint hash). A failed re-test keeps the
   * previous `verified_at`; a successful one stamps it.
   */
  async recordVerification(
    providerId: string,
    input: RecordProviderVerificationInput
  ): Promise<ProviderVerificationRecord> {
    assertValidProviderId(providerId);
    return this.enqueue(providerId, async () => {
      const existing = this.readVerificationSync(providerId);
      let fingerprint: string | undefined;
      try {
        fingerprint = credentialFingerprint(await this.read(providerId));
      } catch {
        fingerprint = existing?.credential_fingerprint;
      }
      const record: ProviderVerificationRecord = {
        providerId,
        verification_status: input.verification_status,
        verified_at:
          input.verification_status === "verified"
            ? input.verified_at
            : (existing?.verified_at ?? input.verified_at ?? null),
        last_error_category: input.last_error_category,
        last_latency_ms:
          input.last_latency_ms !== null && Number.isFinite(input.last_latency_ms)
            ? Math.max(0, Math.round(input.last_latency_ms))
            : null,
        ...(fingerprint !== undefined ? { credential_fingerprint: fingerprint } : {})
      };
      this.writeVerificationAtomicSync(providerId, record);
      return record;
    });
  }

  async clearVerification(providerId: string): Promise<void> {
    assertValidProviderId(providerId);
    this.deleteVerificationSync(providerId);
  }

  async delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
    checkAborted(options);
    assertValidProviderId(providerId);

    await this.enqueue(providerId, async () => {
      checkAborted(options);
      const targetPath = this.filePath(providerId);
      if (existsSync(targetPath)) {
        unlinkSync(targetPath);
      }
      this.deleteVerificationSync(providerId);
    });
  }
}

/**
 * Chooses the portable master-key protector when configured, otherwise DPAPI on
 * Windows. Other platforms fail closed on write/read instead of silently using
 * an unencrypted fallback.
 */
export function createCredentialStore(
  directory: string,
  env: NodeJS.ProcessEnv = process.env
): EncryptedCredentialStore {
  const masterKey = env.MALAMIN_MASTER_KEY?.trim();
  if (masterKey) {
    return new EncryptedCredentialStore(directory, createEnvMasterKeyProtector(masterKey));
  }
  if (process.platform === "win32") {
    return new EncryptedCredentialStore(directory, createWindowsDpapiProtector());
  }
  return new EncryptedCredentialStore(
    directory,
    createUnavailableProtector(
      "BYOK di platform ini memerlukan MALAMIN_MASTER_KEY (32 byte base64)."
    )
  );
}
