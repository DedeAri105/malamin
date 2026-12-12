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
  const directory = mkdtempSync(join(tmpdir(), "malamin-migration-0015-"));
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

function insertUser(db: Database, id = "usr_migration"): void {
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

describe("migration 0015", () => {
  it("adds columns with the requested defaults and nullable preferences", () => {
    const db = new Database(":memory:");
    try {
      runMigrations(db);

      const capture = columns(db, "agent_capture_sessions");
      expect(capture.get("messages_json")).toMatchObject({
        type: "TEXT",
        notnull: 1,
        dflt_value: "'[]'"
      });
      expect(capture.get("pending_tool_call_id")).toMatchObject({
        type: "TEXT",
        notnull: 0,
        dflt_value: null
      });
      expect(capture.get("pending_tool_name")).toMatchObject({
        type: "TEXT",
        notnull: 0,
        dflt_value: null
      });
      expect(capture.get("session_mode")).toMatchObject({
        type: "TEXT",
        notnull: 1,
        dflt_value: "'quick'"
      });

      const commitment = columns(db, "commitments");
      expect(commitment.get("block_kind")).toMatchObject({
        type: "TEXT",
        notnull: 1,
        dflt_value: "'fixed'"
      });

      for (const table of ["plan_drafts", "plan_revisions"]) {
        expect(columns(db, table).get("strategy_json")).toMatchObject({
          type: "TEXT",
          notnull: 1,
          dflt_value: "'{}'"
        });
      }

      const availability = columns(db, "availability");
      for (const column of [
        "focus_start",
        "focus_end",
        "preferred_session_minutes",
        "preferred_break_minutes"
      ]) {
        expect(availability.get(column)?.dflt_value).toBeNull();
        expect(availability.get(column)?.notnull).toBe(0);
      }
      expect(availability.get("preferred_session_minutes")?.type).toBe("INTEGER");
      expect(availability.get("preferred_break_minutes")?.type).toBe("INTEGER");

      const selection = columns(db, "ai_selections");
      expect(selection.get("mode")).toMatchObject({
        type: "TEXT",
        notnull: 1,
        dflt_value: "'auto'"
      });
      expect(selection.get("overrides_json")).toMatchObject({
        type: "TEXT",
        notnull: 1,
        dflt_value: "'{}'"
      });

      const pairing = columns(db, "device_pairing_tokens");
      expect([...pairing.keys()]).toEqual([
        "id",
        "account_id",
        "token_hash",
        "device_hint",
        "expires_at",
        "consumed_at",
        "created_at"
      ]);
      expect(pairing.get("token_hash")?.notnull).toBe(1);
      expect(pairing.get("consumed_at")?.notnull).toBe(0);
    } finally {
      db.close(true);
    }
  });

  it("creates the pairing lookup index and the token hash uniqueness index", () => {
    const db = new Database(":memory:");
    try {
      runMigrations(db);

      const indexes = db.query("PRAGMA index_list(device_pairing_tokens)").all() as Array<{
        name: string;
        unique: number;
        origin: string;
      }>;

      const lookup = indexes.find(
        (index) => index.name === "idx_device_pairing_tokens_account_expires"
      );
      expect(lookup).toBeDefined();
      expect(lookup?.unique).toBe(0);
      const lookupColumns = (
        db.query(`PRAGMA index_info(${lookup!.name})`).all() as Array<{ name: string }>
      ).map((row) => row.name);
      expect(lookupColumns).toEqual(["account_id", "expires_at"]);

      const unique = indexes.find((index) => index.unique === 1);
      expect(unique).toBeDefined();
      const uniqueColumns = (
        db.query(`PRAGMA index_info(${unique!.name})`).all() as Array<{ name: string }>
      ).map((row) => row.name);
      expect(uniqueColumns).toEqual(["token_hash"]);
    } finally {
      db.close(true);
    }
  });

  it("enforces the new CHECK constraints", () => {
    const db = new Database(":memory:");
    try {
      runMigrations(db);
      insertUser(db);

      const insertCommitment = db.prepare(
        `INSERT INTO commitments (id, account_id, title, start_at, end_at, block_kind, created_at, updated_at)
         VALUES (?, 'usr_migration', 'Rapat', '2026-12-02T09:00:00Z', '2026-12-02T10:00:00Z', ?, ?, ?)`
      );
      expect(() =>
        insertCommitment.run("cmt_invalid", "sometimes", "2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z")
      ).toThrow(/CHECK/);
      expect(() =>
        insertCommitment.run("cmt_flexible", "flexible", "2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z")
      ).not.toThrow();

      const insertSelection = db.prepare(
        `INSERT INTO ai_selections (account_id, provider, model, mode, updated_at)
         VALUES ('usr_migration', 'faux', 'faux-chat-1', ?, '2026-12-01T10:00:00Z')`
      );
      expect(() => insertSelection.run("sometimes")).toThrow(/CHECK/);
      expect(() => insertSelection.run("manual")).not.toThrow();
    } finally {
      db.close(true);
    }
  });

  it("keeps rows written before 0015 readable with safe defaults", () => {
    const directory = tempDirectory();
    for (const file of readdirSync(migrationsDirectory)) {
      if (/^\d{4}_/.test(file) && file < "0015") {
        copyFileSync(join(migrationsDirectory, file), join(directory, file));
      }
    }

    const db = new Database(join(directory, "legacy.sqlite"));
    try {
      runMigrations(db, directory);
      insertUser(db);

      db.prepare(
        `INSERT INTO availability
          (id, account_id, timezone, sleep_start, sleep_end, quiet_hours_start, quiet_hours_end, weekly_windows, created_at, updated_at)
         VALUES ('avl_legacy', 'usr_migration', 'Asia/Jakarta', '23:00', '06:00', '22:00', '06:00', '[]', ?, ?)`
      ).run("2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z");

      db.prepare(
        `INSERT INTO commitments (id, account_id, title, start_at, end_at, created_at, updated_at)
         VALUES ('cmt_legacy', 'usr_migration', 'Kelas', '2026-12-02T09:00:00Z', '2026-12-02T10:00:00Z', ?, ?)`
      ).run("2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z");

      db.prepare(
        `INSERT INTO ai_selections (account_id, provider, model, updated_at)
         VALUES ('usr_migration', 'faux', 'faux-chat-1', '2026-12-01T10:00:00Z')`
      ).run();

      db.prepare(
        `INSERT INTO agent_capture_sessions
          (id, account_id, status, original_text, timezone, created_at, updated_at)
         VALUES ('ags_legacy', 'usr_migration', 'waiting_for_user', 'catatan lama', 'Asia/Jakarta', ?, ?)`
      ).run("2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z");

      copyFileSync(
        join(migrationsDirectory, "0015_unified_harness_byok_pairing.sql"),
        join(directory, "0015_unified_harness_byok_pairing.sql")
      );
      runMigrations(db, directory);

      const availability = db
        .query("SELECT * FROM availability WHERE id = 'avl_legacy'")
        .get() as {
        timezone: string;
        focus_start: string | null;
        focus_end: string | null;
        preferred_session_minutes: number | null;
        preferred_break_minutes: number | null;
      };
      expect(availability.timezone).toBe("Asia/Jakarta");
      expect(availability.focus_start).toBeNull();
      expect(availability.focus_end).toBeNull();
      expect(availability.preferred_session_minutes).toBeNull();
      expect(availability.preferred_break_minutes).toBeNull();

      const commitment = db
        .query("SELECT title, block_kind FROM commitments WHERE id = 'cmt_legacy'")
        .get() as { title: string; block_kind: string };
      expect(commitment).toEqual({ title: "Kelas", block_kind: "fixed" });

      const selection = db
        .query("SELECT mode, overrides_json FROM ai_selections WHERE account_id = 'usr_migration'")
        .get() as { mode: string; overrides_json: string };
      expect(selection).toEqual({ mode: "auto", overrides_json: "{}" });

      const capture = db
        .query("SELECT * FROM agent_capture_sessions WHERE id = 'ags_legacy'")
        .get() as {
        original_text: string;
        messages_json: string;
        pending_tool_call_id: string | null;
        pending_tool_name: string | null;
        session_mode: string;
      };
      expect(capture.original_text).toBe("catatan lama");
      expect(capture.messages_json).toBe("[]");
      expect(capture.pending_tool_call_id).toBeNull();
      expect(capture.pending_tool_name).toBeNull();
      expect(capture.session_mode).toBe("quick");
    } finally {
      db.close(true);
    }
  });
});
