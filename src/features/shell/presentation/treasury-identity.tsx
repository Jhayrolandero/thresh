"use client";

import { useSearchParams } from "next/navigation";
import { RefreshCwIcon } from "lucide-react";

import { parseNetwork } from "@/features/treasury/domain/network";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { useTreasuryStatus } from "@/features/treasury/presentation/use-treasury-status";

import { CopyAddressButton } from "./copy-address-button";
import { initialsOf } from "./initials";
import { RenamableTitle, StaticTitle } from "./renamable-title";
import { useNow } from "./use-now-seconds";

const TAG = "inline-flex h-5 items-center gap-1 border border-line-2 px-1.5 font-mono text-[10.5px] tracking-[0.06em] text-muted-foreground uppercase";

/** "just now", "42s ago", "3 min ago". */
function ago(seconds: number): string {
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.floor(seconds / 60)} min ago`;
}

/**
 * The header row: avatar, name, address, the Squads / network / read-only tags and "Checked Xs ago".
 * Picks the name for the page's ?network= (layouts do not get search params). The Squads proof takes
 * several RPC calls, so it is asked for after the page loads; Read-only shows at once.
 */
export function TreasuryIdentity({
  address,
  labels,
  editable = {},
}: {
  address: string;
  labels: Partial<Record<SolanaNetwork, string>>;
  /** Networks where this visitor may rename the treasury (a member of its Squad). */
  editable?: Partial<Record<SolanaNetwork, boolean>>;
}) {
  const network = parseNetwork(useSearchParams().get("network") ?? undefined);
  const label = labels[network];
  const status = useTreasuryStatus(address, network);
  // Ticks only once there is something to age, so the server and first client render agree.
  const nowSeconds = useNow();

  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="t-avatar grid size-[60px] shrink-0 place-items-center border border-primary/45" role="img" aria-label={label ?? "Unnamed treasury"}>
        <span className="bg-primary px-1 py-px font-mono text-[15px] font-medium text-primary-foreground">{initialsOf(label ?? "Unnamed treasury")}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        {label && editable[network] ? (
          <RenamableTitle key={`${network}:${label}`} address={address} network={network} label={label} />
        ) : (
          <StaticTitle>{label ?? "Unnamed treasury"}</StaticTitle>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <CopyAddressButton address={address} />
          {status?.squads && (
            <span className={TAG} data-testid="squads-badge">
              Squads {status.squads.threshold}/{status.squads.of}
            </span>
          )}
          {network === "devnet" && <span className={TAG}>Devnet</span>}
          <span className={TAG}>Read-only</span>
          {network === "devnet" && (
            <span className="inline-flex h-[22px] items-center rounded-full border border-primary/45 bg-primary/10 px-[9px] text-xs text-accent-text">
              devnet, valued at mainnet prices
            </span>
          )}
        </div>
      </div>
      <div className="flex-1" />
      {status && nowSeconds > 0 && (
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="checked-ago">
          <RefreshCwIcon className="size-3" strokeWidth={1.75} aria-hidden />
          Checked {ago(Math.max(0, nowSeconds - Math.floor(status.checkedAt / 1000)))}
        </span>
      )}
    </div>
  );
}
