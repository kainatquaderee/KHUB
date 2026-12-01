/**
 * QA adversarial pass over US-2 (AC-4..AC-6) and US-3 (AC-7..AC-9) of
 * docs/specs/health-filtering/prd.md, on top of
 * `provider-free-filters.test.ts` (which pins the feature's own reading of the
 * ACs) and `provider-free-filters-card.test.tsx` (rendered proof).
 *
 * What this file adds:
 *  - AC-6: the four/five filter axes (serviceKind category, configured-only,
 *    provider-name search, free-tier, model search + free-model) compose as an
 *    AND, and each axis can independently falsify the result.
 *  - AC-6: URL back-compat matrix (?cat=free alone, ?free=1 alone, category+free).
 *  - AC-8: the free-model switch is independent of the free-TIER switch, and a
 *    model with an explicit paid signal (`isFree: false`, no `:free` suffix, no
 *    name signal) drops its provider.
 *  - AC-9: the switch is inert for empty AND whitespace-only model queries, and
 *    a hand-edited `?freeModel=1` without `?model=` is dropped on read.
 *
 * Expected values are derived from the PRD text and from the shipped catalog
 * (`open-sse/config/freeModelCatalog.data.ts`), never from the filter's own
 * return value.
 */
import test from "node:test";
import assert from "node:assert/strict";

const providerPageUtils =
  await import("../../src/app/(dashboard)/dashboard/providers/providerPageUtils.ts");
const providerCompactMode =
  await import("../../src/app/(dashboard)/dashboard/providers/providerCompactMode.ts");
const { FREE_MODEL_BUDGETS } = await import("../../open-sse/config/freeModelCatalog.ts");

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

/** Positional wrapper: keeps the nine-argument call sites readable. */
function filter(
  entries: TestEntry[],
  options: {
    configuredOnly?: boolean;
    search?: string;
    freeTier?: boolean;
    modelSearch?: string;
    serviceKind?: string | null;
    liveModels?: Record<string, Array<{ id: string; name?: string; isFree?: boolean }>>;
    freeModel?: boolean;
  } = {}
): TestEntry[] {
  return providerPageUtils.filterConfiguredProviderEntries(
    entries,
    options.configuredOnly ?? false,
    options.search,
    options.freeTier,
    options.modelSearch,
    options.serviceKind,
    options.liveModels,
    undefined,
    options.freeModel
  );
}

const FREE_OAUTH = entry(
  "free-oauth",
  { name: "Free OAuth", hasFree: true, serviceKinds: ["llm"] },
  { total: 2, displayAuthType: "oauth" }
);
const FREE_API_KEY = entry(
  "free-apikey",
  { name: "Free API Key", hasFree: true, serviceKinds: ["llm"] },
  { total: 3 }
);
const PAID_API_KEY = entry(
  "paid-apikey",
  { name: "Paid API Key", hasFree: false, serviceKinds: ["llm"] },
  { total: 1 }
);
const UNMARKED = entry("unmarked", { name: "Unmarked", serviceKinds: ["llm"] }, { total: 0 });

const ALL_ENTRIES = [FREE_OAUTH, FREE_API_KEY, PAID_API_KEY, UNMARKED];

// Live/synced rows: the synced catalog carries only id / name / isFree
// (`src/lib/db/models/synced.ts` → `SyncedAvailableModel`), so these shapes are
// what the page really hands the filter.
const SHARED_FREE = { id: "vendor/shared-model:free", name: "Shared Model" };
const SHARED_PAID = { id: "vendor/shared-model", name: "Shared Model" };
const SHARED_PAID_EVIDENCE = {
  id: "vendor/other-model",
  name: "Other Model",
  isFree: false,
};

test("AC-5 boundary: only the boolean true counts as a free tier", () => {
  const entries = [
    entry("bool-true", { name: "Bool true", hasFree: true }),
    entry("bool-false", { name: "Bool false", hasFree: false }),
    entry("string-true", { name: "String true", hasFree: "true" as unknown as boolean }),
    entry("number-one", { name: "Number one", hasFree: 1 as unknown as boolean }),
    entry("null", { name: "Null", hasFree: null as unknown as boolean }),
    entry("absent", { name: "Absent" }),
  ];

  assert.deepEqual(ids(filter(entries, { freeTier: true })), ["bool-true"]);
});

