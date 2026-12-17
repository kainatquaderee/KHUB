import type { HealthQuota } from "./healthOverview";
import {
  isProviderQuotaVisible,
  supportsProviderQuota,
} from "@/shared/utils/providerQuotaVisibility";
export type { QuotaAllowanceReason as QuotaBypass } from "@/lib/usage/availabilityTypes";

/** Display-only water level. Never used to decide eligibility or a capsule's color. */
export function quotaPercentage(q: HealthQuota): number | null {
  if (q.unlimited) return 100;
  if (typeof q.remainingPercentage === "number" && Number.isFinite(q.remainingPercentage))
    return Math.max(0, Math.min(100, q.remainingPercentage));
  if (
    typeof q.total === "number" &&
    Number.isFinite(q.total) &&
    q.total > 0 &&
    typeof q.used === "number" &&
    Number.isFinite(q.used)
  )
    return Math.max(0, Math.min(100, (1 - q.used / q.total) * 100));
  return null;
}

/** The connection fields the quota-page gate reads. */
export interface QuotaPageConnection {
  provider?: string;
  authType?: string;
  quotaVisible?: boolean;
  providerSpecificData?: unknown;
}

function isQuotaPageAuthType(connection: QuotaPageConnection): boolean {
  return connection.authType === "oauth" || connection.authType === "apikey";
}

/**
 * Providers holding more than one connection (oauth or apikey).
 *
 * Rotation across N keys is exactly where rate limits park accounts, so such a
 * provider earns a card even when it publishes no usage API: `healthy / total`
 * is then the whole signal. Token Harbor is the case that exposed the gap — it
 * records 429s per account (106 of them in the owner's install) but is absent
 * from `USAGE_SUPPORTED_PROVIDERS`, so the quota list dropped every row.
 */
export function multiAccountProviders(
  connections: readonly QuotaPageConnection[]
): ReadonlySet<string> {
  const counts = new Map<string, number>();
  for (const connection of connections) {
    if (!connection.provider || !isQuotaPageAuthType(connection)) continue;
    if (!isProviderQuotaVisible(connection)) continue;
    counts.set(connection.provider, (counts.get(connection.provider) ?? 0) + 1);
  }
  const multi = new Set<string>();
  for (const [provider, count] of counts) {
    if (count > 1) multi.add(provider);
  }
  return multi;
}

/**
 * Whether a connection belongs on the Provider Quota page: operator-visible
 * quota, an oauth/apikey credential, and either a readable quota API or a
 * multi-account pool whose health bar is the reason to list it.
 */
export function isQuotaPageConnection(
  connection: QuotaPageConnection,
  multiAccount: ReadonlySet<string>
): boolean {
  if (!isQuotaPageAuthType(connection)) return false;
  if (!isProviderQuotaVisible(connection)) return false;
  const provider = connection.provider ?? "";
  return supportsProviderQuota(provider, connection) || multiAccount.has(provider);
}
