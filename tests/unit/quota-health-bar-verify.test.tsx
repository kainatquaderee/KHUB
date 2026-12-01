/**
 * QA verification (rendered) for Feature 1 — Quota page account-health bar.
 *
 * Two properties can only be proven on the rendered tree:
 *  - AC-1: the card actually shows `healthy / total` for a multi-account provider.
 *  - AC-6: health-only rows are listed yet never polled for quota, while a
 *    quota-capable multi-account provider is still polled (the guard is scoped,
 *    not blanket).
 *
 * Fixtures are synthetic; the expected numbers are derived from the account
 * states below, not from the component.
 */
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "../../src/i18n/messages/en.json";
import QuotaCardGrid from "@/app/(dashboard)/dashboard/usage/components/ProviderLimits/QuotaCardGrid";
import ProviderLimits from "@/app/(dashboard)/dashboard/usage/components/ProviderLimits";
import { healthyResponse } from "./quota-availability-fixtures";

vi.unmock("next-intl");
// The per-account detail card is irrelevant to both assertions and expensive.
vi.mock("@/app/(dashboard)/dashboard/usage/components/ProviderLimits/QuotaCard", () => ({
  default: (props: { connection: { provider: string; id: string } }) => (
    <div data-testid="detail-card" data-provider={props.connection.provider} />
  ),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

interface Conn {
  id: string;
  provider: string;
  authType: string;
  isActive?: boolean;
  testStatus?: string;
  errorCode?: number;
  lastErrorType?: string;
  rateLimitedUntil?: string;
}

const conn = (o: Conn): Conn => ({ isActive: true, ...o });

const bars = () => Array.from(document.querySelectorAll<HTMLElement>("[data-provider-health-bar]"));

// ---------------------------------------------------------------------------
// AC-1 — the card shows healthy/total for the provider's account pool
// ---------------------------------------------------------------------------

it("AC-1: renders healthy/total in the header of a multi-account card only", () => {
  const connections: Conn[] = [
    // Token Harbor: 6 accounts, 2 unhealthy (one paused, one parked on a 429).
    conn({ id: "th-1", provider: "tokenharbor", authType: "apikey" }),
    conn({ id: "th-2", provider: "tokenharbor", authType: "apikey", testStatus: "success" }),
    conn({ id: "th-3", provider: "tokenharbor", authType: "apikey" }),
    conn({ id: "th-4", provider: "tokenharbor", authType: "apikey" }),
    conn({ id: "th-5", provider: "tokenharbor", authType: "apikey", isActive: false }),
    conn({ id: "th-6", provider: "tokenharbor", authType: "apikey", errorCode: 429 }),
    // Claude: a single account — the aggregate bar is deliberately omitted.
    conn({ id: "cl-1", provider: "claude", authType: "oauth", testStatus: "active" }),
  ];

  render(
    <NextIntlClientProvider
      locale="en"
      timeZone="UTC"
      messages={{ usage: en.usage, common: en.common }}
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
      />
    </NextIntlClientProvider>
  );

  expect(bars()).toHaveLength(1);
  const [bar] = bars();
  expect(bar).toHaveAttribute("data-healthy", "4");
  expect(bar).toHaveAttribute("data-total", "6");
  expect(bar.textContent).toContain("4/6 healthy");
  const progress = bar.querySelector('[role="progressbar"]')!;
  expect(progress).toHaveAttribute("aria-valuenow", "4");
  expect(progress).toHaveAttribute("aria-valuemax", "6");
  expect(progress).toHaveAttribute("aria-label", "4/6 healthy");
});

// ---------------------------------------------------------------------------
// AC-6 — health-only cards are listed but never polled
// ---------------------------------------------------------------------------

const t0 = Date.parse("2099-01-01T00:00:00Z");
const advance = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

it("AC-6: health-only rows are never polled; a quota-capable multi-account pool still is", async () => {
  const connections: Conn[] = [
    conn({ id: "th-1", provider: "tokenharbor", authType: "apikey" }),
    conn({ id: "th-2", provider: "tokenharbor", authType: "apikey", errorCode: 429 }),
    conn({ id: "th-3", provider: "tokenharbor", authType: "apikey", isActive: false }),
    // Two Claude connections: multi-account AND quota-capable — must keep polling.
    conn({ id: "cl-1", provider: "claude", authType: "oauth", testStatus: "active" }),
    conn({ id: "cl-2", provider: "claude", authType: "oauth", testStatus: "active" }),
  ];

  vi.useFakeTimers();
  vi.setSystemTime(t0);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  // "full" is the layout that auto-fetches live quota on open.
  localStorage.setItem("omniroute:limits:layoutMode", "full");

  const usageCalls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/providers/client")
        return Response.json({ connections: connections.map((c) => ({ ...c })) });
      if (url === "/api/usage/availability") return healthyResponse(connections.map((c) => c.id));
      if (url === "/api/resilience/cooldowns")
        return Response.json({ generatedAt: new Date(t0).toISOString(), connections: [] });
      if (url === "/api/usage/provider-limits") return Response.json({ caches: {} });
      if (["/api/providers/quota-windows", "/api/settings"].includes(url)) return Response.json({});
      if (url.startsWith("/api/provider-models?")) return Response.json({ models: [] });
      if (url.startsWith("/api/usage/")) {
        usageCalls.push(url);
        // A health-only connection has no /api/usage/<id> route: 400 by design.
        return Response.json({ error: "no usage API for this provider" }, { status: 400 });
      }
      throw new Error(`Unexpected synthetic request: ${url}`);
    })
  );

  render(
    <NextIntlClientProvider
      locale="en"
      timeZone="UTC"
      messages={{ usage: en.usage, common: en.common }}
    >
      <ProviderLimits />
    </NextIntlClientProvider>
  );
  await advance(2000);
  await advance(2000);

  // The page lists the health-only provider with its bar (and Claude, now that it
  // holds two accounts, gets one too)...
  const ratios = bars()
    .map((el) => `${el.dataset.healthy}/${el.dataset.total}`)
    .sort();
  expect(ratios).toEqual(["1/3", "2/2"]);

  // ...without ever asking /api/usage for one of its rows ...
  expect(usageCalls.filter((url) => url.includes("th-"))).toEqual([]);
  // ...while the quota-capable multi-account provider is still polled (positive
  // control: proves the polling path is live, so the absence above is meaningful).
  expect(usageCalls).toContain("/api/usage/cl-1");
});
