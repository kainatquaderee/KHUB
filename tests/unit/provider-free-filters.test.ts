import test from "node:test";
import assert from "node:assert/strict";

const providerPageUtils =
  await import("../../src/app/(dashboard)/dashboard/providers/providerPageUtils.ts");
const providerCompactMode =
  await import("../../src/app/(dashboard)/dashboard/providers/providerCompactMode.ts");

// US-2 (AC-4..AC-6) and US-3 (AC-7..AC-9) of docs/specs/health-filtering/prd.md.
//
// Two different things are called "free" on this page and they must not be
// confused:
//  - provider-level free tier  -> `provider.hasFree === true` (AC-5)
//  - model-level free          -> the "Free" badge (`isModelFreeBadge`), AC-8
// The provider-level switch used to be an exclusive `?cat=free` category, which
// is exactly why AC-6 (cumulative) needed the category and the switch to become
// independent axes.

type TestProvider = { name: string; hasFree?: boolean; serviceKinds?: string[] };

type TestEntry = {
  providerId: string;
  provider: TestProvider;
  stats: { total: number };
  displayAuthType: "oauth" | "apikey" | "compatible" | "no-auth";
  toggleAuthType: "oauth" | "free" | "apikey" | "no-auth";
};

function entry(
  providerId: string,
  provider: TestProvider,
  options: { total?: number; displayAuthType?: TestEntry["displayAuthType"] } = {}
): TestEntry {
  return {
    providerId,
    provider,
    stats: { total: options.total ?? 1 },
    displayAuthType: options.displayAuthType ?? "apikey",
    toggleAuthType: "apikey",
  };
}

function ids(entries: Array<{ providerId: string }>): string[] {
  return entries.map((item) => item.providerId).sort();
}

const FREE_OAUTH = entry("free-oauth", { name: "Free OAuth", hasFree: true }, { total: 2 });
const FREE_API_KEY = entry("free-apikey", { name: "Free API Key", hasFree: true });
const PAID_API_KEY = entry("paid-apikey", { name: "Paid API Key", hasFree: false }, { total: 0 });
const UNMARKED = entry("unmarked", { name: "Unmarked" });

const ALL_ENTRIES = [FREE_OAUTH, FREE_API_KEY, PAID_API_KEY, UNMARKED];

// Live/synced catalogs for AC-8. "shared-model:free" carries the OpenRouter-style
// `:free` suffix the "Free" badge keys off, so the verdict does not depend on the
// shipped catalog contents of any particular provider.
const LIVE_MODELS = {
  "free-oauth": [
    { id: "vendor/shared-model:free", name: "Shared Model" },
    { id: "vendor/paid-only", name: "Paid Only" },
  ],
  "paid-apikey": [{ id: "vendor/shared-model", name: "Shared Model" }],
};

test("AC-5: the free-tier filter keeps only providers marked hasFree === true", () => {
  const filtered = providerPageUtils.filterConfiguredProviderEntries(
    ALL_ENTRIES,
    false,
    undefined,
    true
  );

  assert.deepEqual(ids(filtered), ["free-apikey", "free-oauth"]);
});

test("AC-5: only the boolean true qualifies — an explicit false or a truthy string does not", () => {
  const entries = [
    entry("boolean-true", { name: "Boolean true", hasFree: true }),
    entry("boolean-false", { name: "Boolean false", hasFree: false }),
    entry("string-true", { name: "String true", hasFree: "true" as unknown as boolean }),
    entry("absent", { name: "Absent" }),
  ];

  const filtered = providerPageUtils.filterConfiguredProviderEntries(
    entries,
    false,
    undefined,
    true
  );

  assert.deepEqual(ids(filtered), ["boolean-true"]);
});

test("AC-6: free-tier composes with the provider-name search instead of replacing it", () => {
  const filtered = providerPageUtils.filterConfiguredProviderEntries(
    ALL_ENTRIES,
    false,
    "API Key",
    true
  );

  assert.deepEqual(
    ids(filtered),
    ["free-apikey"],
    "only the free-tier provider whose name matches the search may survive"
  );
});

