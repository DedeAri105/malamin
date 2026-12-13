import { Database } from "bun:sqlite";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { AppError, notFound } from "@malamin/core";
import { openDatabase, runMigrations, withTransaction } from "../src/db";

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
        "reminders",
        "assistant_sessions",
        "assistant_messages",
        "assistant_proposals"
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
      expect(applied.count).toBe(16);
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
      expect(applied.count).toBe(16);
    } finally {
      db.close(true);
    }
  });

  it("fails loudly when two migrations share the same numeric prefix", () => {
    const directory = tempDirectory();
    writeFileSync(join(directory, "0001_first.sql"), "CREATE TABLE first (id TEXT);");
    writeFileSync(join(directory, "0001_second.sql"), "CREATE TABLE second (id TEXT);");

    const db = new Database(join(directory, "duplicate.sqlite"), { create: true });
    try {
      let thrown: unknown = null;
      try {
        runMigrations(db, directory);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(AppError);
      expect((thrown as AppError).code).toBe("STORAGE_FAILURE");
    } finally {
      db.close(true);
    }
  });

  it("cascades deletes from assistant_sessions to messages and proposals in 0005_assistant.sql", () => {
    const db = openDatabase(join(tempDirectory(), "assistant_cascade.sqlite"));
    try {
      const now = "2026-11-26T10:00:00Z";
      insertUser(db, "usr_asst");
      db.prepare(
        `INSERT INTO assistant_sessions (id, account_id, title, created_at, updated_at)
         VALUES ('asx_1', 'usr_asst', 'Sesi Uji', ?, ?)`
      ).run(now, now);
      db.prepare(
        `INSERT INTO assistant_messages (id, session_id, account_id, role, content, created_at)
         VALUES ('ams_1', 'asx_1', 'usr_asst', 'assistant', 'Halo', ?)`
      ).run(now);
      db.prepare(
        `INSERT INTO assistant_proposals
          (id, session_id, message_id, account_id, action_type, title, summary, payload_json, diff_json, proposal_hash, expected_context_version, created_at)
         VALUES ('apr_1', 'asx_1', 'ams_1', 'usr_asst', 'create_task_draft', 'T', 'S', '{}', '[]', 'sha256:abc', 1, ?)`
      ).run(now);

      db.prepare("DELETE FROM assistant_sessions WHERE id = 'asx_1'").run();

      const msgCount = db
        .query("SELECT COUNT(*) AS count FROM assistant_messages")
        .get() as { count: number };
      const propCount = db
        .query("SELECT COUNT(*) AS count FROM assistant_proposals")
        .get() as { count: number };
      expect(msgCount.count).toBe(0);
      expect(propCount.count).toBe(0);
    } finally {
      db.close(true);
    }
  });

  it("backfills tags from non-default areas in 0004_tags.sql and keeps default-area rows empty", () => {
    const migrationsSource = fileURLToPath(new URL("../src/db/migrations", import.meta.url));
    const directory = tempDirectory();
    for (const file of ["0001_initial.sql", "0002_planning.sql", "0003_ai.sql"]) {
      copyFileSync(join(migrationsSource, file), join(directory, file));
    }

    const db = new Database(join(directory, "backfill.sqlite"), { create: true });
    try {
      db.exec("PRAGMA foreign_keys = ON");
      runMigrations(db, directory);

      const now = "2026-11-25T10:00:00Z";
      insertUser(db, "usr_mig");
      db.prepare(
        `INSERT INTO areas (id, account_id, type, display_name, planning_defaults, is_default, created_at, updated_at)
         VALUES ('area_def', 'usr_mig', 'personal', 'Pribadi', '{}', 1, ?, ?)`
      ).run(now, now);
      db.prepare(
        `INSERT INTO areas (id, account_id, type, display_name, planning_defaults, is_default, created_at, updated_at)
         VALUES ('area_kuliah', 'usr_mig', 'academic', '  Kuliah SPK  ', '{}', 0, ?, ?)`
      ).run(now, now);

      db.prepare(
        `INSERT INTO task_drafts (id, account_id, title, area_id, created_at, updated_at)
         VALUES ('tdr_def', 'usr_mig', 'Draft Default', 'area_def', ?, ?)`
      ).run(now, now);
      db.prepare(
        `INSERT INTO task_drafts (id, account_id, title, area_id, created_at, updated_at)
         VALUES ('tdr_kuliah', 'usr_mig', 'Draft Kuliah', 'area_kuliah', ?, ?)`
      ).run(now, now);

      db.prepare(
        `INSERT INTO tasks (id, account_id, origin_draft_id, area_id, title, created_at, updated_at)
         VALUES ('tsk_def', 'usr_mig', 'tdr_def', 'area_def', 'Task Default', ?, ?)`
      ).run(now, now);
      db.prepare(
        `INSERT INTO tasks (id, account_id, origin_draft_id, area_id, title, created_at, updated_at)
         VALUES ('tsk_kuliah', 'usr_mig', 'tdr_kuliah', 'area_kuliah', 'Task Kuliah', ?, ?)`
      ).run(now, now);

      copyFileSync(join(migrationsSource, "0004_tags.sql"), join(directory, "0004_tags.sql"));
      runMigrations(db, directory);

      const drafts = db
        .query("SELECT id, tags FROM task_drafts ORDER BY id ASC")
        .all() as Array<{ id: string; tags: string }>;
      expect(drafts).toEqual([
        { id: "tdr_def", tags: "[]" },
        { id: "tdr_kuliah", tags: '["kuliah spk"]' }
      ]);

      const tasks = db
        .query("SELECT id, tags FROM tasks ORDER BY id ASC")
        .all() as Array<{ id: string; tags: string }>;
      expect(tasks).toEqual([
        { id: "tsk_def", tags: "[]" },
        { id: "tsk_kuliah", tags: '["kuliah spk"]' }
      ]);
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