test("AC-6: category + configured-only + name search + free-tier + model search AND together", () => {
  const imageFreeConfigured = entry(
    "target",
    { name: "Target Provider", hasFree: true, serviceKinds: ["image"] },
    { total: 1 }
  );
  const imageFreeZeroConnections = entry(
    "image-free-unconfigured",
    { name: "Target Provider", hasFree: true, serviceKinds: ["image"] },
    { total: 0 }
  );
  const imagePaid = entry(
    "image-paid",
    { name: "Target Provider", hasFree: false, serviceKinds: ["image"] },
    { total: 1 }
  );
  const textFree = entry(
    "text-free",
    { name: "Target Provider", hasFree: true, serviceKinds: ["llm"] },
    { total: 1 }
  );

  const filtered = filter([imageFreeConfigured, imageFreeZeroConnections, imagePaid, textFree], {
    configuredOnly: true,
    search: "Target",
    freeTier: true,
    serviceKind: "image",
    modelSearch: "shared-model",
    liveModels: { target: [SHARED_FREE] },
    freeModel: true,
  });

  assert.deepEqual(
    ids(filtered),
    ["target"],
    "every axis must be required: kind, configured, name, free tier, model search, free model"
  );
});

test("AC-6: each axis can independently empty the result (no axis is skipped)", () => {
  const freeModelProvider = entry("axis-free-model", {
    name: "Axis Provider",
    hasFree: true,
    serviceKinds: ["llm"],
  });
  const paidModelProvider = entry("axis-paid-model", {
    name: "Axis Provider",
    hasFree: true,
    serviceKinds: ["llm"],
  });
  // Carries a free model but no free TIER: only the AC-5 axis can drop it.
  const paidTierProvider = entry("axis-paid-tier", {
    name: "Axis Provider",
    hasFree: false,
    serviceKinds: ["llm"],
  });
  const axisEntries = [freeModelProvider, paidModelProvider, paidTierProvider];
  const base = {
    configuredOnly: true,
    search: "Axis",
    freeTier: true,
    serviceKind: "llm",
    liveModels: {
      "axis-free-model": [SHARED_FREE],
      "axis-paid-model": [SHARED_PAID],
      "axis-paid-tier": [SHARED_FREE],
    },
    modelSearch: "shared-model",
    freeModel: true,
  } as const;

  // Sanity: the unmodified combination keeps only the free-tier provider whose
  // matched model is free.
  assert.deepEqual(ids(filter(axisEntries, { ...base })), ["axis-free-model"]);

  // Flip one axis at a time; each flip must be observable.
  assert.deepEqual(ids(filter(axisEntries, { ...base, freeTier: false })), [
    "axis-free-model",
    "axis-paid-tier",
  ]);
  assert.deepEqual(ids(filter(axisEntries, { ...base, freeModel: false })), [
    "axis-free-model",
    "axis-paid-model",
  ]);
  // The switch is inert without a model query (AC-9), so both free-tier providers stay.
  assert.deepEqual(ids(filter(axisEntries, { ...base, modelSearch: undefined })), [
    "axis-free-model",
    "axis-paid-model",
  ]);
  assert.deepEqual(ids(filter(axisEntries, { ...base, serviceKind: "video" })), []);
  assert.deepEqual(ids(filter(axisEntries, { ...base, search: "Zzq Nonexistent" })), []);
  assert.deepEqual(
    ids(
      filter([...axisEntries, entry("axis-empty", { name: "Axis Provider" })], {
        ...base,
        liveModels: {},
      })
    ),
    []
  );
});

test("AC-8 is independent of AC-5: the free-model switch does not require a free-tier provider", () => {
  // A provider with no documented free tier that nevertheless exposes a `:free`
  // model is what the page itself badges Free (historical badge rule), so AC-8
  // ("only providers offering that model Free") must keep it.
  const paidTierWithFreeModel = entry("paid-tier", { name: "Paid Tier", hasFree: false });
  const freeTierWithPaidModel = entry("free-tier", { name: "Free Tier", hasFree: true });

  const filtered = filter([paidTierWithFreeModel, freeTierWithPaidModel], {
    modelSearch: "shared-model",
    liveModels: {
      "paid-tier": [SHARED_FREE],
      "free-tier": [SHARED_PAID],
    },
    freeModel: true,
  });

  assert.deepEqual(ids(filtered), ["paid-tier"]);
});

