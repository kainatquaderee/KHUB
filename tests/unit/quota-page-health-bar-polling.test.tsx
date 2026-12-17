import { healthyResponse } from "./quota-availability-fixtures";
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "../../src/i18n/messages/en.json";
import ProviderLimits from "@/app/(dashboard)/dashboard/usage/components/ProviderLimits";

vi.unmock("next-intl");
// The heavy card is irrelevant; this test is about which rows are polled.
vi.mock("@/app/(dashboard)/dashboard/usage/components/ProviderLimits/QuotaCard", () => ({
  default: () => null,
}));

const t0 = Date.parse("2099-01-01T00:00:00Z");
const advance = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** Full layout is the one that auto-fetches live quota on open (index.tsx:755). */
function clock() {
  vi.useFakeTimers();
  vi.setSystemTime(t0);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  localStorage.setItem("omniroute:limits:layoutMode", "full");
}

const CONNECTIONS = [
  // Multi-account provider, no usage API: listed for its health bar only.
  { id: "th-1", provider: "tokenharbor", authType: "apikey", isActive: true, testStatus: "active" },
  {
    id: "th-2",
    provider: "tokenharbor",
    authType: "apikey",
    isActive: true,
    testStatus: "active",
    errorCode: 429,
    lastErrorType: "rate_limited",
  },
  // Quota-capable provider with a single lucid connection: still polled.
  { id: "cl-1", provider: "claude", authType: "oauth", isActive: true, testStatus: "active" },
];

it("health-only multi-account rows are listed and gauged but never polled for quota", async () => {
  clock();
  const usageCalls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/providers/client")
        return Response.json({ connections: CONNECTIONS.map((c) => ({ ...c })) });
      if (url === "/api/usage/availability") return healthyResponse(CONNECTIONS.map((c) => c.id));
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

  // AC-3/AC-1: Token Harbor is on the page with a healthy/total bar (1 of its 2 accounts
  // carries an unrecovered 429).
  const bar = document.querySelector<HTMLElement>("[data-provider-health-bar]");
  expect(bar).not.toBeNull();
  expect(bar).toHaveAttribute("data-total", "2");
  expect(bar).toHaveAttribute("data-healthy", "1");

  // AC-6: no live quota request for the provider without a usage API …
  expect(usageCalls).not.toContain("/api/usage/th-1");
  expect(usageCalls).not.toContain("/api/usage/th-2");
  // … while the quota-capable row is still polled (the guard is scoped, not blanket).
  expect(usageCalls).toContain("/api/usage/cl-1");
});
