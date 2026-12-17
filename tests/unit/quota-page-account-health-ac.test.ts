import assert from "node:assert/strict";
import test from "node:test";

import {
  isQuotaPageConnection,
  multiAccountProviders,
} from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/quotaEligibility.ts";
import { accountHealthRatio } from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/providerHealthBar.ts";
import {
  isProviderQuotaVisible,
  supportsProviderQuota,
} from "../../src/shared/utils/providerQuotaVisibility.ts";

/**
 * Independent verification of US-1 (PRD docs/specs/health-filtering/prd.md),
 * AC-1..AC-3, at the data layer that feeds the quota-page card.
 *
 * Expected values are derived from the PRD text plus the documented contract of
 * `isHealthyAccount` (healthOverview.ts doc comment: enabled, not
 * prefix-shadowed, not cooling, not parked in a terminal status, not carrying an
 * unrecovered limit error) — never from re-running the implementation's own
 * arithmetic.
 *
 * Vocabulary note (probed, see report): `testStatus` in `provider_connections`
 * holds the machine words "active" / "success" / "unavailable" / "error" /
 * "invalid" / "expired" / "credits_exhausted" / "banned". "Available" is the
 * *human label* `describeProviderAvailability()` prints for the derived
 * `state === "AVAILABLE"` (src/lib/providerAvailability.ts:110), not a stored
 * status. So AC-2's "Available" == "active"|"success"|unset, with no cooldown
 * and no unrecovered error — which is exactly what `isHealthyAccount` encodes.
 */

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const at = (deltaMs: number) => new Date(NOW + deltaMs).toISOString();

// ---------------------------------------------------------------------------
// AC-2 — a connection is Healthy iff its status is "Available"
// ---------------------------------------------------------------------------

test("AC-2: the stored statuses behind the 'Available' label count as healthy", () => {
  // "Available" is the label for a connection whose last recorded state was
  // fine. The persisted words for that are "active" and "success"; a connection
  // never tested carries no status at all (documented pre-change behaviour).
  const connections = [
    { id: "a", isActive: true, testStatus: "active" },
    { id: "b", isActive: true, testStatus: "success" },
    { id: "c", isActive: true },
    { id: "d", isActive: true, testStatus: null },
  ];
  assert.deepEqual(accountHealthRatio(connections, NOW), { healthy: 4, total: 4 });
});

test("AC-2: every non-Available stored status is excluded", () => {
  // Statuses the repo actually persists (src/sse/services/auth.ts,
  // src/lib/tokenHealthCheck.ts, migrations): none of them is "Available".
  const notAvailable = [
    "unavailable",
    "error",
    "invalid",
    "expired",
    "credits_exhausted",
    "banned",
  ];
  const connections = notAvailable.map((status, i) => ({
    id: `n${i}`,
    isActive: true,
    testStatus: status,
  }));
  assert.deepEqual(accountHealthRatio(connections, NOW), {
    healthy: 0,
    total: notAvailable.length,
  });
});

test("AC-2 probe: a literal 'Available' status string is NOT recognised", () => {
  // Falsification probe for the PRD wording. No writer emits this string (see
  // report), so this documents a normalisation gap, not a live defect: if any
  // future writer stores the UI label itself, AC-2 breaks silently.
  assert.deepEqual(
    accountHealthRatio([{ id: "x", isActive: true, testStatus: "Available" }], NOW),
    { healthy: 0, total: 1 }
  );
});

// ---------------------------------------------------------------------------
// AC-3 — cooldown, "Needs attention", "Paused" must not count as Healthy
// ---------------------------------------------------------------------------

test("AC-3 cooldown: a running 429 cooldown is not healthy", () => {
  assert.deepEqual(
    accountHealthRatio(
      [{ id: "a", isActive: true, testStatus: "active", rateLimitedUntil: at(60_000) }],
      NOW
    ),
    { healthy: 0, total: 1 }
  );
});

test("AC-3 cooldown: the Cooldown Manager's verdict alone disqualifies", () => {
  // tokenharbor records a 429 without ever setting rateLimitedUntil; the
  // manager's cooldownStatus is the only signal then.
  const verdicts = ["rate_limited", "terminal", "exhausted"];
  const connections = verdicts.map((cooldownStatus, i) => ({
    id: `c${i}`,
    isActive: true,
    testStatus: "active",
    cooldownStatus,
  }));
  assert.deepEqual(accountHealthRatio(connections, NOW), { healthy: 0, total: 3 });
});

test("AC-3 needs attention: an unrecovered limit error is not healthy", () => {
  const connections = [
    { id: "e1", isActive: true, testStatus: "active", errorCode: 429 },
    { id: "e2", isActive: true, testStatus: "active", errorCode: "429" },
    { id: "e3", isActive: true, testStatus: "active", lastErrorType: "rate_limited" },
    { id: "e4", isActive: true, testStatus: "active", lastErrorType: "quota_exhausted" },
    // control: a non-limit error is not "needs attention"
    { id: "ok", isActive: true, testStatus: "active", lastErrorType: "server_error" },
  ];
  assert.deepEqual(accountHealthRatio(connections, NOW), { healthy: 1, total: 5 });
});

test("AC-3 paused: a deactivated account is not healthy", () => {
  assert.deepEqual(
    accountHealthRatio(
      [
        { id: "p", isActive: false, testStatus: "active" },
        { id: "ok", isActive: true, testStatus: "active" },
      ],
      NOW
    ),
    { healthy: 1, total: 2 }
  );
});

test("AC-3: all three AC-3 conditions at once still yield 0 healthy", () => {
  assert.deepEqual(
    accountHealthRatio(
      [
        { id: "cd", isActive: true, rateLimitedUntil: at(1) },
        { id: "na", isActive: true, errorCode: 429 },
        { id: "pz", isActive: false },
      ],
      NOW
    ),
    { healthy: 0, total: 3 }
  );
});

