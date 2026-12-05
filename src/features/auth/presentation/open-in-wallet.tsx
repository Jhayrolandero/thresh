"use client";

import { useSyncExternalStore } from "react";
import { ExternalLinkIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import { browseRefOrigin, isMobileDevice, needsWalletBrowser, walletBrowseLinks } from "../domain/wallet-browse";
import { useSolanaWallets } from "./solana-wallets";
import { useAppBaseUrl } from "./wallet-login-provider";

const noSubscribe = () => () => {};
const readMobile = () => isMobileDevice({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints ?? 0 });

/**
 * Whether to offer the wallet browsers: a phone whose browser has no wallet of its own (never on
 * the server or on desktop). `besideAdapter`: the Mobile Wallet Adapter is listed too (Android).
 */
export function useWalletBrowser(): { needed: boolean; besideAdapter: boolean } {
  const wallets = useSolanaWallets();
  const mobile = useSyncExternalStore(noSubscribe, readMobile, () => false);
  const needed = needsWalletBrowser(
    mobile,
    wallets.map((wallet) => wallet.name),
  );
  return { needed, besideAdapter: needed && wallets.length > 0 };
}

/**
 * "Open in Phantom" and "Open in Solflare": on a phone with no wallet here, they reopen the page
 * (`path` on this site, or the current address) inside that wallet's browser, where it logs in
 * and signs as on desktop. Renders nothing elsewhere. `lead` heads them when no wallet is here at
 * all, `orLead` when the Mobile Wallet Adapter is listed (it may still find a wallet app).
 */
export function OpenInWallet({ path, lead, orLead, className }: { path?: string; lead: string; orLead: string; className?: string }) {
  const { needed, besideAdapter } = useWalletBrowser();
  const appBaseUrl = useAppBaseUrl();
  if (!needed) return null;
  const { origin, href } = window.location;
  const links = walletBrowseLinks(path ? new URL(path, origin).href : href, browseRefOrigin(appBaseUrl, origin));
  return (
    <div data-open-in-wallet="" className={cn("flex flex-col gap-2", className)}>
      <p className="text-[13px] text-muted-foreground">{besideAdapter ? orLead : lead}</p>
      <div className="flex flex-wrap gap-2">
        {links.map((link) => (
          <a
            key={link.wallet}
            href={link.href}
            data-wallet-browse={link.wallet}
            className="inline-flex h-[34px] items-center gap-1.5 border border-border bg-card px-3 text-[13px] font-medium text-foreground hover:border-line-2 hover:bg-raise"
          >
            {link.label}
            <ExternalLinkIcon className="size-3.5" aria-hidden />
          </a>
        ))}
      </div>
    </div>
  );
}
