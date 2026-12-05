import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sealSession } from "@/features/auth/data/session-token";
import { SESSION_COOKIE } from "@/features/auth/domain/login";
import { config, proxy } from "@/proxy";

const SECRET = "x".repeat(40);
const MAYA = "H4kPmaya111111111111111111111111111111v9Xe";
const SAM = "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ";

const request = (path: string, wallet?: string) => {
  const cookie = wallet ? `${SESSION_COOKIE}=${sealSession({ wallet, walletName: null, expiresAt: Date.now() + 60_000 }, SECRET)}` : undefined;
  return new NextRequest(`https://thresh.example${path}`, { headers: cookie ? { cookie } : {} });
};
/** A rewrite carries the target in this header; next() carries the "continue" marker instead. */
const rewrittenTo = (response: Response) => response.headers.get("x-middleware-rewrite");
const continues = (response: Response) => response.headers.get("x-middleware-next") === "1";

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("ADMIN_WALLETS", MAYA);
});
afterEach(() => vi.unstubAllEnvs());

describe("the /admin proxy", () => {
  it("lets a listed wallet through", () => {
    expect(continues(proxy(request("/admin", MAYA)))).toBe(true);
    expect(continues(proxy(request("/admin/anything", MAYA)))).toBe(true);
  });

  it("rewrites everyone else to a path no route has, so the answer is a real 404", () => {
    for (const response of [proxy(request("/admin", SAM)), proxy(request("/admin/x?a=1")), proxy(request("/admin", undefined))]) {
      expect(continues(response)).toBe(false);
      expect(rewrittenTo(response)).toBe("https://thresh.example/_admin-not-found");
    }
  });

  it("lets nobody in when ADMIN_WALLETS is unset or empty", () => {
    for (const value of ["", "  , "]) {
      vi.stubEnv("ADMIN_WALLETS", value);
      expect(rewrittenTo(proxy(request("/admin", MAYA)))).not.toBeNull();
    }
    delete process.env.ADMIN_WALLETS;
    expect(rewrittenTo(proxy(request("/admin", MAYA)))).not.toBeNull();
  });

  it("only runs for /admin and what is under it", () => {
    expect(config.matcher).toEqual(["/admin", "/admin/:path*"]);
  });
});
