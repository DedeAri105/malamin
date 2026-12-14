import type { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { nowIso, openDatabase, withTransaction } from "../db";
import { hashPin } from "../http/security";
import {
  countUsers,
  deleteAllSessions,
  listUsers,
  updateUserPinHash
} from "../repositories/accounts";

export const RESET_PIN_PATTERN = /^\d{6,12}$/;

/**
 * Replaces the PIN hash of the single local account and revokes (deletes) all
 * of its sessions, leaving every other row untouched. Throws without changing
 * anything unless the PIN format is valid and exactly one account exists.
 * The PIN and its hash are never logged or returned.
 */
export async function resetPinInDb(db: Database, newPin: string): Promise<void> {
  if (!RESET_PIN_PATTERN.test(newPin)) {
    throw new Error("PIN baru harus berupa 6-12 digit angka.");
  }

  const users = listUsers(db);
  if (users.length !== 1) {
    throw new Error(
      `Reset PIN membutuhkan tepat 1 akun lokal, tetapi ditemukan ${countUsers(db)} akun. Operasi dibatalkan.`
    );
  }

  const user = users[0] as (typeof users)[number];
  const pinHash = await hashPin(newPin);
  const updatedAt = nowIso();

  withTransaction(db, () => {
    updateUserPinHash(db, user.id, pinHash, updatedAt);
    deleteAllSessions(db, user.id);
  });
}

function resolveDatabasePath(env: NodeJS.ProcessEnv): string {
  // Same env var and default as createApp() in src/app.ts.
  return env.MALAMIN_DB_PATH ?? "malamin.sqlite";
}

function promptPin(label: string): Promise<string> {
  const stdin = process.stdin;
  // Prompts go to stderr so stdout stays clean; typed characters are never echoed.
  const promptOut = process.stderr;

  if (stdin.isTTY && typeof stdin.setRawMode === "function") {
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    let value = "";
    let settled = false;

    const cleanup = (): void => {
      stdin.off("data", onData);
      stdin.setRawMode?.(false);
      stdin.pause();
    };
    const finish = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      promptOut.write("\n");
      resolve(value);
    };
    const abort = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      promptOut.write("\n");
      reject(new Error("Reset PIN dibatalkan."));
    };
    const onData = (chunk: Buffer): void => {
      for (const ch of chunk.toString("utf8")) {
        if (ch === "\r" || ch === "\n") {
          finish();
          return;
        }
        if (ch === "\u0003") {
          abort();
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          value = value.slice(0, -1);
        } else if (ch >= " " && ch !== "\u007f") {
          value += ch;
        }
      }
    };

    promptOut.write(label);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
    return promise;
  }

  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const rl = createInterface({ input: stdin, output: promptOut, terminal: false });
  rl.question(label, (answer) => {
    rl.close();
    resolve(answer.trim());
  });
  rl.on("close", () => reject(new Error("Input dibatalkan.")));
  return promise;
}

async function readNewPin(env: NodeJS.ProcessEnv): Promise<string> {
  const fromEnv = env.MALAMIN_RESET_PIN?.trim();
  if (fromEnv) return fromEnv;

  if (!process.stdin.isTTY) {
    throw new Error(
      "Terminal interaktif tidak tersedia. Jalankan dari terminal, atau set MALAMIN_RESET_PIN untuk penggunaan non-interaktif."
    );
  }

  const first = await promptPin("PIN baru (6-12 digit): ");
  const second = await promptPin("Ulangi PIN baru: ");
  if (first !== second) {
    throw new Error("Konfirmasi PIN tidak sama. Operasi dibatalkan.");
  }
  return first;
}

async function main(): Promise<void> {
  const dbPath = resolveDatabasePath(process.env);
  if (!dbPath.trim() || !existsSync(dbPath)) {
    throw new Error(
      "Database tidak ditemukan di path yang dikonfigurasi (MALAMIN_DB_PATH). Operasi dibatalkan."
    );
  }

  const newPin = await readNewPin(process.env);
  if (!RESET_PIN_PATTERN.test(newPin)) {
    throw new Error("PIN baru harus berupa 6-12 digit angka. Operasi dibatalkan.");
  }

  const db = openDatabase(dbPath);
  try {
    await resetPinInDb(db, newPin);
  } finally {
    db.close();
  }

  console.log("PIN berhasil diubah dan semua sesi telah dicabut. Masuk dengan PIN baru.");
}

// Only run when executed directly (`bun run reset-pin`), not when imported by tests.
const entryPath = process.argv[1];
if (entryPath && resolve(entryPath) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Reset PIN gagal.");
    process.exit(1);
  });
}
