"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { EyeIcon, RefreshCwIcon, UsersIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { TreasuryStatus as Status } from "@/features/treasury/application/get-treasury-status";
import { parseNetwork } from "@/features/treasury/domain/network";

const BADGE = "border-input text-muted-foreground";

function subscribeToSeconds(onTick: () => void) {
  const id = setInterval(onTick, 1000);
  return () => clearInterval(id);
}
const readSeconds = () => Math.floor(Date.now() / 1000);

/** "just now", "42s ago", "3 min ago". */
function ago(seconds: number): string {
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.floor(seconds / 60)} min ago`;
}

/**
 * The badges after the address (Squads threshold, devnet, read-only) and the
 * "Checked Xs ago" note. The Squads proof takes several RPC calls, so it is
 * asked for after the page loads; Read-only shows at once.
 */
export function TreasuryStatus({ address }: { address: string }) {
  const network = parseNetwork(useSearchParams().get("network") ?? undefined);
  const [loaded, setLoaded] = useState<{ key: string; status: Status } | null>(null);
  const key = `${network}:${address}`;

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/treasury/status?address=${encodeURIComponent(address)}&network=${network}`, { signal: controller.signal })
      .then((response) => (response.ok ? (response.json() as Promise<Status>) : null))
      .then((status) => status && setLoaded({ key, status }))
      .catch(() => undefined);
    return () => controller.abort();
  }, [address, network, key]);

  // Ticks only once there is something to age, so the server and first client render agree.
  const nowSeconds = useSyncExternalStore(subscribeToSeconds, readSeconds, () => 0);
  const status = loaded?.key === key ? loaded.status : null;

  return (
    <>
      {status?.squads && (
        <Badge variant="outline" className={BADGE} data-testid="squads-badge">
          <UsersIcon />
          Squads · {status.squads.threshold} of {status.squads.of}
        </Badge>
      )}
      {network === "devnet" && (
        <Badge variant="outline" className={BADGE}>
          Devnet
        </Badge>
      )}
      <Badge variant="outline" className={BADGE}>
        <EyeIcon />
        Read-only
      </Badge>
      {status && nowSeconds > 0 && (
        <span className="ml-auto flex items-center gap-1.5 text-[13px] text-dim" data-testid="checked-ago">
          <RefreshCwIcon className="size-[13px]" aria-hidden />
          Checked {ago(Math.max(0, nowSeconds - Math.floor(status.checkedAt / 1000)))}
        </span>
      )}
    </>
  );
}
