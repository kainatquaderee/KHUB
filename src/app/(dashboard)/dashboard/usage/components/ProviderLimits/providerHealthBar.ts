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
  /** Cooldown deadline; `HealthConnection` allows a numeric epoch, rows a string. */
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

function toConnectionRowHealth(connection: AccountHealthInput): ConnectionRowConnection {
  return {
    isActive: connection.isActive,
    testStatus: connection.testStatus ?? undefined,
    rateLimitedUntil:
      connection.rateLimitedUntil == null ? undefined : String(connection.rateLimitedUntil),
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
