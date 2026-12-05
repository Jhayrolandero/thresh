import { describe, expect, it } from "vitest";

import { checkEditAccess, type EditAccessDeps } from "@/features/auth/application/edit-access";
import { createEditRights } from "@/features/auth/application/edit-rights";
import { watchOwner } from "@/features/auth/application/watch-owner";
import type { EditableTreasury } from "@/features/auth/domain/edit-rights";

const MEMBER = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const MULTISIG = "DYypFPdvyQgYDhwxcm9ZSYjdWrBZi73CS3fWWfzxmeL8";
const VAULT = "vault0-of-DYyp";
const vaultIndexOf = (multisig: string, vault: string) => (vault === VAULT && multisig === MULTISIG ? 0 : null);

/** A vault watched with no stored link (kind wallet), the way the sidebar and header find it. */
const unlinked: EditableTreasury = { address: VAULT, network: "mainnet", kind: "wallet", multisigAddress: null };

/** Real edit rights and watch owner over fakes: the chain, and a one-row store the saves go to. */
function setup({ tracedMultisig = MULTISIG as string | null, traceFails = false, isSquad = true } = {}) {
  const row = { ...unlinked };
  const saved: string[] = [];
  let traces = 0;
  const editRights = createEditRights({
    readMembers: async (_network, multisig) => (multisig === MULTISIG && isSquad ? [MEMBER] : null),
    vaultIndexOf,
    knownMultisig: () => null,
    traceVault: async () => {
      traces += 1;
      if (traceFails) throw new Error("the vault's transactions could not all be read");
      return tracedMultisig;
    },
    now: () => 0,
  });
  const deps: EditAccessDeps = {
    canEdit: editRights.canEdit,
    verifiedOwner: (treasury) => watchOwner((candidates) => editRights.linkOf(treasury.network, treasury.address, candidates), { address: treasury.address, claim: null, existing: row, vaultIndexOf }),
    saveLink: async (treasury, multisig) => {
      saved.push(`${treasury.network}:${treasury.address}->${multisig}`);
      Object.assign(row, { kind: "squads_vault", multisigAddress: multisig });
    },
  };
  return { deps, row, saved, traces: () => traces };
}

describe("edit access for the heading and the sidebar", () => {
  it("a list check (no tracing) cannot see a Squad member of a vault with no stored link", async () => {
    const { deps, saved } = setup();
    expect(await checkEditAccess(deps, MEMBER, unlinked, { trace: false })).toEqual({ canEdit: false, checkFailed: false });
    expect(saved).toEqual([]);
  });

  it("a traced check lets the member in, saves the verified link, and the list then sees it without tracing", async () => {
    const { deps, row, saved, traces } = setup();
    expect(await checkEditAccess(deps, MEMBER, unlinked)).toEqual({ canEdit: true, checkFailed: false });
    expect(saved).toEqual([`mainnet:${VAULT}->${MULTISIG}`]);
    expect(row).toMatchObject({ kind: "squads_vault", multisigAddress: MULTISIG });

    const tracesBefore = traces();
    expect(await checkEditAccess(deps, MEMBER, row, { trace: false })).toEqual({ canEdit: true, checkFailed: false });
    expect(traces()).toBe(tracesBefore);
  });

  it("a non-member's traced check also stores the link (it is a chain fact) but grants nothing", async () => {
    const { deps, saved } = setup();
    expect(await checkEditAccess(deps, "7mhcgF1DVsj5iv4CxZDgp51H6MBBwqamsH1KnqXhSRc5", unlinked)).toEqual({ canEdit: false, checkFailed: false });
    expect(saved).toHaveLength(1);
  });

  it("nothing is saved when the trace names a multisig that is not a Squad on chain", async () => {
    const { deps, saved } = setup({ isSquad: false });
    expect(await checkEditAccess(deps, MEMBER, unlinked)).toEqual({ canEdit: false, checkFailed: false });
    expect(saved).toEqual([]);
  });

  it("nothing is saved when the trace names a multisig the vault does not derive from", async () => {
    const { deps, saved } = setup({ tracedMultisig: "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc" });
    expect(await checkEditAccess(deps, MEMBER, unlinked)).toEqual({ canEdit: false, checkFailed: false });
    expect(saved).toEqual([]);
  });

  it("nothing is saved, and the check says it failed, when the chain could not be read", async () => {
    const { deps, saved } = setup({ traceFails: true });
    expect(await checkEditAccess(deps, MEMBER, unlinked)).toEqual({ canEdit: false, checkFailed: true });
    expect(saved).toEqual([]);
  });

  it("a failing save never fails the check", async () => {
    const { deps } = setup();
    const failingSave: EditAccessDeps = { ...deps, saveLink: async () => Promise.reject(new Error("database down")) };
    expect(await checkEditAccess(failingSave, MEMBER, unlinked)).toEqual({ canEdit: true, checkFailed: false });
  });

  it("nothing is saved for a wallet's own treasury, an already linked vault, or nobody logged in", async () => {
    const { deps, saved, traces } = setup();
    expect(await checkEditAccess(deps, VAULT, unlinked)).toEqual({ canEdit: true, checkFailed: false });
    const linked: EditableTreasury = { ...unlinked, kind: "squads_vault", multisigAddress: MULTISIG };
    expect(await checkEditAccess(deps, MEMBER, linked)).toEqual({ canEdit: true, checkFailed: false });
    expect(await checkEditAccess(deps, null, unlinked)).toEqual({ canEdit: false, checkFailed: false });
    expect(saved).toEqual([]);
    expect(traces()).toBe(0);
  });
});
