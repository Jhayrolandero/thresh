"use client";

import { useEffect, useState } from "react";

import type { TreasuryStatus } from "@/features/treasury/application/get-treasury-status";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

/**
 * The treasury's status (Squads threshold, when it was read) from /api/treasury/status. The Squads proof takes
 * several RPC calls, so it is asked for after the page loads. null until it arrives, and when it cannot be read.
 */
export function useTreasuryStatus(address: string, network: SolanaNetwork): TreasuryStatus | null {
  const key = `${network}:${address}`;
  const [loaded, setLoaded] = useState<{ key: string; status: TreasuryStatus } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/treasury/status?address=${encodeURIComponent(address)}&network=${network}`, { signal: controller.signal })
      .then((response) => (response.ok ? (response.json() as Promise<TreasuryStatus>) : null))
      .then((status) => status && setLoaded({ key, status }))
      .catch(() => undefined);
    return () => controller.abort();
  }, [address, network, key]);

  return loaded?.key === key ? loaded.status : null;
}
