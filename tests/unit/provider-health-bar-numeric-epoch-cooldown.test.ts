import assert from "node:assert/strict";
import test from "node:test";

import { accountHealthRatio } from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/providerHealthBar.ts";

/**
 * `rateLimitedUntil` legitimately arrives in two shapes: a numeric epoch from the
 * quota page's own `HealthConnection` projection, and an ISO string from
 * `/api/providers`. Both must reach `isCoolingNow` as a parseable deadline —
 * `new Date("1733049600000")` is an Invalid Date, so a numeric epoch that gets
 * stringified reads as "not cooling" and counts a cooling account as healthy.
 */
const NOW = Date.parse("2026-12-01T12:00:00.000Z");

test("a numeric epoch cooldown deadline is not counted as healthy", () => {
  assert.deepEqual(accountHealthRatio([{ isActive: true, rateLimitedUntil: NOW + 60_000 }], NOW), {
    healthy: 0,
    total: 1,
  });
});

test("the ISO string form of the same deadline agrees with the numeric one", () => {
  assert.deepEqual(
    accountHealthRatio(
      [{ isActive: true, rateLimitedUntil: new Date(NOW + 60_000).toISOString() }],
      NOW
    ),
    { healthy: 0, total: 1 }
  );
});

test("a numeric epoch already in the past counts as healthy again", () => {
  assert.deepEqual(accountHealthRatio([{ isActive: true, rateLimitedUntil: NOW - 60_000 }], NOW), {
    healthy: 1,
    total: 1,
  });
});

test("numeric and ISO rows in one pool agree account-for-account", () => {
  assert.deepEqual(
    accountHealthRatio(
      [
        { isActive: true, rateLimitedUntil: NOW + 60_000 },
        { isActive: true, rateLimitedUntil: new Date(NOW + 60_000).toISOString() },
        { isActive: true, rateLimitedUntil: NOW - 60_000 },
        { isActive: true, rateLimitedUntil: new Date(NOW - 60_000).toISOString() },
      ],
      NOW
    ),
    { healthy: 2, total: 4 }
  );
});
