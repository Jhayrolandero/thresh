import { describe, expect, it } from "vitest";

import { isAdminWallet, parseAdminWallets } from "@/features/ops/domain/admin-wallets";

const MAYA = "H4kPmaya111111111111111111111111111111v9Xe";
const SAM = "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ";

describe("parseAdminWallets", () => {
  it("splits on commas and trims, dropping blanks", () => {
    expect(parseAdminWallets(` ${MAYA} , ,${SAM},`)).toEqual([MAYA, SAM]);
  });
  it("unset or empty is nobody", () => {
    expect(parseAdminWallets(undefined)).toEqual([]);
    expect(parseAdminWallets("")).toEqual([]);
    expect(parseAdminWallets(" , ")).toEqual([]);
  });
});

describe("isAdminWallet", () => {
  it("is true only for a listed wallet", () => {
    expect(isAdminWallet(MAYA, `${MAYA},${SAM}`)).toBe(true);
    expect(isAdminWallet(SAM, ` ${MAYA}, ${SAM} `)).toBe(true);
    expect(isAdminWallet("Gm2R", `${MAYA},${SAM}`)).toBe(false);
  });
  it("matches exactly: base58 is case-sensitive, and a part of an address is not the address", () => {
    expect(isAdminWallet(MAYA.toLowerCase(), MAYA)).toBe(false);
    expect(isAdminWallet(MAYA.slice(0, 10), MAYA)).toBe(false);
    expect(isAdminWallet(`${MAYA}x`, MAYA)).toBe(false);
  });
  it("nobody is an admin when the list is unset or empty, and no wallet is no admin", () => {
    expect(isAdminWallet(MAYA, undefined)).toBe(false);
    expect(isAdminWallet(MAYA, "")).toBe(false);
    expect(isAdminWallet(null, MAYA)).toBe(false);
    expect(isAdminWallet("", "")).toBe(false);
  });
});
