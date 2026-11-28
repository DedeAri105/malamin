import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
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
const RECORD_VERSION = 1;

type EncryptedCredentialRecord = {
  version: 1;
  providerId: string;
  type: Credential["type"];
  wrappedKey: string;
  iv: string;
  authTag: string;
  ciphertext: string;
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
      typeof parsed.ciphertext !== "string"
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

      return {
        version: RECORD_VERSION,
        providerId,
        type: credential.type,
        wrappedKey: Buffer.from(wrappedKey).toString("base64"),
        iv: iv.toString("base64"),
        authTag: authTag.toString("base64"),
        ciphertext: ciphertext.toString("base64"),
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
      return next;
    });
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
