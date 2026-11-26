import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AppError, notFound } from "@malamin/core";
import { openDatabase, runMigrations, withTransaction } from "./db";

const directories: string[] = [];

function tempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "malamin-db-"));
  directories.push(directory);
  return directory;
}

function insertUser(db: Database, id = "usr_rollback"): void {
  db.prepare(
    `INSERT INTO users (id, display_name, pin_hash, timezone, onboarding_completed, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, 1, ?, ?)`
  ).run(id, id, "hash", "UTC", "2026-11-25T10:00:00Z", "2026-11-25T10:00:00Z");
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    try {
      rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EBUSY")) throw error;
    }
  }
});

describe("SQLite setup", () => {
  it("runs ordered migrations with WAL and foreign keys enabled", () => {
    const db = openDatabase(join(tempDirectory(), "test.sqlite"));
    try {
      const tables = new Set(
        (
          db
            .query("SELECT name FROM sqlite_master WHERE type = 'table'")
            .all() as Array<{ name: string }>
        ).map((row) => row.name)
      );

      for (const table of [
        "schema_migrations",
        "users",
        "sessions",
        "areas",
        "task_drafts",
        "tasks",
        "availability",
        "commitments",
        "audit_events",
        "idempotency_keys",
        "planning_contexts",
        "preparation_proposals",
        "preparation_steps",
        "plan_drafts",
        "approvals",
        "plan_revisions",
        "reminders"
      ]) {
        expect(tables.has(table)).toBe(true);
      }

      const journal = db.query("PRAGMA journal_mode").get() as { journal_mode: string };
      expect(journal.journal_mode.toLowerCase()).toBe("wal");

      const foreignKeys = db.query("PRAGMA foreign_keys").get() as { foreign_keys: number };
      expect(foreignKeys.foreign_keys).toBe(1);

      const applied = db
        .query("SELECT COUNT(*) AS count FROM schema_migrations")
        .get() as { count: number };
      expect(applied.count).toBe(3);
    } finally {
      db.close(true);
    }
  });

  it("does not reapply migrations on a second run", () => {
    const db = openDatabase(join(tempDirectory(), "test.sqlite"));
    try {
      runMigrations(db);
      runMigrations(db);
      const applied = db
        .query("SELECT COUNT(*) AS count FROM schema_migrations")
        .get() as { count: number };
      expect(applied.count).toBe(3);
    } finally {
      db.close(true);
    }
  });

  it("rolls back a failing migration as a unit", () => {
    const directory = tempDirectory();
    writeFileSync(
      join(directory, "0001_broken.sql"),
      "CREATE TABLE should_rollback (id TEXT);\nINSERT INTO missing_table VALUES (1);"
    );

    const db = new Database(join(directory, "test.sqlite"), { create: true });
    try {
      expect(() => runMigrations(db, directory)).toThrowError();

      const tables = (
        db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
          name: string;
        }>
      ).map((row) => row.name);
      expect(tables).not.toContain("should_rollback");

      const applied = db
        .query("SELECT COUNT(*) AS count FROM schema_migrations")
        .get() as { count: number };
      expect(applied.count).toBe(0);
    } finally {
      db.close(true);
    }
  });

  it("enforces foreign keys", () => {
    const db = openDatabase(join(tempDirectory(), "test.sqlite"));
    try {
      expect(() =>
        db
          .prepare(
            `INSERT INTO areas (id, account_id, type, display_name, planning_defaults, created_at, updated_at)
             VALUES ('area_orphan', 'usr_missing', 'personal', 'X', '{}', ?, ?)`
          )
          .run("2026-11-25T10:00:00Z", "2026-11-25T10:00:00Z")
      ).toThrowError();
    } finally {
      db.close(true);
    }
  });
});

describe("withTransaction", () => {
  it("rolls back all writes and reports STORAGE_FAILURE on an unexpected error", () => {
    const db = openDatabase(join(tempDirectory(), "test.sqlite"));
    try {
      let failure: unknown;
      try {
        withTransaction(db, () => {
          insertUser(db);
          throw new Error("disk exploded");
        });
      } catch (error) {
        failure = error;
      }

      expect(failure).toBeInstanceOf(AppError);
      expect((failure as AppError).code).toBe("STORAGE_FAILURE");
      expect((failure as AppError).statusCode).toBe(500);

      const count = db.query("SELECT COUNT(*) AS count FROM users").get() as { count: number };
      expect(count.count).toBe(0);
    } finally {
      db.close(true);
    }
  });

  it("passes AppError through after rolling back", () => {
    const db = openDatabase(join(tempDirectory(), "test.sqlite"));
    try {
      let failure: unknown;
      try {
        withTransaction(db, () => {
          insertUser(db);
          throw notFound("hilang");
        });
      } catch (error) {
        failure = error;
      }

      expect((failure as AppError).code).toBe("NOT_FOUND");
      const count = db.query("SELECT COUNT(*) AS count FROM users").get() as { count: number };
      expect(count.count).toBe(0);
    } finally {
      db.close(true);
    }
  });

  it("commits writes when the callback succeeds", () => {
    const db = openDatabase(join(tempDirectory(), "test.sqlite"));
    try {
      withTransaction(db, () => insertUser(db, "usr_commit"));
      const count = db.query("SELECT COUNT(*) AS count FROM users").get() as { count: number };
      expect(count.count).toBe(1);
    } finally {
      db.close(true);
    }
  });
});