test("AC-6: free-tier composes with the configured-only filter", () => {
  const freeTier = providerPageUtils.filterConfiguredProviderEntries(
    ALL_ENTRIES,
    true,
    undefined,
    true
  );
  assert.deepEqual(ids(freeTier), ["free-apikey", "free-oauth"]);

  const unconfiguredFree = entry(
    "free-unconfigured",
    { name: "Free, unconfigured", hasFree: true },
    {
      total: 0,
    }
  );
  const combined = providerPageUtils.filterConfiguredProviderEntries(
    [FREE_API_KEY, unconfiguredFree],
    true,
    undefined,
    true
  );
  assert.deepEqual(ids(combined), ["free-apikey"]);
});

test("AC-6: free-tier composes with the model search", () => {
  const filtered = providerPageUtils.filterConfiguredProviderEntries(
    ALL_ENTRIES,
    false,
    undefined,
    true,
    "shared-model",
    undefined,
    LIVE_MODELS
  );

  assert.deepEqual(ids(filtered), ["free-oauth"]);
});

test("AC-6: a category section stays visible with free-tier on; the Free section does not replace it", () => {
  const { shouldShowProviderSection } = providerPageUtils;

  // Cumulative: category + free-tier -> that category's (already narrowed) section.
  assert.equal(shouldShowProviderSection("oauth", "oauth", true), true);
  assert.equal(shouldShowProviderSection("apikey", "oauth", true), false);

  // Free-tier alone keeps the cross-cutting Free section, as before (back-compat).
  assert.equal(shouldShowProviderSection("free", null, true), true);
  assert.equal(shouldShowProviderSection("oauth", null, true), false);

  // Neither active -> the normal multi-section view.
  assert.equal(shouldShowProviderSection("oauth", null, false), true);
  assert.equal(shouldShowProviderSection("free", null, false), false);
});

test("AC-6: the compact grid follows the active category, not the cross-cutting Free section", () => {
  const freeSectionEntries = [FREE_OAUTH, FREE_API_KEY];

  const groups = providerCompactMode.buildCompactProviderEntriesForPage({
    activeCategory: "oauth",
    showFreeOnly: true,
    freeSectionEntries,
    compatibleProviderEntries: [],
    oauthProviderEntries: [FREE_OAUTH],
    ideProviderEntries: [],
    noAuthEntries: [],
    upstreamProxyEntries: [],
    llmProviderEntries: [FREE_API_KEY],
    aggregatorProviderEntries: [],
    enterpriseProviderEntries: [],
    embeddingRerankProviderEntries: [],
    imageProviderEntries: [],
    videoProviderEntries: [],
    webCookieProviderEntries: [],
    searchProviderEntries: [],
    webFetchEntries: [],
    audioProviderEntries: [],
    localProviderEntries: [],
    cloudAgentProviderEntries: [],
  });

  assert.deepEqual(
    ids(groups),
    ["free-oauth"],
    "free-tier must narrow the OAuth section rather than swap in the Free section"
  );
});

test("AC-8: with a model searched and the switch on, only providers offering it free remain", () => {
  const filtered = providerPageUtils.filterConfiguredProviderEntries(
    ALL_ENTRIES,
    false,
    undefined,
    undefined,
    "shared-model",
    undefined,
    LIVE_MODELS,
    undefined,
    true
  );

  assert.deepEqual(
    ids(filtered),
    ["free-oauth"],
    "paid-apikey offers the same model paid-only and must drop out"
  );
});

test("AC-8: the free-model switch does not rescale to other free models of the provider", () => {
  const filtered = providerPageUtils.filterConfiguredProviderEntries(
    ALL_ENTRIES,
    false,
    undefined,
    undefined,
    "paid-only",
    undefined,
    { "free-oauth": [{ id: "vendor/paid-only", name: "Paid Only" }] },
    undefined,
    true
  );

  assert.deepEqual(
    ids(filtered),
    [],
    "a provider with some free models must not match a searched model that is not free"
  );
});

test("AC-9: the free-model switch with no model searched has no effect", () => {
  const withoutSwitch = providerPageUtils.filterConfiguredProviderEntries(ALL_ENTRIES, false);
  const withSwitch = providerPageUtils.filterConfiguredProviderEntries(
    ALL_ENTRIES,
    false,
    undefined,
    undefined,
    "",
    undefined,
    LIVE_MODELS,
    undefined,
    true
  );
  const withSwitchNoQuery = providerPageUtils.filterConfiguredProviderEntries(
    ALL_ENTRIES,
    false,
    undefined,
    undefined,
    undefined,
    undefined,
    LIVE_MODELS,
    undefined,
    true
  );

  assert.deepEqual(ids(withSwitch), ids(withoutSwitch));
  assert.deepEqual(ids(withSwitchNoQuery), ids(withoutSwitch));
  assert.deepEqual(ids(withSwitch), ["free-apikey", "free-oauth", "paid-apikey", "unmarked"]);
});

