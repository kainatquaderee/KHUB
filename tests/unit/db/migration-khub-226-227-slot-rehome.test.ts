/**
 * KHUB 3.8.53 → 3.8.55 slot rehoming (`RENAMED_MIGRATION_COMPATIBILITY`).
 *
 * A downstream KHUB 3.8.53 build shipped two of its own migrations at the 226/227 slots
 * (`226_model_resilience_state.sql`, `227_rename_default_instance_name_khub.sql`). Upstream
 * v3.8.55 owns both slots now (`226_request_cost_ledger_read_indexes.sql`,
 * `227_quota_recovery_due_cover.sql`), so the two downstream files were renamed to 14-digit
 * timestamps (they sort last, and the frozen legacy set is untouched) and two compatibility
 * entries in `migrationRunner/constants.ts` move the ledger rows of every build that ran with
 * the old numbers.
 *
 * Why the entries are load-bearing: the ledger is matched by VERSION ONLY. A database whose
 * ledger says `226 model_resilience_state` makes the runner believe `226_…read_indexes` is
 * already applied, so it is skipped — its two indexes are never created and nothing fails.
 * `detectNameMismatches()` only prints a CRITICAL warning and says so itself: "The
 * version-only tracking will skip these".
 *
 * This file drives the REAL migration set through the REAL runner (no
 * `OMNIROUTE_MIGRATIONS_DIR` override) and simulates a 3.8.53 database by rewriting the two
 * ledger rows and dropping the indexes the canonical files create. The last test is the
 * failing half of the proof: it removes the two entries from the in-memory table at runtime
 * (`as const` is compile-time only, the array is a plain mutable array) and pins the broken
 * behaviour the entries exist to prevent. Entries are restored in a `finally`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CANONICAL_226 = { version: "226", name: "request_cost_ledger_read_indexes" };
const CANONICAL_227 = { version: "227", name: "quota_recovery_due_cover" };
const KHUB_226 = { version: "20261217061915", name: "model_resilience_state" };
const KHUB_227 = { version: "20261217061916", name: "rename_default_instance_name_khub" };

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-migration-khub-slots-"));
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.DISABLE_SQLITE_AUTO_BACKUP = "true";
delete process.env.OMNIROUTE_MIGRATIONS_DIR;

const core = await import("../../../src/lib/db/core.ts");
const { runMigrations } = await import("../../../src/lib/db/migrationRunner.ts");
const constants = await import("../../../src/lib/db/migrationRunner/constants.ts");

type CompatibilityEntry = {
  fromVersion: string;
  fromName: string;
  toVersion: string;
  toName: string;
};
const compatibilityTable = constants.RENAMED_MIGRATION_COMPATIBILITY as unknown as Array<
  Readonly<CompatibilityEntry>
>;

test.after(() => {
  try {
    core.resetDbInstance();
  } catch {
    /* best effort */
  }
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const db = core.getDbInstance();

const ledgerRows = (version: string) =>
  db.prepare("SELECT name FROM _omniroute_migrations WHERE version = ?").all(version) as Array<{
    name: string;
  }>;

const hasIndex = (name: string) =>
  Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?").get(name));

const indexColumns = (name: string) =>
  (db.prepare(`PRAGMA index_info(${name})`).all() as Array<{ name: string }>).map(
    (row) => row.name
  );

/** Simulate a database whose last build was KHUB 3.8.53. */
function stageKhub353Ledger(): void {
  // Canonical 226/227 create these; 3.8.53 never had the files, so it never ran them.
  db.exec("DROP INDEX IF EXISTS idx_rcl_api_key_ts_cover;");
  db.exec("DROP INDEX IF EXISTS idx_rcl_request_id;");
  db.exec("DROP INDEX IF EXISTS idx_quota_recovery_due;");
  // 3.8.53 recorded the two migrations under the raw legacy numbers; no timestamp rows exist.
  db.prepare("DELETE FROM _omniroute_migrations WHERE version IN (?, ?)").run(
    KHUB_226.version,
    KHUB_227.version
  );
  db.prepare("UPDATE _omniroute_migrations SET name = ? WHERE version = ?").run(
    KHUB_226.name,
    CANONICAL_226.version
  );
  db.prepare("UPDATE _omniroute_migrations SET name = ? WHERE version = ?").run(
    KHUB_227.name,
    CANONICAL_227.version
  );
}