// ---------------------------------------------------------------------------
// Boundaries
// ---------------------------------------------------------------------------

test("boundary: the cooldown ends exactly at its deadline (until === now is usable)", () => {
  assert.deepEqual(
    accountHealthRatio(
      [
        { id: "exact", isActive: true, rateLimitedUntil: at(0) },
        { id: "just-future", isActive: true, rateLimitedUntil: at(1) },
      ],
      NOW
    ),
    { healthy: 1, total: 2 }
  );
});

test("edge: provider with 0 accounts reports 0/0 (PRD §2 open question)", () => {
  assert.deepEqual(accountHealthRatio([], NOW), { healthy: 0, total: 0 });
});

test("edge: all accounts unhealthy reports 0/X, not 1/X", () => {
  const pool = [
    { id: "a", isActive: false },
    { id: "b", isActive: true, errorCode: 429 },
    { id: "c", isActive: true, cooldownStatus: "rate_limited" },
  ];
  assert.deepEqual(accountHealthRatio(pool, NOW), { healthy: 0, total: 3 });
});

test("edge: single-account provider still computes 1/1 at the data layer", () => {
  // The bar itself is suppressed for total < 2 (ProviderAccountHealthBar.tsx:26);
  // the ratio stays truthful so callers can decide.
  assert.deepEqual(accountHealthRatio([{ id: "solo", isActive: true }], NOW), {
    healthy: 1,
    total: 1,
  });
});

test("edge: malformed cooldown deadline never counts as cooling", () => {
  assert.deepEqual(
    accountHealthRatio(
      [
        { id: "garbage", isActive: true, rateLimitedUntil: "not-a-date" },
        { id: "empty", isActive: true, rateLimitedUntil: "" },
        { id: "null", isActive: true, rateLimitedUntil: null },
      ],
      NOW
    ),
    { healthy: 3, total: 3 }
  );
});

// NOTE (defect QA-DEF-1, MINOR, measured not asserted): `providerHealthBar.ts:35-36`
// stringifies the deadline, and `new Date("1733049600000")` is Invalid Date, so
// `isCoolingNow()` returns false. The input type explicitly allows
// `string | number` (providerHealthBar.ts:18, healthOverview.ts:60), so a caller
// passing a numeric epoch reports a cooling account as healthy. Measured:
//   accountHealthRatio([{isActive:true, rateLimitedUntil: NOW+60000}], NOW)
//     -> { healthy: 1, total: 1 }   (expected { healthy: 0, total: 1 })
// while the same instant as an ISO string -> { healthy: 0, total: 1 }.
// No red test is left behind: neither production call site supplies a number
// today (the raw `/api/providers` rows carry strings; healthOverview.ts:359
// stringifies), so this is a latent contract gap, not an AC-2/AC-3 violation.

// ---------------------------------------------------------------------------
// AC-1 support — the pool a provider card is built from
// ---------------------------------------------------------------------------

test("AC-1: a multi-account provider earns a card so its bar has a pool", () => {
  const pool = [
    { id: "t1", provider: "tokenharbor", authType: "apikey", isActive: true },
    { id: "t2", provider: "tokenharbor", authType: "apikey", isActive: true },
    { id: "t3", provider: "tokenharbor", authType: "apikey", isActive: false },
  ];
  const multi = multiAccountProviders(pool);
  assert.equal(multi.has("tokenharbor"), true);
  assert.equal(isQuotaPageConnection(pool[0], multi), true);
  assert.deepEqual(accountHealthRatio(pool, NOW), { healthy: 2, total: 3 });
});

test("AC-1: a single-connection provider without a quota API gets no card (nothing to plot)", () => {
  const solo = [
    { id: "s1", provider: "kenari", authType: "apikey", isActive: true },
    { id: "g1", provider: "kenari", authType: "cookie", isActive: true },
  ];
  const multi = multiAccountProviders(solo);
  assert.equal(isQuotaPageConnection(solo[0], multi), false);
  assert.equal(isQuotaPageConnection(solo[1], multi), false);
});

// ---------------------------------------------------------------------------
// Falsification guard: the pre-fix gate, reconstructed verbatim from
// `git show 439c1cd943:src/app/(dashboard)/dashboard/usage/components/ProviderLimits/index.tsx`
// (`filteredConnections` before commit 6df61bf726).
// ---------------------------------------------------------------------------

test("FALSIFICATION: the pre-fix allowlist gate drops the multi-account pool", () => {
  // Verbatim pre-fix predicate (parent commit 439c1cd943, index.tsx:568-574):
  //   isProviderQuotaVisible(conn) && supportsProviderQuota(conn.provider, conn)
  //   && (conn.authType === "oauth" || conn.authType === "apikey")
  // Both helpers are unchanged by 6df61bf726, so calling them *is* running the
  // pre-fix gate — nothing is re-implemented here.
  const legacyGate = (conn: { provider: string; authType: string; quotaVisible?: boolean }) =>
    isProviderQuotaVisible(conn) &&
    supportsProviderQuota(conn.provider, conn) &&
    (conn.authType === "oauth" || conn.authType === "apikey");

  const pool = [
    { id: "t1", provider: "tokenharbor", authType: "apikey" },
    { id: "t2", provider: "tokenharbor", authType: "apikey" },
  ];
  const multi = multiAccountProviders(pool);

  // Sanity: the pool really is rejected by the old gate...
  assert.equal(legacyGate(pool[0]), false);
  // ...and the fixed gate is what admits it. Revert the fix and this breaks.
  assert.equal(isQuotaPageConnection(pool[0], multi), true);
});
