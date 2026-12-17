// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ProviderRetryDelaySelect from "../components/ProviderRetryDelaySelect";
import { parseCooldownSeconds } from "@/shared/utils/cooldownDuration";

vi.mock("next-intl", () => ({
  useTranslations: () => (k: string) => k,
}));

describe("ProviderRetryDelaySelect layout", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ providerLimitOverrides: {} })))
    );
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  // .ci-field is `width: 100%`; as a non-shrinking flex item it takes the whole row
  // and squeezes the description to one word per line.
  it("keeps the compact select at its content width", async () => {
    await act(async () => {
      root.render(<ProviderRetryDelaySelect providerId="codex" />);
    });
    const field = container.querySelector(".ci-field");
    expect(field).not.toBeNull();
    expect(field!.className).toContain("w-auto");
    expect(field!.className).toContain("shrink-0");
  });

  // The custom duration is derived from the stored override, not seeded by an effect:
  // a stored non-preset value (set through the API) must show up in the field on the
  // first render after the overrides load.
  it("shows a stored non-preset cooldown in the custom field", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              providerQuotaOverrides: { codex: { rateLimitCooldownSeconds: 1234 } },
            })
          )
      )
    );
    await act(async () => {
      root.render(<ProviderRetryDelaySelect providerId="codex" />);
    });
    await act(async () => {});
    const input = container.querySelector('input[type="text"]');
    expect(input).not.toBeNull();
    expect(parseCooldownSeconds((input as HTMLInputElement).value)).toBe(1234);
  });
});
