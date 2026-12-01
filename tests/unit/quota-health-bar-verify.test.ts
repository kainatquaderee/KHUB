/**
 * QA verification for Feature 1 — Quota page account-health bar.
 *
 * Expectations are derived from the documented contract, never from re-running
 * the implementation:
 *  - `dashboard/providers/[id]/components/connectionHealth.ts` → the account is
 *    healthy only when it is enabled, not prefix-shadowed, not cooling down (a
 *    persisted 429 deadline still in the future), carrying no unrecovered
 *    limit-class error (`LIMIT_ERROR_TYPES` or `errorCode === 429`), and the
 *    Cooldown Manager's verdict is absent or exactly `"healthy"`.
 *  - `usage/components/ProviderLimits/quotaEligibility.ts` → a connection earns a
 *    row on the quota page when its provider supports quota, or when the provider
 *    holds more than one *visible* (not `quotaVisible: false`) oauth/apikey
 *    connection.
 *
 * Contract (non-independent) tests are labelled as such: they pin the wiring
 * between modules and hold by construction.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  isQuotaPageConnection,
  multiAccountProviders,
} from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/quotaEligibility.ts";
import {
  accountHealthRatio,
  type AccountHealthInput,
} from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/providerHealthBar.ts";
import { countHealthyAccounts } from "../../src/app/(dashboard)/dashboard/providers/[id]/components/connectionHealth.ts";
import {
  isProviderQuotaVisible,
  supportsProviderQuota,
} from "../../src/shared/utils/providerQuotaVisibility.ts";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const inFuture = (ms: number) => new Date(NOW + ms).toISOString();
const inPast = (ms: number) => new Date(NOW - ms).toISOString();

interface Row extends AccountHealthInput {
  id: string;
  provider?: string;
  authType?: string;
  quotaVisible?: boolean;
}

const row = (o: Partial<Row> & { id: string }): Row => ({ isActive: true, ...o });

// ---------------------------------------------------------------------------
// AC-2 — healthy === Available only; cooldown / needs-attention / paused are not
// ---------------------------------------------------------------------------

test("AC-2: each non-Available state, on its own, takes the account out of healthy", () => {
  const notAvailable: Array<[string, Row]> = [
    ["paused by the operator", row({ id: "p", isActive: false, testStatus: "active" })],
    [
      "cooling down (persisted 429 deadline in the future)",
      row({ id: "c", testStatus: "active", rateLimitedUntil: inFuture(60_000) }),
    ],
    [
      "Cooldown Manager: rate_limited",
      row({ id: "r", testStatus: "active", cooldownStatus: "rate_limited" }),
    ],
    [
      "Cooldown Manager: model_locked",
      row({ id: "l", testStatus: "active", cooldownStatus: "model_locked" }),
    ],
    [
      "Cooldown Manager: cooling_down",
      row({ id: "d", testStatus: "active", cooldownStatus: "cooling_down" }),
    ],
    [
      "Cooldown Manager: unavailable",
      row({ id: "u", testStatus: "active", cooldownStatus: "unavailable" }),
    ],
    [
      "needs attention (Token Harbor 429 with no deadline)",
      row({ id: "n", testStatus: "active", errorCode: 429 }),
    ],
    [
      "needs attention (lastErrorType rate_limited)",
      row({ id: "n2", testStatus: "active", lastErrorType: "rate_limited" }),
    ],
    [
      "needs attention (lastErrorType quota_exhausted)",
      row({ id: "n3", testStatus: "active", lastErrorType: "quota_exhausted" }),
    ],
    ["banned test status", row({ id: "b", testStatus: "banned" })],
  ];

  for (const [label, account] of notAvailable) {
    assert.deepEqual(
      accountHealthRatio([account], NOW),
      { healthy: 0, total: 1 },
      `${label} must not be healthy`
    );
  }
});

test("AC-2: enabled accounts with no adverse signal are the only healthy ones", () => {
  const available = [
    row({ id: "a1", testStatus: "active" }),
    row({ id: "a2", testStatus: "success" }),
    // Never tested: no verdict to contradict the enabled account.
    row({ id: "a3" }),
    // Expired cooldown is over — the account is usable again.
    row({ id: "a4", rateLimitedUntil: inPast(1_000) }),
  ];
  assert.deepEqual(accountHealthRatio(available, NOW), { healthy: 4, total: 4 });
});

test("AC-2: a 'healthy' verdict never overrides a still-running local cooldown", () => {
  const rows = [
    row({
      id: "x",
      testStatus: "active",
      cooldownStatus: "healthy",
      rateLimitedUntil: inFuture(1_000),
    }),
    row({ id: "y", testStatus: "active", cooldownStatus: "healthy" }),
  ];
  assert.deepEqual(accountHealthRatio(rows, NOW), { healthy: 1, total: 2 });
});

test("AC-2: an empty pool reports 0/0 rather than throwing", () => {
  assert.deepEqual(accountHealthRatio([], NOW), { healthy: 0, total: 0 });
});

test("AC-2 contract (not independent): the bar consumes the provider page's countHealthyAccounts", () => {
  // Pins the single-source wiring the AGENTS.md rule requires. Holds by
  // construction — this is drift protection, not independent evidence.
  const matrix: Row[][] = [
    [],
    [row({ id: "a", testStatus: "active" })],
    [row({ id: "a", isActive: false }), row({ id: "b", errorCode: 429 })],
    [
      row({ id: "a", cooldownStatus: "rate_limited" }),
      row({ id: "b", rateLimitedUntil: inPast(1) }),
    ],
  ];
  for (const rows of matrix) {
    assert.deepEqual(
      accountHealthRatio(rows, NOW),
      countHealthyAccounts(rows, NOW),
      "bar count must equal the provider page's account-health count"
    );
  }
});

// ---------------------------------------------------------------------------
// AC-3 — multi-account providers without a usage API get a card (Token Harbor)
// ---------------------------------------------------------------------------

test("AC-3: 106-connection Token Harbor pool is listed in full and shown as healthy/total", () => {
  const pool: Row[] = Array.from({ length: 106 }, (_, i) =>
    row({
      id: `th-${i}`,
      provider: "tokenharbor",
      authType: "apikey",
      testStatus: "active",
      // 40 accounts parked on the recorded 429 that never sets a deadline.
      ...(i < 40 ? { errorCode: 429, lastErrorType: "rate_limited" } : {}),
    })
  );
  const multi = multiAccountProviders(pool);

  // Independent premise: Token Harbor publishes no usage API at all.
  assert.equal(supportsProviderQuota("tokenharbor", pool[0]), false);
  assert.equal(multi.has("tokenharbor"), true);
  for (const account of pool) {
    assert.equal(isQuotaPageConnection(account, multi), true, `${account.id} must be listed`);
  }
  assert.deepEqual(accountHealthRatio(pool, NOW), { healthy: 66, total: 106 });
});

test("AC-3 boundary: two visible accounts qualify, one does not", () => {
  const two = [
    row({ id: "t1", provider: "tokenharbor", authType: "apikey" }),
    row({ id: "t2", provider: "tokenharbor", authType: "apikey" }),
  ];
  const one = [row({ id: "k1", provider: "kenari", authType: "apikey" })];

  assert.equal(isQuotaPageConnection(two[0], multiAccountProviders(two)), true);
  assert.equal(isQuotaPageConnection(one[0], multiAccountProviders(one)), false);
});

// ---------------------------------------------------------------------------
// AC-4 — hidden rows are never listed
// ---------------------------------------------------------------------------

test("AC-4: a hidden account is never listed, even inside a multi-account provider", () => {
  const pool = [
    row({ id: "v1", provider: "tokenharbor", authType: "apikey" }),
    row({ id: "v2", provider: "tokenharbor", authType: "apikey" }),
    row({ id: "h1", provider: "tokenharbor", authType: "apikey", quotaVisible: false }),
  ];
  const multi = multiAccountProviders(pool);

  assert.equal(isQuotaPageConnection(pool[2], multi), false);
  // The hidden row is not part of the pool, so it cannot make a provider "multi".
  const withHiddenOnly = [
    row({ id: "h2", provider: "kenari", authType: "apikey", quotaVisible: false }),
    row({ id: "h3", provider: "kenari", authType: "apikey", quotaVisible: false }),
  ];
  assert.equal(multiAccountProviders(withHiddenOnly).has("kenari"), false);
  assert.equal(
    isQuotaPageConnection(withHiddenOnly[0], multiAccountProviders(withHiddenOnly)),
    false
  );
});

test("AC-4: hiding a quota-capable provider's only row removes it despite the quota API", () => {
  const hidden = row({ id: "c1", provider: "claude", authType: "oauth", quotaVisible: false });
  assert.equal(supportsProviderQuota("claude", hidden), true);
  assert.equal(isProviderQuotaVisible(hidden), false);
  assert.equal(isQuotaPageConnection(hidden, multiAccountProviders([hidden])), false);
});

// ---------------------------------------------------------------------------
// AC-5 — quota-capable providers still appear with a single connection
// ---------------------------------------------------------------------------

test("AC-5: one visible quota-capable connection stays listed with no multi-account pool", () => {
  const solo = row({ id: "c1", provider: "claude", authType: "oauth" });
  const multi = multiAccountProviders([solo]);

  assert.equal(supportsProviderQuota("claude", solo), true);
  assert.deepEqual([...multi], []);
  assert.equal(isQuotaPageConnection(solo, multi), true);
});

// ---------------------------------------------------------------------------
// AC-6 — health-only cards are not polled (mirror of index.tsx's guard)
// ---------------------------------------------------------------------------

test("AC-6 contract (mirror, not independent): only quota-capable connections are fetchable", () => {
  // Mirrors index.tsx:418-426 + the early return at index.tsx:437 so the guard
  // cannot drift silently; the component-level proof lives in the rendered-page
  // test.
  const connections = [
    row({ id: "th-1", provider: "tokenharbor", authType: "apikey" }),
    row({ id: "th-2", provider: "tokenharbor", authType: "apikey" }),
    row({ id: "c1", provider: "claude", authType: "oauth" }),
  ];
  const fetchable = new Set(
    connections.filter((conn) => supportsProviderQuota(conn.provider, conn)).map((conn) => conn.id)
  );

  assert.deepEqual([...fetchable], ["c1"]);
  // Both Token Harbor rows are listed for their health bar yet must not be polled.
  const multi = multiAccountProviders(connections);
  assert.equal(isQuotaPageConnection(connections[0], multi), true);
  assert.equal(fetchable.has(connections[0].id), false);
});
