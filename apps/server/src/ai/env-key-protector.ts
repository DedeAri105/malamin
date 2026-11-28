import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { KeyProtector } from "./dpapi";

const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const AAD = Buffer.from("malamin-byok-master-v1", "utf8");

function parseMasterKey(encoded: string): Buffer {
  const normalized = encoded.trim().replace(/-/g, "+").replace(/_/g, "/");
  const key = Buffer.from(normalized, "base64");
  if (key.byteLength !== 32) {
    throw new Error("MALAMIN_MASTER_KEY harus berisi 32 byte dalam base64/base64url.");
  }
  return key;
}

/**
 * Portable key protector for self-hosting. The master key stays in the process
 * environment/secret manager; it is never written to the credential directory.
 */
export function createEnvMasterKeyProtector(encodedKey: string): KeyProtector {
  const masterKey = parseMasterKey(encodedKey);

  return {
    protect(plaintext: Uint8Array): Uint8Array {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", masterKey, iv);
      cipher.setAAD(AAD);
      const ciphertext = Buffer.concat([
        cipher.update(Buffer.from(plaintext)),
        cipher.final()
      ]);
      return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), ciphertext]);
    },

    unprotect(ciphertext: Uint8Array): Uint8Array {
      const buffer = Buffer.from(ciphertext);
      if (buffer.byteLength < 1 + IV_BYTES + TAG_BYTES) {
        throw new Error("Kunci credential terenkripsi rusak.");
      }
      if (buffer[0] !== VERSION) {
        throw new Error("Versi kunci credential tidak didukung.");
      }
      const iv = buffer.subarray(1, 1 + IV_BYTES);
      const tag = buffer.subarray(1 + IV_BYTES, 1 + IV_BYTES + TAG_BYTES);
      const body = buffer.subarray(1 + IV_BYTES + TAG_BYTES);
      const decipher = createDecipheriv("aes-256-gcm", masterKey, iv);
      decipher.setAAD(AAD);
      decipher.setAuthTag(tag);
      return new Uint8Array(Buffer.concat([decipher.update(body), decipher.final()]));
    }
  };
}

/** Fails closed with an actionable message when no portable key is configured. */
export function createUnavailableProtector(reason: string): KeyProtector {
  const fail = (): never => {
    throw new Error(reason);
  };
  return { protect: fail, unprotect: fail };
}
