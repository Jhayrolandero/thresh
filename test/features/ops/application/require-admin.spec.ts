import { describe, expect, it, vi } from "vitest";

import { createReadAdminWallet, createRequireAdmin } from "@/features/ops/application/require-admin";

const MAYA = "H4kPmaya111111111111111111111111111111v9Xe";
const SAM = "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ";

class NotFound extends Error {}
const notFound = (): never => {
  throw new NotFound("404");
};

function gate(session: { wallet: string } | null, list: string | undefined) {
  const deps = { session: async () => session, adminWallets: () => list, notFound };
  return { requireAdmin: createRequireAdmin(deps), readAdminWallet: createReadAdminWallet(deps) };
}

describe("requireAdmin", () => {
  it("lets a logged-in wallet that is listed through, and says which", async () => {
    expect(await gate({ wallet: MAYA }, `${SAM}, ${MAYA}`).requireAdmin()).toEqual({ wallet: MAYA });
  });
  it("is a 404 when ADMIN_WALLETS is unset or empty, even for a logged-in wallet", async () => {
    await expect(gate({ wallet: MAYA }, undefined).requireAdmin()).rejects.toBeInstanceOf(NotFound);
    await expect(gate({ wallet: MAYA }, "").requireAdmin()).rejects.toBeInstanceOf(NotFound);
  });
  it("is a 404 for a wallet that is not listed", async () => {
    await expect(gate({ wallet: SAM }, MAYA).requireAdmin()).rejects.toBeInstanceOf(NotFound);
  });
  it("is a 404 with no session", async () => {
    await expect(gate(null, MAYA).requireAdmin()).rejects.toBeInstanceOf(NotFound);
  });
  it("asks the session first and reads the list at the time of the call", async () => {
    let list: string | undefined = undefined;
    const session = vi.fn(async () => ({ wallet: MAYA }));
    const requireAdmin = createRequireAdmin({ session, adminWallets: () => list, notFound });
    await expect(requireAdmin()).rejects.toBeInstanceOf(NotFound);
    list = MAYA;
    expect(await requireAdmin()).toEqual({ wallet: MAYA });
    expect(session).toHaveBeenCalledTimes(2);
  });
});

describe("readAdminWallet (the Admin links)", () => {
  it("is the wallet for an operator and null for everyone else, and never throws", async () => {
    expect(await gate({ wallet: MAYA }, MAYA).readAdminWallet()).toBe(MAYA);
    expect(await gate({ wallet: SAM }, MAYA).readAdminWallet()).toBeNull();
    expect(await gate(null, MAYA).readAdminWallet()).toBeNull();
    expect(await gate({ wallet: MAYA }, undefined).readAdminWallet()).toBeNull();
    const broken = createReadAdminWallet({ session: async () => Promise.reject(new Error("db down")), adminWallets: () => MAYA });
    expect(await broken()).toBeNull();
  });
});
