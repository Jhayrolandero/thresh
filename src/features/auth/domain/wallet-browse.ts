/**
 * Phones have no wallet extension: iOS Safari, Telegram's in-app browser and
 * most Android browsers find no wallet to log in or sign with. The wallet apps
 * open any page in their own browser, where their wallet is injected as on
 * desktop, through a documented "browse" link (Phantom:
 * docs.phantom.com/phantom-deeplinks/other-methods/browse; Solflare:
 * docs.solflare.com/solflare/technical/deeplinks/other-methods/browse).
 */

/** The Solana Mobile Wallet Adapter's Wallet Standard name: on Android it hands off to a wallet app, so it isn't a wallet in this browser. */
export const MOBILE_WALLET_ADAPTER = "Mobile Wallet Adapter";

export type DeviceHints = { userAgent: string; maxTouchPoints: number };

/** A phone or tablet. iPadOS Safari says "Macintosh", so a Mac user agent with a touch screen counts too. */
export function isMobileDevice({ userAgent, maxTouchPoints }: DeviceHints): boolean {
  if (/Android|iPhone|iPad|iPod|Mobi/i.test(userAgent)) return true;
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}

/**
 * True on a phone with no wallet in the browser itself: then "Open in Phantom"
 * and "Open in Solflare" are offered. The Mobile Wallet Adapter (Android) is
 * listed first where it registered, and the links stay as the way out when it
 * finds no wallet app. Inside a wallet's browser its injected wallet is found,
 * so the links go away. Desktop never shows them.
 */
export function needsWalletBrowser(mobile: boolean, walletNames: readonly string[]): boolean {
  return mobile && !walletNames.some((name) => name !== MOBILE_WALLET_ADAPTER);
}

/** The `ref` the wallets want, the requesting app's origin: APP_BASE_URL's when it is an http(s) address, else the page's own. */
export function browseRefOrigin(appBaseUrl: string | null | undefined, pageOrigin: string): string {
  if (appBaseUrl) {
    try {
      const url = new URL(appBaseUrl.trim());
      if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
    } catch {
      // not a URL: fall back to the page's origin
    }
  }
  return pageOrigin;
}

export type WalletBrowser = "phantom" | "solflare";
export type WalletBrowseLink = { wallet: WalletBrowser; label: string; href: string };

const BROWSE: readonly { wallet: WalletBrowser; label: string; base: string }[] = [
  { wallet: "phantom", label: "Open in Phantom", base: "https://phantom.com/ul/browse/" },
  { wallet: "solflare", label: "Open in Solflare", base: "https://solflare.com/ul/v1/browse/" },
];

/** Links that reopen `pageUrl` inside each wallet's in-app browser, both values URL-encoded as the docs ask. */
export function walletBrowseLinks(pageUrl: string, refOrigin: string): WalletBrowseLink[] {
  return BROWSE.map(({ wallet, label, base }) => ({ wallet, label, href: `${base}${encodeURIComponent(pageUrl)}?ref=${encodeURIComponent(refOrigin)}` }));
}
