import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "../../src/i18n/messages/en.json";
import QuotaCardGrid from "@/app/(dashboard)/dashboard/usage/components/ProviderLimits/QuotaCardGrid";

// Real bilingual context, synthetic identities only.
vi.unmock("next-intl");
// Isolate the heavy detail card: this test is about the provider header bar.
vi.mock("@/app/(dashboard)/dashboard/usage/components/ProviderLimits/QuotaCard", () => ({
  default: (props: { connection: { provider: string } }) => (
    <div data-testid="detail-card" data-provider-card={props.connection.provider} />
  ),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const future = new Date(Date.now() + 10 * 60_000).toISOString();

/**
 * One raw `/api/providers` connection row, as the quota page holds it.
 * `isActive:false` = paused, future `rateLimitedUntil` = cooldown 429,
 * `errorCode:429` = needs attention (TokenHarbor's recorded 429).
 */
const row = (id: string, provider: string, overrides: Record<string, unknown> = {}) => ({
  id,
  provider,
  authType: "apikey",
  isActive: true,
  ...overrides,
});

/** 106 accounts, `unhealthy` of them unhealthy — the owner's TokenHarbor pool. */
function tokenHarborPool(total: number, unhealthy: number) {
  return Array.from({ length: total }, (_, i) =>
    i < unhealthy
      ? row(`th-${i}`, "tokenharbor", i % 2 === 0 ? { errorCode: 429 } : { isActive: false })
      : row(`th-${i}`, "tokenharbor")
  );
}

function grid(connections: any[], extra: Record<string, unknown> = {}) {
  return (
    <NextIntlClientProvider
      locale="en"
      messages={{ usage: en.usage, common: en.common }}
      timeZone="UTC"
      onError={(e) => {
        throw e;
      }}
    >
      <QuotaCardGrid
        connections={connections}
        quotaData={{}}
        loading={{}}
        errors={{}}
        lastRefreshedAt={{}}
        emailsVisible={false}
        providerLabels={{ tokenharbor: "Token Harbor", claude: "Claude" }}
        togglingActiveId={null}
        onRefresh={() => {}}
        onOpenCutoff={() => {}}
        onToggleActive={() => {}}
        {...extra}
      />
    </NextIntlClientProvider>
  );
}

const bar = () => document.querySelector<HTMLElement>("[data-provider-health-bar]");
const progress = () =>
  document.querySelector<HTMLElement>('[role="progressbar"][aria-label*="healthy"]');

it("renders the healthy/total bar in the provider header for a quota-less multi-account provider", () => {
  render(grid(tokenHarborPool(4, 1)));
  expect(bar()).not.toBeNull();
  expect(bar()).toHaveAttribute("data-healthy", "3");
  expect(bar()).toHaveAttribute("data-total", "4");
  expect(bar()!.textContent).toContain("3/4 healthy");
  expect(progress()).toHaveAttribute("aria-valuenow", "3");
  expect(progress()).toHaveAttribute("aria-valuemax", "4");
});

it("shows 0/106 healthy when every TokenHarbor account is parked or needs attention", () => {
  render(grid(tokenHarborPool(106, 106)));
  expect(bar()).toHaveAttribute("data-healthy", "0");
  expect(bar()).toHaveAttribute("data-total", "106");
  expect(bar()!.textContent).toContain("0/106 healthy");
});

it("shows 106/106 healthy when the whole pool is usable", () => {
  render(grid(tokenHarborPool(106, 0)));
  expect(bar()).toHaveAttribute("data-healthy", "106");
  expect(bar()).toHaveAttribute("data-total", "106");
  expect(bar()!.textContent).toContain("106/106 healthy");
});

it("cooldown, needs-attention and paused accounts are excluded from the bar", () => {
  render(
    grid([
      row("th-a", "tokenharbor"),
      row("th-b", "tokenharbor", { rateLimitedUntil: future }),
      row("th-c", "tokenharbor", { errorCode: 429 }),
      row("th-d", "tokenharbor", { isActive: false }),
      row("th-e", "tokenharbor", { cooldownStatus: "rate_limited" }),
    ])
  );
  expect(bar()).toHaveAttribute("data-healthy", "1");
  expect(bar()).toHaveAttribute("data-total", "5");
});

it("a single-account provider renders no aggregate bar (nothing to aggregate)", () => {
  render(grid([row("claude-1", "claude", { authType: "oauth" })]));
  expect(document.querySelector('[data-testid="detail-card"]')).not.toBeNull();
  expect(bar()).toBeNull();
});

it("overview layout renders the same bar from the displayed accounts", () => {
  render(grid(tokenHarborPool(6, 2), { overview: true }));
  expect(bar()).toHaveAttribute("data-healthy", "4");
  expect(bar()).toHaveAttribute("data-total", "6");
});
