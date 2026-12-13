import { Database } from "bun:sqlite";
import { chmodSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, storageFailure } from "@malamin/core";

export type Db = Database;

const MIGRATIONS_DIR = fileURLToPath(new URL("./migrations", import.meta.url));

let savepointSeq = 0;

export function withTransaction<T>(db: Database, work: () => T): T {
  if ((db as Database & { inTransaction?: boolean }).inTransaction === true) {
    // A caller already owns the transaction: isolate this unit with a savepoint so a
    // failure rolls back only this work instead of the whole outer transaction.
    const savepoint = `malamin_sp_${(savepointSeq += 1)}`;
    db.exec(`SAVEPOINT ${savepoint}`);
    try {
      const result = work();
      db.exec(`RELEASE ${savepoint}`);
      return result;
    } catch (error) {
      try {
        db.exec(`ROLLBACK TO ${savepoint}`);
        db.exec(`RELEASE ${savepoint}`);
      } catch {
        // The connection may already be unusable; the original error below is authoritative.
      }
      if (error instanceof AppError) throw error;
      throw storageFailure(error);
    }
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // The connection may already be unusable; the original error below is authoritative.
    }
    if (error instanceof AppError) throw error;
    throw storageFailure(error);
  }
}

export function runMigrations(db: Database, directory: string = MIGRATIONS_DIR): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)"
  );

  const files = readdirSync(directory)
    .filter((file) => /^\d{4}_[A-Za-z0-9_-]+\.sql$/.test(file))
    .sort();

  const seenVersions = new Map<number, string>();
  for (const file of files) {
    const version = Number(file.slice(0, 4));
    const duplicate = seenVersions.get(version);
    if (duplicate) {
      throw storageFailure(
        new Error(`Migration prefix ${file.slice(0, 4)} dipakai ganda: ${duplicate} dan ${file}.`)
      );
    }
    seenVersions.set(version, file);
  }

  for (const file of files) {
    const version = Number(file.slice(0, 4));
    const applied = db.query("SELECT version FROM schema_migrations WHERE version = ?").get(version);
    if (applied) continue;

    const sql = readFileSync(join(directory, file), "utf8");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(
        version,
        file,
        new Date().toISOString()
      );
      db.exec("COMMIT");
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Keep the migration error as the failure cause.
      }
      throw storageFailure(error);
    }
  }
}

export function openDatabase(path: string): Database {
  const db = new Database(path, { create: true });
  try {
    chmodSync(path, 0o600);
  } catch {
    // File permissions are best-effort on platforms without POSIX modes.
  }
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  runMigrations(db);
  return db;
}

export function nowIso(): string {
  return new Date().toISOString();
}
