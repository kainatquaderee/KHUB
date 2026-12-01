import assert from "node:assert/strict";
import test from "node:test";

import {
  isQuotaPageConnection,
  multiAccountProviders,
} from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/quotaEligibility.ts";
import { accountHealthRatio } from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/providerHealthBar.ts";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");

/** Token Harbor rows look like this: an apikey connection with no quota API. */
const tokenHarborRow = (overrides: Record<string, unknown> = {}) => ({
  id: "th-1",
  provider: "tokenharbor",
  authType: "apikey",
  ...overrides,
});

test("multi-account provider with mixed health reports healthy/total", () => {
  const connections = [
    // healthy
    { id: "a", testStatus: "active", isActive: true },
    { id: "b", testStatus: "success", isActive: true },
    { id: "c", isActive: true },
    // cooling down (persisted 429 deadline still in the future)
    { id: "d", isActive: true, rateLimitedUntil: new Date(NOW + 60_000).toISOString() },
    // cooldown manager says rate_limited without ever setting a deadline
    { id: "e", isActive: true, cooldownStatus: "rate_limited" },
    // needs attention: unrecovered limit error recorded by the SSE layer
    { id: "f", isActive: true, errorCode: 429 },
    // paused by the operator
    { id: "g", isActive: false },
  ];

  assert.deepEqual(accountHealthRatio(connections, NOW), { healthy: 3, total: 7 });
});

test("a cooldown that already expired counts as healthy again", () => {
  const connections = [
    { id: "a", isActive: true, rateLimitedUntil: new Date(NOW - 1_000).toISOString() },
    { id: "b", isActive: true, rateLimitedUntil: new Date(NOW + 1_000).toISOString() },
  ];

  assert.deepEqual(accountHealthRatio(connections, NOW), { healthy: 1, total: 2 });
});

test("rate-limited provider without a quota API is listed, single-key one is not", () => {
  const connections = [
    tokenHarborRow({ id: "th-1" }),
    tokenHarborRow({ id: "th-2" }),
    { id: "solo-1", provider: "kenari", authType: "apikey" },
  ];
  const multi = multiAccountProviders(connections);

  assert.deepEqual([...multi], ["tokenharbor"]);
  assert.equal(isQuotaPageConnection(connections[0], multi), true);
  assert.equal(isQuotaPageConnection(connections[2], multi), false);
});

test("quota-capable provider stays listed with a single connection; hidden rows never are", () => {
  const connections = [
    { id: "c1", provider: "claude", authType: "oauth" },
    { id: "h1", provider: "claude", authType: "oauth", quotaVisible: false },
    { id: "t1", provider: "tokenharbor", authType: "apikey" },
    { id: "t2", provider: "tokenharbor", authType: "apikey" },
  ];
  const multi = multiAccountProviders(connections);

  assert.equal(isQuotaPageConnection(connections[0], multi), true);
  assert.equal(isQuotaPageConnection(connections[1], multi), false);
  // A hidden row is not part of the pool: claude counts one visible row, so
  // only tokenharbor qualifies through multi-account alone.
  assert.deepEqual([...multi], ["tokenharbor"]);
});
