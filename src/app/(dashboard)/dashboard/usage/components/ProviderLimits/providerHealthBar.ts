import { countHealthyAccounts } from "../../../providers/[id]/components/connectionHealth";
import type { ConnectionRowConnection } from "../../../providers/[id]/components/connectionRowTypes";

/**
 * `healthy / total` for one provider, expressed through the provider page's
 * account-health predicate (`isHealthyAccount`) so the quota page and the
 * provider page can never disagree about which accounts are usable: enabled,
 * not cooldown, not needs-attention, not paused.
 *
 * The inputs are the loose rows both surfaces already hold — the raw
 * `/api/providers` connections and the quota page's own `HealthConnection`
 * projection — and are narrowed here rather than duplicating the predicate.
 */
export interface AccountHealthInput {
  isActive?: boolean;
  testStatus?: string | null;
  /** Cooldown deadline; `HealthConnection` allows a numeric epoch, rows an ISO string. */
  rateLimitedUntil?: string | number | null;
  lastErrorType?: string | null;
  errorCode?: string | number | null;
  /** The Cooldown Manager's verdict, which outranks the local signals. */
  cooldownStatus?: string | null;
  prefixShadowed?: unknown;
}

export interface AccountHealthRatio {
  healthy: number;
  total: number;
}

/**
 * `ConnectionRowConnection.rateLimitedUntil` is a string, but a numeric epoch fed
 * to `String()` becomes `"1733049600000"` — an Invalid Date for `isCoolingNow`,
 * which would read a cooling account as healthy. Convert epochs into the ISO form
 * the predicate already parses; the parse + `Number.isFinite` guard mirrors
 * `connectionHealth.ts` exactly, so garbage still means "not cooling".
 */
function toRateLimitDeadline(value: string | number | null | undefined): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== "number") return value;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : String(value);
}

function toConnectionRowHealth(connection: AccountHealthInput): ConnectionRowConnection {
  return {
    isActive: connection.isActive,
    testStatus: connection.testStatus ?? undefined,
    rateLimitedUntil: toRateLimitDeadline(connection.rateLimitedUntil),
    lastErrorType: connection.lastErrorType ?? undefined,
    errorCode: connection.errorCode ?? undefined,
    cooldownStatus: connection.cooldownStatus as ConnectionRowConnection["cooldownStatus"],
    prefixShadowed: connection.prefixShadowed as ConnectionRowConnection["prefixShadowed"],
  };
}

/** `healthy / total` account counts for the accounts of a single provider. */
export function accountHealthRatio(
  connections: readonly AccountHealthInput[],
  now: number = Date.now()
): AccountHealthRatio {
  return countHealthyAccounts(connections.map(toConnectionRowHealth), now);
}