/** Remove the two KHUB entries for the duration of `fn`, restoring their exact positions. */
function withoutKhubCompatibilityEntries<T>(fn: () => T): T {
  const removed: Array<{ index: number; entry: Readonly<CompatibilityEntry> }> = [];
  for (const name of [KHUB_226.name, KHUB_227.name]) {
    const index = compatibilityTable.findIndex((entry) => entry.fromName === name);
    assert.ok(index >= 0, `${name} must be registered in RENAMED_MIGRATION_COMPATIBILITY`);
    removed.push({ index, entry: compatibilityTable.splice(index, 1)[0] });
  }
  try {
    return fn();
  } finally {
    for (const { index, entry } of removed.reverse()) compatibilityTable.splice(index, 0, entry);
  }
}

test("precondition: a fresh install owns both canonical slots and records both KHUB timestamps", () => {
  assert.equal(runMigrations(db, { isNewDb: true }), 0, "the fresh install is fully applied");
  assert.deepEqual(ledgerRows(CANONICAL_226.version), [{ name: CANONICAL_226.name }]);
  assert.deepEqual(ledgerRows(CANONICAL_227.version), [{ name: CANONICAL_227.name }]);
  assert.deepEqual(ledgerRows(KHUB_226.version), [{ name: KHUB_226.name }]);
  assert.deepEqual(ledgerRows(KHUB_227.version), [{ name: KHUB_227.name }]);
  assert.equal(hasIndex("idx_rcl_api_key_ts_cover"), true, "canonical 226 ran on a fresh install");
  assert.equal(hasIndex("idx_rcl_request_id"), true, "canonical 226 ran on a fresh install");
  assert.ok(
    indexColumns("idx_quota_recovery_due").includes("api_key_id"),
    "canonical 227 ran on a fresh install"
  );
});

test("a KHUB 3.8.53 ledger is rehomed, and the canonical 226/227 still apply", () => {
  stageKhub353Ledger();

  // The two timestamped files are already applied (their rows just moved), so exactly the two
  // canonical files are pending: the repair must have vacated both legacy slots.
  assert.equal(
    runMigrations(db, { isNewDb: true }),
    2,
    "exactly the two canonical files are pending after the rehome"
  );

  assert.deepEqual(ledgerRows(KHUB_226.version), [{ name: KHUB_226.name }], "the 226 row moved");
  assert.deepEqual(ledgerRows(KHUB_227.version), [{ name: KHUB_227.name }], "the 227 row moved");
  assert.deepEqual(ledgerRows(CANONICAL_226.version), [{ name: CANONICAL_226.name }]);
  assert.deepEqual(ledgerRows(CANONICAL_227.version), [{ name: CANONICAL_227.name }]);
  assert.equal(hasIndex("idx_rcl_api_key_ts_cover"), true, "canonical 226 applied on the upgrade");
  assert.equal(hasIndex("idx_rcl_request_id"), true, "canonical 226 applied on the upgrade");
  assert.ok(
    indexColumns("idx_quota_recovery_due").includes("api_key_id"),
    "canonical 227 applied on the upgrade"
  );
  assert.equal(runMigrations(db, { isNewDb: true }), 0, "stable on the next boot");
});

test("failing half: without the entries the canonical 226/227 are silently skipped", () => {
  stageKhub353Ledger();

  withoutKhubCompatibilityEntries(() => {
    // The two timestamped files are pending (3.8.53 never recorded them) and run again; they are
    // idempotent, so nothing fails — that is precisely why the canonical files being skipped
    // goes unnoticed.
    assert.equal(runMigrations(db, { isNewDb: true }), 2, "only the KHUB timestamps are pending");
  });

  assert.deepEqual(
    ledgerRows(CANONICAL_226.version),
    [{ name: KHUB_226.name }],
    "the orphaned 3.8.53 row stays in the legacy slot"
  );
  assert.deepEqual(ledgerRows(CANONICAL_227.version), [{ name: KHUB_227.name }]);
  assert.equal(
    hasIndex("idx_rcl_api_key_ts_cover"),
    false,
    "the covering index the canonical 226 creates is never created"
  );
  assert.equal(hasIndex("idx_rcl_request_id"), false);
  assert.ok(
    !indexColumns("idx_quota_recovery_due").includes("api_key_id"),
    "the canonical 227 index shape is never reached"
  );
});
