/**
 * Rendered-tree proof for US-2 / US-3 of docs/specs/health-filtering/prd.md.
 *
 * The pure predicates are covered in provider-free-filters.test.ts; what can
 * only be seen on the rendered summary card is:
 *  - AC-4/AC-6: the Free Tier chip is a toggle that stays highlighted *alongside*
 *    the active category instead of replacing it.
 *  - AC-7: a "Free Model" toggle sits beside the Model Search input.
 *  - AC-9: with no model searched that toggle is disabled and cannot flip state,
 *    and clearing the model search switches it back off.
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

/** `t`/`tc` are the next-intl message lookups the page hands the card. */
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
  setModelSearchQuery: ReturnType<typeof vi.fn>;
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
    setModelSearchQuery: vi.fn(),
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
      setModelSearchQuery={handlers.setModelSearchQuery}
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

function chip(label: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${label}`) });
}

describe("AC-7: Free Model toggle beside the Model Search", () => {
  it("renders as a switch right after the model search input", () => {
    renderCard();
    const input = screen.getByLabelText("Search by model");
    const toggle = freeModelToggle();

    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(
      input.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeGreaterThan(0);
  });

  it("flips the free-model filter when a model is searched", () => {
    const handlers = renderCard({ modelSearchQuery: "gpt" });
    const toggle = freeModelToggle();

    expect(toggle).toBeEnabled();
    fireEvent.click(toggle);
    expect(handlers.setShowFreeModelsOnly).toHaveBeenCalledWith(true);
  });

  it("reflects the active state", () => {
    renderCard({ modelSearchQuery: "gpt", showFreeModelsOnly: true });
    expect(freeModelToggle()).toHaveAttribute("aria-checked", "true");
  });
});

describe("AC-9: the switch is inert without a model search", () => {
  it("is disabled when no model is searched", () => {
    renderCard();
    expect(freeModelToggle()).toBeDisabled();
  });

  it("cannot flip the filter with no model searched", () => {
    const handlers = renderCard({ modelSearchQuery: "   " });
    const toggle = freeModelToggle();

    expect(toggle).toBeDisabled();
    fireEvent.click(toggle);
    expect(handlers.setShowFreeModelsOnly).not.toHaveBeenCalled();
  });

  it("switches itself off when the model search is cleared", () => {
    const handlers = renderCard({ modelSearchQuery: "gpt", showFreeModelsOnly: true });

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(handlers.setModelSearchQuery).toHaveBeenCalledWith("");
    expect(handlers.setShowFreeModelsOnly).toHaveBeenCalledWith(false);
  });
});

describe("AC-4/AC-6: Free Tier is a toggle, not an exclusive category", () => {
  it("keeps the active category highlighted while free-tier is on", () => {
    const handlers = renderCard({ activeCategory: "oauth", showFreeOnly: true });

    expect(chip("OAuth")).toHaveAttribute("aria-pressed", "true");
    expect(chip("Free Tier")).toHaveAttribute("aria-pressed", "true");

    // Clicking the free chip turns the switch off without touching the category.
    fireEvent.click(chip("Free Tier"));
    expect(handlers.onCategoryChange).toHaveBeenCalledWith("free", true);
  });

  it("shows both chips independently when free-tier is off", () => {
    renderCard({ activeCategory: "oauth", showFreeOnly: false });

    expect(chip("OAuth")).toHaveAttribute("aria-pressed", "true");
    expect(chip("Free Tier")).toHaveAttribute("aria-pressed", "false");
  });

  it("does not mark any category when only free-tier is on", () => {
    renderCard({ activeCategory: null, showFreeOnly: true });

    expect(chip("Free Tier")).toHaveAttribute("aria-pressed", "true");
    expect(chip("All")).toHaveAttribute("aria-pressed", "false");
    expect(chip("OAuth")).toHaveAttribute("aria-pressed", "false");
  });
});
