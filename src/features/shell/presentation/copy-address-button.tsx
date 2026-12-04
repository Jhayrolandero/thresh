"use client";

import { useState } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";

import { shortenAddress } from "@/features/treasury/domain/solana-address";

/** The short address as a button: click copies the whole address, and "Copied" shows for a moment. */
export function CopyAddressButton({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <button
      type="button"
      onClick={copy}
      title={address}
      aria-label={copied ? "Address copied" : `Copy address ${shortenAddress(address)}`}
      className="inline-flex h-[22px] cursor-pointer items-center gap-1.5 border border-transparent px-1 font-mono text-[13px] text-muted-foreground transition-colors hover:bg-raise hover:text-foreground"
    >
      {shortenAddress(address)}
      {copied ? <CheckIcon className="size-3" strokeWidth={1.75} /> : <CopyIcon className="size-3" strokeWidth={1.75} />}
      {copied && <span className="text-accent-text">Copied</span>}
    </button>
  );
}
