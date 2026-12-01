import assert from "node:assert/strict";
import test from "node:test";

import {
  isQuotaPageConnection,
  multiAccountProviders,
} from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/quotaEligibility.ts";
import { accountHealthRatio } from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/providerHealthBar.ts";
import { supportsProviderQuota } from "../../src/shared/utils/providerQuotaVisibility.ts";

/**
 * Edge cases for the quota-page gate. Expectations come from the documented
 * contract (`quotaEligibility.ts` doc comment + `isHealthyAccount`), not from
 * re-running the implementation.
 */

const NOW = Date.parse("2026-12-01T12:00:00.000Z");

test("operator-hidden accounts are never listed and never make a provider 'multi'", () => {
  const hiddenPool = [
    { id: "h1", provider: "tokenharbor", authType: "apikey", quotaVisible: false },
    { id: "h2", provider: "tokenharbor", authType: "apikey", quotaVisible: false },
  ];
  const multi = multiAccountProviders(hiddenPool);
  assert.deepEqual([...multi], []);
  assert.equal(isQuotaPageConnection(hiddenPool[0], multi), false);
  assert.equal(isQuotaPageConnection(hiddenPool[1], multi), false);
});

test("a pool of one visible plus one hidden account is not a health-bar pool", () => {
  // The hidden row is out of the pool, so only one account could be bar-charted.
  const mixed = [
    { id: "v1", provider: "tokenharbor", authType: "apikey" },
    { id: "h1", provider: "tokenharbor", authType: "apikey", quotaVisible: false },
  ];
  const multi = multiAccountProviders(mixed);
  assert.deepEqual([...multi], []);
  assert.equal(isQuotaPageConnection(mixed[1], multi), false);
});

test("non-credential auth types never join the multi-account pool", () => {
  const cookies = [
    { id: "c1", provider: "tokenharbor", authType: "cookie" },
    { id: "c2", provider: "tokenharbor", authType: "cookie" },
  ];
  const multi = multiAccountProviders(cookies);
  assert.deepEqual([...multi], []);
  assert.equal(isQuotaPageConnection(cookies[0], multi), false);
});

test("a provider missing its id is skipped rather than grouped under ''", () => {
  const anon = [
    { id: "n1", authType: "apikey" },
    { id: "n2", authType: "apikey" },
    { id: "e1", provider: "", authType: "apikey" },
    { id: "e2", provider: "", authType: "apikey" },
  ];
  // `multiAccountProviders` is the only producer of the set, and it drops rows
  // with a falsy provider — so "" can never leak in and match an id-less row.
  const multi = multiAccountProviders(anon);
  assert.deepEqual([...multi], []);
  assert.equal(isQuotaPageConnection(anon[0], multi), false);
  assert.equal(isQuotaPageConnection(anon[2], multi), false);
});

test("quota-fetchable ids exclude health-only rows (index.tsx quotaFetchableIds contract)", () => {
  // Mirrors `index.tsx` -> `new Set(connections.filter((c) => supportsProviderQuota(c.provider, c)).map((c) => c.id))`.
  const connections = [
    { id: "th-1", provider: "tokenharbor", authType: "apikey" },
    { id: "th-2", provider: "tokenharbor", authType: "apikey" },
    { id: "cl-1", provider: "claude", authType: "oauth" },
    { id: "solo", provider: "kenari", authType: "apikey" },
  ];
  const fetchable = new Set(
    connections.filter((c) => supportsProviderQuota(c.provider, c)).map((c) => c.id)
  );
  assert.deepEqual([...fetchable], ["cl-1"]);
  const multi = multiAccountProviders(connections);
  // tokenharbor still gets a card, but is not polled.
  assert.equal(isQuotaPageConnection(connections[0], multi), true);
  assert.equal(fetchable.has("th-1"), false);
});

test("account health boundaries: empty pool, prefix shadowing, expired cooldown", () => {
  assert.deepEqual(accountHealthRatio([], NOW), { healthy: 0, total: 0 });
  assert.deepEqual(
    accountHealthRatio(
      [
        { id: "s", isActive: true, prefixShadowed: true },
        { id: "ok", isActive: true },
      ],
      NOW
    ),
    { healthy: 1, total: 2 }
  );
  // A malformed/absent deadline must not count as cooling.
  assert.deepEqual(
    accountHealthRatio(
      [
        { id: "a", isActive: true, rateLimitedUntil: "not-a-date" },
        { id: "b", isActive: true, rateLimitedUntil: null },
      ],
      NOW
    ),
    { healthy: 2, total: 2 }
  );
  // An unknown cooldown verdict still counts as healthy (documented pre-change behaviour).
  assert.deepEqual(
    accountHealthRatio([{ id: "a", isActive: true, cooldownStatus: "healthy" }], NOW),
    { healthy: 1, total: 1 }
  );
});

test("a healthy cooldown verdict does not override a local cooling deadline", () => {
  assert.deepEqual(
    accountHealthRatio(
      [
        {
          id: "a",
          isActive: true,
          cooldownStatus: "healthy",
          rateLimitedUntil: new Date(NOW + 5_000).toISOString(),
        },
      ],
      NOW
    ),
    { healthy: 0, total: 1 }
  );
});

test("quota-capable single connection stays listed; health bar has nothing to show", () => {
  const solo = [{ id: "cl-1", provider: "claude", authType: "oauth" }];
  const multi = multiAccountProviders(solo);
  assert.deepEqual([...multi], []);
  assert.equal(isQuotaPageConnection(solo[0], multi), true);
  assert.equal(supportsProviderQuota("claude", solo[0]), true);
  assert.deepEqual(accountHealthRatio(solo, NOW), { healthy: 1, total: 1 });
});