test("AC-8: an explicit paid signal (isFree: false) drops the provider", () => {
  const provider = entry("paid-evidence", { name: "Paid Evidence" });

  const withSwitch = filter([provider], {
    modelSearch: "other-model",
    liveModels: { "paid-evidence": [SHARED_PAID_EVIDENCE] },
    freeModel: true,
  });
  assert.deepEqual(ids(withSwitch), [], "discovery said paid; the switch must not rescue it");

  const withoutSwitch = filter([provider], {
    modelSearch: "other-model",
    liveModels: { "paid-evidence": [SHARED_PAID_EVIDENCE] },
    freeModel: false,
  });
  assert.deepEqual(ids(withoutSwitch), ["paid-evidence"], "without the switch the match stands");
});

test("AC-8: a shipped-catalog free model (no :free suffix) matches; an uncatalogued paid model does not", () => {
  // Independent expectation: pick a real catalog row whose modelId has no
  // `:free` suffix, so the only reason to keep the provider is the shipped
  // catalog itself (`FREE_MODEL_BUDGETS`).
  const catalogRow = FREE_MODEL_BUDGETS.find(
    (m) => m.provider === "agnes" && !m.modelId.endsWith(":free")
  );
  assert.ok(catalogRow, "fixture: the agnes catalog row must exist");

  const agnes = entry("agnes", { name: "Agnes" });
  const paid = entry("paid-aggregator", { name: "Paid Aggregator" });
  const liveModels = {
    agnes: [{ id: catalogRow.modelId, name: catalogRow.displayName }],
    "paid-aggregator": [{ id: catalogRow.modelId, name: "Paid sibling" }],
  };

  const filtered = filter([agnes, paid], {
    modelSearch: catalogRow.modelId,
    liveModels,
    freeModel: true,
  });

  assert.deepEqual(ids(filtered), ["agnes"]);
});

test("AC-9: the free-model switch is inert for empty and whitespace-only model queries", () => {
  const baseline = filter(ALL_ENTRIES);

  for (const query of ["", "   ", "\t\n"]) {
    assert.deepEqual(
      ids(filter(ALL_ENTRIES, { modelSearch: query, freeModel: true, liveModels: {} })),
      ids(baseline),
      `query ${JSON.stringify(query)} must not narrow anything`
    );
  }
  assert.deepEqual(ids(baseline), ["free-apikey", "free-oauth", "paid-apikey", "unmarked"]);
});

