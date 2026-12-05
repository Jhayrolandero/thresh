import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { issueLinkCode } from "@/features/telegram/application/link-codes";
import { getLinkState, unlinkTreasury } from "@/features/telegram/application/link-state";
import { LINK_CODE_TTL_MS } from "@/features/telegram/domain/link-code";

import { HOOK_TIMEOUT_MS, T0, WALLET, testDatabase } from "./fakes";

describe("link codes and link state (real repositories)", () => {
  const database = testDatabase();
  const target = { address: WALLET, network: "mainnet" as const };
  const deps = (random: (n: number) => Uint8Array) => ({ treasuries: database.treasuries, telegram: database.telegram, now: () => T0, random });
  /** Each call takes the next list of bytes; a draw makes two calls (letters, then digits). */
  const sequence = (calls: number[][]) => () => Uint8Array.from(calls.shift() ?? [0, 1, 2, 3, 0, 1, 2, 3]);
  const FIRST = [0, 1, 2, 3, 0, 1, 2, 3]; // ABCD-0123
  const SECOND = [8, 9, 10, 11, 1, 2, 3, 4]; // JKLM, then digits 8901

  beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
  beforeEach(() => database.reset(), HOOK_TIMEOUT_MS);
  afterAll(() => database.close(), HOOK_TIMEOUT_MS);

  it("issues a code for a watched treasury that lives 10 minutes and works once", async () => {
    const treasury = await database.treasuries.watch({ ...target, kind: "wallet" });
    const issued = await issueLinkCode(deps(sequence([FIRST, FIRST])), target);
    expect(issued).toMatchObject({ issuedAt: T0, expiresAt: T0 + LINK_CODE_TTL_MS });
    expect(issued?.code).toMatch(/^[A-Z0-9]{4}-\d{4}$/);
    expect(await database.telegram.redeemCode(issued?.code ?? "", new Date(T0 + 1000))).toEqual({ treasuryId: treasury.id, issuedByWallet: null });
  });

  it("an unwatched treasury gets no code", async () => {
    expect(await issueLinkCode(deps(sequence([FIRST, FIRST])), target)).toBeNull();
  });

  it("draws again when the random code is taken", async () => {
    await database.treasuries.watch({ ...target, kind: "wallet" });
    const other = await database.treasuries.watch({ address: "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc", network: "devnet", kind: "wallet" });
    await database.telegram.issueCode({ treasuryId: other.id, code: "ABCD-0123", expiresAt: new Date(T0 + 1000) });

    const issued = await issueLinkCode(deps(sequence([FIRST, FIRST, SECOND, SECOND])), target);
    expect(issued?.code).toBe("JKLM-8901");
  });

  it("gives up after five draws in a row are taken", async () => {
    await database.treasuries.watch({ ...target, kind: "wallet" });
    const other = await database.treasuries.watch({ address: "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc", network: "devnet", kind: "wallet" });
    await database.telegram.issueCode({ treasuryId: other.id, code: "ABCD-0123", expiresAt: new Date(T0 + 1000) });
    await expect(issueLinkCode(deps(() => Uint8Array.from(FIRST)), target)).rejects.toThrow(/unused link code/);
  });

  it("link state: unwatched, unlinked, then linked with the group's name; unlink goes back", async () => {
    expect(await getLinkState(database, target)).toEqual({ status: "unwatched" });
    const treasury = await database.treasuries.watch({ ...target, kind: "wallet" });
    expect(await getLinkState(database, target)).toEqual({ status: "unlinked" });
    await database.telegram.link({ treasuryId: treasury.id, chatId: -9, chatTitle: "Studio team", now: new Date(T0) });
    expect(await getLinkState(database, target)).toEqual({ status: "linked", chatTitle: "Studio team" });
    expect(await unlinkTreasury(database, target)).toBe(true);
    expect(await getLinkState(database, target)).toEqual({ status: "unlinked" });
    expect(await unlinkTreasury(database, target)).toBe(false);
  });

  it("the other network's treasury is a different one", async () => {
    await database.treasuries.watch({ ...target, kind: "wallet" });
    expect(await getLinkState(database, { address: WALLET, network: "devnet" })).toEqual({ status: "unwatched" });
  });
});
