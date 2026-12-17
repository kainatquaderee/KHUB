/**
 * A3 (KHUB rebrand) — the instance-name rename migration on the REAL migration
 * set, exercised the way an upgrade actually happens.
 *
 * This file deliberately does NOT override `OMNIROUTE_MIGRATIONS_DIR`: the
 * runner uses `src/lib/db/migrations/` exactly as it does in production, so the
 * test proves the new file is discovered, ordered and applied by the shipped
 * runner, and that the row it rewrites is the row `getRootLayoutSettings()`
 * reads (a typo in the table, namespace or key name would fail here and nowhere
 * else).
 *
 * The only simulated part is the pre-upgrade state: a fresh install applies all
 * migrations, so the test deletes the rename migration's ledger row and writes
 * the stock default afterwards — the equivalent of a database that stopped one
 * migration earlier. That ledger surgery is stated here rather than hidden.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MIGRATIONS_DIR = path.join(REPO_ROOT, "src", "lib", "db", "migrations");
const MIGRATION_FILE = "20261217061916_rename_default_instance_name_khub.sql";
const VERSION = MIGRATION_FILE.slice(0, 14);

const TEST_DATA_DIR = fs.mkdtempSync(
  path.join(os.tmpdir(), "omniroute-migration-instance-name-real-")
);
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.DISABLE_SQLITE_AUTO_BACKUP = "true";
delete process.env.OMNIROUTE_MIGRATIONS_DIR;

const core = await import("../../../src/lib/db/core.ts");
const { getRootLayoutSettings } = await import("../../../src/lib/db/rootLayoutSettings.ts");
const { runMigrations } = await import("../../../src/lib/db/migrationRunner.ts");
const { compareMigrationVersions } =
  await import("../../../src/lib/db/migrationRunner/ordering.ts");

test.after(() => {
  try {
    core.resetDbInstance();
  } catch {
    /* best effort */
  }
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const db = core.getDbInstance();

const writeInstanceName = (value: string) =>
  db
    .prepare(
      "INSERT OR REPLACE INTO key_value (namespace, key, value) VALUES ('settings', 'instanceName', ?)"
    )
    .run(JSON.stringify(value));

/** Simulate a database that stopped one migration before the rename migration. */
const markRenamePending = () =>
  db.prepare("DELETE FROM _omniroute_migrations WHERE version = ?").run(VERSION);

const appliedVersions = (): string[] =>
  (db.prepare("SELECT version FROM _omniroute_migrations").all() as Array<{ version: string }>).map(
    (row) => row.version
  );

test("the runner applies the rename migration in the shipped ordering", () => {
  assert.ok(
    appliedVersions().includes(VERSION),
    "a clean install must record the instance-name rename migration"
  );

  // Ordering: the runner sorts with compareMigrationVersions() (numeric prefix), so the
  // 14-digit timestamp lands after the frozen legacy set — including the canonical 226/227
  // slots a downstream 3.8.53 build had used. It must run after the initial schema, so a
  // pending-marked upgrade still finds the key_value row it rewrites.
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith(".sql"));
  assert.ok(files.includes(MIGRATION_FILE), `${MIGRATION_FILE} is present in the migrations dir`);
  assert.ok(
    compareMigrationVersions(VERSION, "241") > 0,
    "the rename migration sorts after the frozen legacy set"
  );
  assert.ok(
    compareMigrationVersions(VERSION, "226") > 0 && compareMigrationVersions(VERSION, "227") > 0,
    "the rename migration sorts after the canonical 226/227 slots"
  );
});

test("an upgrade rewrites the stock default through the real read path", async () => {
  markRenamePending();
  writeInstanceName("OmniRoute");
  assert.equal(
    (await getRootLayoutSettings()).instanceName,
    "OmniRoute",
    "precondition: the pre-227 row reads back as OmniRoute"
  );

  assert.equal(runMigrations(db, { isNewDb: true }), 1, "exactly one pending migration");
  assert.equal(
    (await getRootLayoutSettings()).instanceName,
    "KHUB",
    "the row the migration rewrites must be the row the app reads"
  );
  assert.equal(runMigrations(db, { isNewDb: true }), 0, "the upgrade is idempotent");
  assert.equal((await getRootLayoutSettings()).instanceName, "KHUB");
});

test("an upgrade leaves an operator-chosen instance name alone", async () => {
  markRenamePending();
  writeInstanceName("My Gateway");

  assert.equal(runMigrations(db, { isNewDb: true }), 1);
  assert.equal((await getRootLayoutSettings()).instanceName, "My Gateway");
  assert.equal(runMigrations(db, { isNewDb: true }), 0);
  assert.equal((await getRootLayoutSettings()).instanceName, "My Gateway");
});
