/**
 * QA adversarial pass on the rendered Providers summary card for US-2/US-3
 * (docs/specs/health-filtering/prd.md), complementing
 * `provider-free-filters-card.test.tsx`.
 *
 * Gaps this file closes:
 *  - AC-7: the Free Model switch can be turned back OFF while a model is
 *    searched (the sibling file only proves it can be turned on).
 *  - AC-6: a category chip never signals a free-tier change, so switching
 *    category cannot silently drop the cumulative free-tier filter.
 *  - AC-4/AC-6: "All" is not the active chip when a category + free-tier are
 *    both engaged.
 */
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ProviderSummaryCard, {
  type ProviderSummaryStats,
} from "@/app/(dashboard)/dashboard/providers/components/ProviderSummaryCard";
import type { ProviderDisplayMode } from "@/app/(dashboard)/dashboard/providers/providerPageStorage";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const stat = { configured: 0, total: 0 };

const stats: ProviderSummaryStats = {
  all: { configured: 4, total: 9 },
  free: { configured: 2, total: 3 },
  noauth: stat,
  oauth: { configured: 1, total: 2 },
  apikey: { configured: 3, total: 7 },
  compatible: stat,
  webcookie: stat,
  search: stat,
  audio: stat,
  local: stat,
  upstreamproxy: stat,
  cloudagent: stat,
  ide: stat,
  webfetch: stat,
};

function translator(messages: Record<string, string>) {
  const t = ((key: string) => messages[key] ?? key) as ((
    key: string,
    values?: Record<string, unknown>
  ) => string) & { has?: (key: string) => boolean };
  t.has = (key: string) => key in messages;
  return t;
}

const messages: Record<string, string> = {
  providerSummaryAll: "All",
  oauthLabel: "OAuth",
  apiKeyLabel: "API Key",
  freeTier: "Free Tier",
  freeAggregated: "Providers with a free tier",
  noAuthLabel: "No Auth",
  upstreamProxyLabel: "Upstream Proxy",
  compatibleLabel: "Compatible",
  webFetch: "Web Fetch",
  searchProviders: "Search providers...",
  searchByModel: "Search by model...",
  searchByModelAria: "Search by model",
  filterByMedia: "Media",
  freeModelOnly: "Free Model",
  freeModelOnlyHint: "Only providers offering the searched model for free",
  freeModelOnlyNeedsModel: "Search for a model first",
  clear: "Clear",
};

type Handlers = {
  onCategoryChange: ReturnType<typeof vi.fn>;
  setShowFreeModelsOnly: ReturnType<typeof vi.fn>;
};

function renderCard(
  overrides: {
    activeCategory?: string | null;
    modelSearchQuery?: string;
    showFreeOnly?: boolean;
    showFreeModelsOnly?: boolean;
    displayMode?: ProviderDisplayMode;
  } = {}
): Handlers {
  const handlers: Handlers = {
    onCategoryChange: vi.fn(),
    setShowFreeModelsOnly: vi.fn(),
  };
  const t = translator(messages);

  render(
    <ProviderSummaryCard
      activeCategory={overrides.activeCategory ?? null}
      activeServiceKind={null}
      onServiceKindChange={vi.fn()}
      disabledConfigured={false}
      displayMode={overrides.displayMode ?? "all"}
      modelSearchQuery={overrides.modelSearchQuery ?? ""}
      onBatchTest={vi.fn()}
      onCategoryChange={handlers.onCategoryChange}
      onDisplayModeChange={vi.fn()}
      onNewProvider={vi.fn()}
      onImportFromFile={vi.fn()}
      searchQuery=""
      setModelSearchQuery={vi.fn()}
      setSearchQuery={vi.fn()}
      setShowFreeModelsOnly={handlers.setShowFreeModelsOnly}
      showFreeOnly={overrides.showFreeOnly ?? false}
      showFreeModelsOnly={overrides.showFreeModelsOnly ?? false}
      summaryStats={stats}
      t={t}
      tc={t}
      testingMode={null}
    />
  );

  return handlers;
}

function freeModelToggle(): HTMLElement {
  return screen.getByRole("switch", { name: /free model/i });
}

describe("AC-7: the Free Model switch is a two-way toggle", () => {
  it("turns the free-model filter back OFF while a model is searched", () => {
    const handlers = renderCard({ modelSearchQuery: "gpt", showFreeModelsOnly: true });
    const toggle = freeModelToggle();

    expect(toggle).toBeEnabled();
    expect(toggle).toHaveAttribute("aria-checked", "true");

    fireEvent.click(toggle);
    expect(handlers.setShowFreeModelsOnly).toHaveBeenCalledWith(false);
  });
});

describe("AC-6: a category click never clears the free-tier axis", () => {
  // Contract test: the card reports the category change and nothing else; the
  // page keeps `showFreeOnly` intact. Guards against a future refactor that
  // folds free-tier back into the category.
  it("reports freeOnly=false for a category chip while free-tier stays on", () => {
    const handlers = renderCard({ activeCategory: "oauth", showFreeOnly: true });

    fireEvent.click(screen.getByRole("button", { name: /^API Key/ }));

    expect(handlers.onCategoryChange).toHaveBeenCalledTimes(1);
    expect(handlers.onCategoryChange).toHaveBeenCalledWith("apikey", false);
  });
});

describe("AC-4/AC-6: chip highlight state with free-tier + category engaged", () => {
  it("highlights the category and Free Tier, never All", () => {
    renderCard({ activeCategory: "oauth", showFreeOnly: true });

    expect(screen.getByRole("button", { name: /^OAuth/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^Free Tier/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByRole("button", { name: /^All/ })).toHaveAttribute("aria-pressed", "false");
  });
});
