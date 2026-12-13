import { Database } from "bun:sqlite";
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runMigrations } from "../src/db";

const migrationsDirectory = fileURLToPath(new URL("../src/db/migrations", import.meta.url));
const directories: string[] = [];

function tempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "malamin-migration-0016-"));
  directories.push(directory);
  return directory;
}

type ColumnInfo = {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
};

function columns(db: Database, table: string): Map<string, ColumnInfo> {
  const rows = db.query(`PRAGMA table_info(${table})`).all() as ColumnInfo[];
  return new Map(rows.map((row) => [row.name, row]));
}

function insertUser(db: Database, id = "usr_migration_0016"): void {
  db.prepare(
    `INSERT INTO users (id, display_name, pin_hash, timezone, onboarding_completed, version, created_at, updated_at)
     VALUES (?, ?, 'hash', 'UTC', 0, 1, ?, ?)`
  ).run(id, id, "2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z");
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe("migration 0016", () => {
  it("adds the unified wiring columns with safe defaults", () => {
    const db = new Database(":memory:");
    try {
      runMigrations(db);

      const capture = columns(db, "agent_capture_sessions");
      expect(capture.get("proposal_ids_json")).toMatchObject({
        type: "TEXT",
        notnull: 1,
        dflt_value: "'[]'"
      });
      expect(capture.get("receipt_json")).toMatchObject({
        type: "TEXT",
        notnull: 0,
        dflt_value: null
      });
      expect(capture.get("pending_questions_json")).toMatchObject({
        type: "TEXT",
        notnull: 0,
        dflt_value: null
      });

      const assistant = columns(db, "assistant_sessions");
      expect(assistant.get("messages_json")).toMatchObject({
        type: "TEXT",
        notnull: 1,
        dflt_value: "'[]'"
      });
      for (const column of [
        "pending_tool_call_id",
        "pending_tool_name",
        "pending_questions_json"
      ]) {
        expect(assistant.get(column)).toMatchObject({
          type: "TEXT",
          notnull: 0,
          dflt_value: null
        });
      }
    } finally {
      db.close(true);
    }
  });

  it("keeps rows written before 0016 readable with safe defaults", () => {
    const directory = tempDirectory();
    for (const file of readdirSync(migrationsDirectory)) {
      if (/^\d{4}_/.test(file) && file < "0016") {
        copyFileSync(join(migrationsDirectory, file), join(directory, file));
      }
    }

    const db = new Database(join(directory, "legacy.sqlite"));
    try {
      runMigrations(db, directory);
      insertUser(db);

      db.prepare(
        `INSERT INTO agent_capture_sessions
          (id, account_id, status, original_text, timezone, messages_json, created_at, updated_at)
         VALUES ('ags_legacy', 'usr_migration_0016', 'waiting_for_user', 'catatan lama', 'Asia/Jakarta', '[{"role":"user"}]', ?, ?)`
      ).run("2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z");

      db.prepare(
        `INSERT INTO assistant_sessions (id, account_id, title, created_at, updated_at)
         VALUES ('ass_legacy', 'usr_migration_0016', 'Asisten lama', ?, ?)`
      ).run("2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z");

      copyFileSync(
        join(migrationsDirectory, "0016_unified_wiring_parity.sql"),
        join(directory, "0016_unified_wiring_parity.sql")
      );
      runMigrations(db, directory);

      const capture = db
        .query("SELECT * FROM agent_capture_sessions WHERE id = 'ags_legacy'")
        .get() as {
        original_text: string;
        messages_json: string;
        proposal_ids_json: string;
        receipt_json: string | null;
        pending_questions_json: string | null;
      };
      expect(capture.original_text).toBe("catatan lama");
      expect(capture.messages_json).toBe('[{"role":"user"}]');
      expect(capture.proposal_ids_json).toBe("[]");
      expect(capture.receipt_json).toBeNull();
      expect(capture.pending_questions_json).toBeNull();

      const assistant = db
        .query("SELECT * FROM assistant_sessions WHERE id = 'ass_legacy'")
        .get() as {
        title: string;
        messages_json: string;
        pending_tool_call_id: string | null;
        pending_tool_name: string | null;
        pending_questions_json: string | null;
      };
      expect(assistant.title).toBe("Asisten lama");
      expect(assistant.messages_json).toBe("[]");
      expect(assistant.pending_tool_call_id).toBeNull();
      expect(assistant.pending_tool_name).toBeNull();
      expect(assistant.pending_questions_json).toBeNull();
    } finally {
      db.close(true);
    }
  });
});
