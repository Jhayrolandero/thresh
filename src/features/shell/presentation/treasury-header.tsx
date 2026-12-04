import { EyeIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { CopyAddressButton } from "./copy-address-button";
import { TreasuryTabs } from "./treasury-tabs";

export function TreasuryHeader({ address }: { address: string }) {
  return (
    <header className="border-b border-border pt-6">
      <div className="flex items-center gap-3">
        <h1 className="text-[22px] font-bold tracking-tight">Unnamed treasury</h1>
        <span className="flex items-center gap-1 rounded-md border border-input bg-secondary py-0.5 pr-0.5 pl-2 font-mono text-xs text-muted-foreground">
          <span title={address}>{shortenAddress(address)}</span>
          <CopyAddressButton address={address} />
        </span>
        <Badge variant="outline" className="border-input text-muted-foreground">
          <EyeIcon />
          Read-only
        </Badge>
      </div>
      <TreasuryTabs address={address} />
    </header>
  );
}