test("AC-9 URL: ?freeModel=1 without ?model= is dropped; with a model it is read back", () => {
  assert.deepEqual(
    providerPageUtils.readProviderFiltersFromUrl(new URLSearchParams("freeModel=1")),
    {},
    "hand-edited freeModel with nothing to narrow must be ignored"
  );
  assert.deepEqual(
    providerPageUtils.readProviderFiltersFromUrl(new URLSearchParams("model=x&freeModel=0")),
    { modelSearchQuery: "x" },
    "freeModel must only be honored as 1"
  );

  const withModel = providerPageUtils.readProviderFiltersFromUrl(
    new URLSearchParams("model=shared-model&freeModel=1")
  );
  assert.equal(withModel.modelSearchQuery, "shared-model");
  assert.equal(withModel.showFreeModelsOnly, true);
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

test.afterEach(() => {
  if (originalWindow === undefined) delete globals.window;
  else globals.window = originalWindow;
});

test("AC-6 URL: the full filter set round-trips through the query string", () => {
  const calls = mockWindow("http://localhost/dashboard/providers");
  providerPageUtils.syncProviderFiltersToUrl({
    searchQuery: "Target",
    modelSearchQuery: "shared-model",
    showFreeModelsOnly: true,
    category: "oauth",
    showFreeOnly: true,
    mediaKind: "image",
    displayMode: "configured",
  });
  assert.equal(calls.length, 1, "one URL write per filter change");

  const params = new URL(calls[0]).searchParams;
  assert.equal(params.get("search"), "Target");
  assert.equal(params.get("model"), "shared-model");
  assert.equal(params.get("freeModel"), "1");
  assert.equal(params.get("cat"), "oauth");
  assert.equal(params.get("free"), "1");
  assert.equal(params.get("media"), "image");
  assert.equal(params.get("mode"), "configured");

  const readBack = providerPageUtils.readProviderFiltersFromUrl(params);
  assert.equal(readBack.searchQuery, "Target");
  assert.equal(readBack.modelSearchQuery, "shared-model");
  assert.equal(readBack.showFreeModelsOnly, true);
  assert.equal(readBack.category, "oauth");
  assert.equal(readBack.showFreeOnly, true);
  assert.equal(readBack.mediaKind, "image");
  assert.equal(readBack.displayMode, "configured");
});

test("AC-6 URL back-compat: ?cat=free, ?free=1 and ?cat=<key> alone keep their old meaning", () => {
  const catFree = providerPageUtils.readProviderFiltersFromUrl(new URLSearchParams("cat=free"));
  assert.equal(catFree.showFreeOnly, true);
  assert.ok(!catFree.category, "?cat=free is the cross-cutting view, not a category");

  const freeAlone = providerPageUtils.readProviderFiltersFromUrl(new URLSearchParams("free=1"));
  assert.equal(freeAlone.showFreeOnly, true);
  assert.ok(!freeAlone.category);

  const categoryAlone = providerPageUtils.readProviderFiltersFromUrl(
    new URLSearchParams("cat=oauth")
  );
  assert.equal(categoryAlone.category, "oauth");
  assert.notEqual(categoryAlone.showFreeOnly, true, "a plain category must not turn free-tier on");

  const unknownCategoryWithFree = providerPageUtils.readProviderFiltersFromUrl(
    new URLSearchParams("cat=not-a-category&free=1")
  );
  assert.ok(
    !unknownCategoryWithFree.category,
    "an unknown cat value must not become an active category"
  );
  assert.equal(unknownCategoryWithFree.showFreeOnly, true);
});

test("AC-6 sections: a category narrows free-tier; free-tier alone keeps the cross-cutting section", () => {
  const { shouldShowProviderSection } = providerPageUtils;

  // Cumulative: category + free-tier shows that category's (already narrowed) section.
  assert.equal(shouldShowProviderSection("oauth", "oauth", true), true);
  assert.equal(shouldShowProviderSection("apikey", "oauth", true), false);
  assert.equal(shouldShowProviderSection("free", "oauth", true), false);
  // Category without free-tier behaves identically for section visibility.
  assert.equal(shouldShowProviderSection("oauth", "oauth", false), true);
  assert.equal(shouldShowProviderSection("apikey", "oauth", false), false);
  // Free-tier alone: only the cross-cutting Free section.
  assert.equal(shouldShowProviderSection("free", null, true), true);
  assert.equal(shouldShowProviderSection("oauth", null, true), false);
  // Default view: every primary section except Free.
  assert.equal(shouldShowProviderSection("oauth", null, false), true);
  assert.equal(shouldShowProviderSection("free", null, false), false);
});

// Mirrors the page: every group handed to the compact builder has already been
// through `filterConfiguredProviderEntries`, so free-tier narrowing happened
// upstream (page.tsx builds `llmProviderEntries` / `freeSectionEntries` that way).
const COMPACT_GROUPS = {
  freeSectionEntries: [FREE_OAUTH, FREE_API_KEY],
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
};

test("AC-4/AC-6 compact: free-tier narrows the active category instead of swapping in the Free section", () => {
  const withoutCategory = providerCompactMode.buildCompactProviderEntriesForPage({
    ...COMPACT_GROUPS,
    activeCategory: null,
    showFreeOnly: true,
  });
  assert.deepEqual(ids(withoutCategory), ["free-apikey", "free-oauth"]);

  const withCategory = providerCompactMode.buildCompactProviderEntriesForPage({
    ...COMPACT_GROUPS,
    activeCategory: "apikey",
    showFreeOnly: true,
  });
  assert.deepEqual(
    ids(withCategory),
    ["free-apikey"],
    "apikey + free-tier must show the apikey group, not the cross-cutting Free group"
  );
});
