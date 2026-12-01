"use client";

import { useTranslations } from "next-intl";
import { translateUsageOrFallback } from "./i18nFallback";
import { accountHealthRatio, type AccountHealthInput } from "./providerHealthBar";

/**
 * The aggregate `healthy / total` bar for one provider's account pool.
 *
 * Deliberately larger and louder than the per-account capsules: for a provider
 * with dozens of keys (Token Harbor) the share of accounts routing can use right
 * now is the number an operator acts on.
 */
export default function ProviderAccountHealthBar({
  connections,
  className,
}: {
  connections: readonly AccountHealthInput[];
  className?: string;
}) {
  const t = useTranslations("usage");
  // Render-time clock matches `HealthCounts`, which also resolves at render.
  const { healthy, total } = accountHealthRatio(connections);
  // Single-account providers already carry their own capsule; the aggregate bar
  // is only meaningful once a pool can be partially healthy (AC-1).
  if (total < 2) return null;

  const color =
    healthy === total
      ? "var(--color-success)"
      : healthy === 0
        ? "var(--color-error)"
        : "var(--color-warning)";
  const ratioLabel = translateUsageOrFallback(
    t,
    // Deliberately not added to en.json yet: a new English key must ship
    // translated in every locale (scripts/i18n/check-new-key-coverage.mjs), so
    // the label falls back to its English form until the i18n batch picks it up.
    "healthBarLabel",
    `${healthy}/${total} healthy`,
    { healthy, total }
  );

  return (
    <div
      data-provider-health-bar
      data-healthy={healthy}
      data-total={total}
      className={`flex w-full min-w-0 items-center gap-2 ${className ?? ""}`}
    >
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={healthy}
        aria-label={ratioLabel}
        className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-bg-subtle ring-1 ring-border ring-inset"
      >
        <div
          data-fill
          className="h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none"
          style={{ width: `${Math.round((healthy / total) * 100)}%`, background: color }}
        />
      </div>
      <span className="shrink-0 text-xs font-semibold tabular-nums" style={{ color }}>
        {ratioLabel}
      </span>
    </div>
  );
}