test("AC-9: with the switch off, paid matches for the same model stay visible", () => {
  const filtered = providerPageUtils.filterConfiguredProviderEntries(
    ALL_ENTRIES,
    false,
    undefined,
    undefined,
    "shared-model",
    undefined,
    LIVE_MODELS,
    undefined,
    false
  );

  assert.deepEqual(ids(filtered), ["free-oauth", "paid-apikey"]);
});

type MockHistory = {
  state: unknown;
  replaceState(state: unknown, title: string, url: string): void;
};

type MockWindow = { history: MockHistory; location: { href: string } };

const globals = globalThis as unknown as { window?: MockWindow };
const originalWindow = globals.window;

function mockWindow(href: string): string[] {
  const calls: string[] = [];
  globals.window = {
    history: {
      state: null,
      replaceState(_state: unknown, _title: string, url: string) {
        calls.push(url);
      },
    },
    location: { href },
  };
  return calls;
}

function syncAndRead(state: Parameters<typeof providerPageUtils.syncProviderFiltersToUrl>[0]) {
  const calls = mockWindow("http://localhost/dashboard/providers");
  providerPageUtils.syncProviderFiltersToUrl(state);
  assert.equal(calls.length, 1, "a filter change must write the URL exactly once");
  return new URL(calls[0]).searchParams;
}

test.afterEach(() => {
  if (originalWindow === undefined) delete globals.window;
  else globals.window = originalWindow;
});

test("AC-6 URL state: a category plus free-tier round-trips as cat=<category>&free=1", () => {
  const params = syncAndRead({ category: "oauth", showFreeOnly: true });
  assert.equal(params.get("cat"), "oauth");
  assert.equal(params.get("free"), "1");

  assert.deepEqual(providerPageUtils.readProviderFiltersFromUrl(params), {
    category: "oauth",
    showFreeOnly: true,
  });
});

test("AC-6 URL state: free-tier alone still encodes as ?cat=free (shared links keep working)", () => {
  const params = syncAndRead({ category: null, showFreeOnly: true });
  assert.equal(params.get("cat"), "free");
  assert.equal(params.has("free"), false);

  assert.deepEqual(providerPageUtils.readProviderFiltersFromUrl(params), {
    category: null,
    showFreeOnly: true,
  });
});

test("AC-6 URL state: a plain category does not silently turn free-tier on", () => {
  const params = syncAndRead({ category: "apikey", showFreeOnly: false });
  assert.equal(params.get("cat"), "apikey");
  assert.equal(params.has("free"), false);

  assert.deepEqual(providerPageUtils.readProviderFiltersFromUrl(params), {
    category: "apikey",
    showFreeOnly: false,
  });
});

test("AC-8/AC-9 URL state: the free-model switch round-trips with its model search", () => {
  const params = syncAndRead({ modelSearchQuery: "shared-model", showFreeModelsOnly: true });
  assert.equal(params.get("model"), "shared-model");
  assert.equal(params.get("freeModel"), "1");

  assert.deepEqual(providerPageUtils.readProviderFiltersFromUrl(params), {
    modelSearchQuery: "shared-model",
    showFreeModelsOnly: true,
  });
});

test("AC-9 URL state: a free-model switch without a model search carries no filter and is dropped", () => {
  // Nothing to encode, so the URL is not rewritten at all.
  const calls = mockWindow("http://localhost/dashboard/providers");
  providerPageUtils.syncProviderFiltersToUrl({ modelSearchQuery: "", showFreeModelsOnly: true });
  assert.equal(calls.length, 0);

  assert.deepEqual(
    providerPageUtils.readProviderFiltersFromUrl(new URLSearchParams("freeModel=1")),
    {},
    "a hand-edited ?freeModel=1 must not leave the switch stuck on with nothing to narrow"
  );
});
