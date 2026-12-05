import { describe, expect, it } from "vitest";

import { MOBILE_WALLET_ADAPTER, browseRefOrigin, isMobileDevice, needsWalletBrowser, walletBrowseLinks } from "@/features/auth/domain/wallet-browse";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const TELEGRAM_IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Telegram-iOS/11.0";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const IPADOS = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

describe("isMobileDevice", () => {
  it("knows phones, Telegram's in-app browser and iPadOS (a Mac user agent with touch)", () => {
    expect(isMobileDevice({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe(true);
    expect(isMobileDevice({ userAgent: TELEGRAM_IOS, maxTouchPoints: 5 })).toBe(true);
    expect(isMobileDevice({ userAgent: ANDROID, maxTouchPoints: 5 })).toBe(true);
    expect(isMobileDevice({ userAgent: IPADOS, maxTouchPoints: 5 })).toBe(true);
  });

  it("leaves desktop alone", () => {
    expect(isMobileDevice({ userAgent: MAC_CHROME, maxTouchPoints: 0 })).toBe(false);
    expect(isMobileDevice({ userAgent: WINDOWS, maxTouchPoints: 0 })).toBe(false);
  });
});

describe("needsWalletBrowser", () => {
  it("offers the wallet browsers on a phone with no wallet in the browser", () => {
    expect(needsWalletBrowser(true, [])).toBe(true);
  });

  it("keeps them next to the Mobile Wallet Adapter, which may find no wallet app", () => {
    expect(needsWalletBrowser(true, [MOBILE_WALLET_ADAPTER])).toBe(true);
  });

  it("hides them inside a wallet's browser, where its wallet is injected", () => {
    expect(needsWalletBrowser(true, ["Phantom"])).toBe(false);
    expect(needsWalletBrowser(true, [MOBILE_WALLET_ADAPTER, "Solflare"])).toBe(false);
  });

  it("never shows them on desktop, wallet or not", () => {
    expect(needsWalletBrowser(false, [])).toBe(false);
    expect(needsWalletBrowser(false, ["Phantom"])).toBe(false);
  });
});

describe("browseRefOrigin", () => {
  it("uses APP_BASE_URL's origin when it is an http(s) address", () => {
    expect(browseRefOrigin("https://thresh.example.com/some/path", "http://localhost:3100")).toBe("https://thresh.example.com");
    expect(browseRefOrigin("  https://thresh.example.com  ", "http://localhost:3100")).toBe("https://thresh.example.com");
  });

  it("falls back to the page's origin when APP_BASE_URL is unset or not a web address", () => {
    expect(browseRefOrigin(null, "https://preview.example.com")).toBe("https://preview.example.com");
    expect(browseRefOrigin("", "https://preview.example.com")).toBe("https://preview.example.com");
    expect(browseRefOrigin("not a url", "https://preview.example.com")).toBe("https://preview.example.com");
    expect(browseRefOrigin("ftp://thresh.example.com", "https://preview.example.com")).toBe("https://preview.example.com");
  });
});

describe("walletBrowseLinks", () => {
  it("builds Phantom's and Solflare's documented browse links with the page and ref URL-encoded", () => {
    const page = "https://thresh.example.com/t/BpAeuUfG2SgkHyhPtjpEG2dtcm7i2kq9DPG33pBC2GE4/votes/7fa7fa2b-980b-48f1-90fd-bb4eee71ec63?network=devnet";
    const links = walletBrowseLinks(page, "https://thresh.example.com");
    expect(links).toEqual([
      {
        wallet: "phantom",
        label: "Open in Phantom",
        href: "https://phantom.com/ul/browse/https%3A%2F%2Fthresh.example.com%2Ft%2FBpAeuUfG2SgkHyhPtjpEG2dtcm7i2kq9DPG33pBC2GE4%2Fvotes%2F7fa7fa2b-980b-48f1-90fd-bb4eee71ec63%3Fnetwork%3Ddevnet?ref=https%3A%2F%2Fthresh.example.com",
      },
      {
        wallet: "solflare",
        label: "Open in Solflare",
        href: "https://solflare.com/ul/v1/browse/https%3A%2F%2Fthresh.example.com%2Ft%2FBpAeuUfG2SgkHyhPtjpEG2dtcm7i2kq9DPG33pBC2GE4%2Fvotes%2F7fa7fa2b-980b-48f1-90fd-bb4eee71ec63%3Fnetwork%3Ddevnet?ref=https%3A%2F%2Fthresh.example.com",
      },
    ]);
    // Each link carries the whole page URL back, query string included.
    for (const link of links) {
      const url = new URL(link.href);
      expect(decodeURIComponent(url.pathname.split("/browse/")[1])).toBe(page);
      expect(url.searchParams.get("ref")).toBe("https://thresh.example.com");
    }
  });
});
