import { describe, expect, it } from "vitest";

import { MEMBERSHIP_TTL_MS, createEditRights, type EditRightsDeps } from "@/features/auth/application/edit-rights";
import { rowsAt, storedMultisig, type EditableTreasury } from "@/features/auth/domain/edit-rights";

const MEMBER = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const OTHER = "7mhcgF1DVsj5iv4CxZDgp51H6MBBwqamsH1KnqXhSRc5";
const MULTISIG = "DYypFPdvyQgYDhwxcm9ZSYjdWrBZi73CS3fWWfzxmeL8";
const FORGED = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
/** Stand-in derivation: "vault<i>-of-<first 4 chars>" for vault indexes 0-3. */
const vaultIndexOf = (multisig: string, vault: string) => {
  const match = /^vault(\d)-of-(.{4})$/.exec(vault);
  return match && match[2] === multisig.slice(0, 4) ? Number(match[1]) : null;
};
const VAULT = "vault0-of-DYyp";

const vaultTreasury: EditableTreasury = { address: VAULT, network: "mainnet", kind: "squads_vault", multisigAddress: MULTISIG };

function rights(overrides: Partial<EditRightsDeps> = {}) {
  const clock = { now: 0 };
  const reads: string[] = [];
  const traces: string[] = [];
  const editRights = createEditRights({
    readMembers: async (network, multisig) => {
      reads.push(`${network}:${multisig}`);
      return multisig === MULTISIG ? [MEMBER] : null;
    },
    vaultIndexOf,
    knownMultisig: () => null,
    traceVault: async (network, address) => {
      traces.push(`${network}:${address}`);
      return null;
    },
    now: () => clock.now,
    ...overrides,
  });
  return { editRights, clock, reads, traces };
}

describe("storedMultisig and rowsAt", () => {
  it("a stored link counts only when the vault derives from it", () => {
    expect(storedMultisig(vaultTreasury, vaultIndexOf)).toBe(MULTISIG);
    expect(storedMultisig({ ...vaultTreasury, address: "vault2-of-DYyp" }, vaultIndexOf)).toBe(MULTISIG);
    expect(storedMultisig({ ...vaultTreasury, address: "someone-elses-vault" }, vaultIndexOf)).toBeNull();
    expect(storedMultisig({ ...vaultTreasury, multisigAddress: null }, vaultIndexOf)).toBeNull();
    expect(storedMultisig({ address: MULTISIG, network: "devnet", kind: "squads_multisig", multisigAddress: null }, vaultIndexOf)).toBe(MULTISIG);
  });

  it("the rename fan-out skips a row whose stored multisig does not derive (a forged link)", () => {
    const forged: EditableTreasury = { address: MEMBER, network: "mainnet", kind: "wallet", multisigAddress: MULTISIG };
    expect(rowsAt(MULTISIG, [vaultTreasury, forged], vaultIndexOf)).toEqual([vaultTreasury]);
    expect(rowsAt(MEMBER, [forged], vaultIndexOf)).toEqual([forged]);
  });
});

describe("createEditRights", () => {
  it("a member of the Squad may edit its vault; anyone else and nobody may not", async () => {
    const { editRights } = rights();
    expect(await editRights.canEdit(MEMBER, vaultTreasury)).toBe(true);
    expect(await editRights.canEdit(OTHER, vaultTreasury)).toBe(false);
    expect(await editRights.canEdit(null, vaultTreasury)).toBe(false);
  });

  it("a plain wallet treasury: the wallet itself, with no chain read", async () => {
    const { editRights, reads, traces } = rights();
    const wallet: EditableTreasury = { address: OTHER, network: "mainnet", kind: "wallet", multisigAddress: null };
    expect(await editRights.canEdit(OTHER, wallet)).toBe(true);
    expect(reads).toEqual([]);
    expect(traces).toEqual([]);
    expect(await editRights.canEdit(MEMBER, wallet)).toBe(false);
  });

  it("a wallet row with a multisig it chose grants that Squad nothing", async () => {
    const { editRights } = rights();
    const forged: EditableTreasury = { address: OTHER, network: "mainnet", kind: "wallet", multisigAddress: MULTISIG };
    expect(await editRights.canEdit(MEMBER, forged)).toBe(false);
  });

  it("a vault watched as a plain wallet is traced to its multisig, so that Squad's members may edit it", async () => {
    const { editRights } = rights({ traceVault: async () => MULTISIG });
    const pasted: EditableTreasury = { address: VAULT, network: "mainnet", kind: "wallet", multisigAddress: null };
    expect(await editRights.canEdit(MEMBER, pasted)).toBe(true);
    expect(await editRights.canEdit(OTHER, pasted)).toBe(false);
  });

  it("a known public treasury links without a trace; lists skip the trace", async () => {
    const known = rights({ knownMultisig: (address) => (address === VAULT ? MULTISIG : null) });
    const pasted: EditableTreasury = { address: VAULT, network: "mainnet", kind: "wallet", multisigAddress: null };
    expect(await known.editRights.canEdit(MEMBER, pasted, { trace: false })).toBe(true);
    expect(known.traces).toEqual([]);

    const unknown = rights();
    expect(await unknown.editRights.canEdit(MEMBER, pasted, { trace: false })).toBe(false);
    expect(unknown.traces).toEqual([]);
  });

  it("a traced multisig that is not a real Squad (or does not derive) grants nothing", async () => {
    const { editRights } = rights({ traceVault: async () => FORGED });
    expect(await editRights.canEdit(MEMBER, { address: VAULT, network: "mainnet", kind: "wallet", multisigAddress: null })).toBe(false);
  });

  it("keeps a member list for 5 minutes, then reads the chain again", async () => {
    const { editRights, clock, reads } = rights();
    await editRights.canEdit(MEMBER, vaultTreasury);
    clock.now = MEMBERSHIP_TTL_MS - 1;
    await editRights.canEdit(OTHER, vaultTreasury);
    expect(reads).toHaveLength(1);
    clock.now = MEMBERSHIP_TTL_MS;
    await editRights.canEdit(MEMBER, vaultTreasury);
    expect(reads).toEqual(["mainnet:" + MULTISIG, "mainnet:" + MULTISIG]);
  });

  it("a failed read throws and is not kept: the next change reads again", async () => {
    let calls = 0;
    const { editRights } = rights({
      readMembers: async () => {
        calls += 1;
        if (calls === 1) throw new Error("429");
        return [MEMBER];
      },
    });
    await expect(editRights.canEdit(MEMBER, vaultTreasury)).rejects.toThrow();
    expect(await editRights.canEdit(MEMBER, vaultTreasury)).toBe(true);
  });

  it("reads once for changes at the same moment", async () => {
    const { editRights, reads } = rights();
    await Promise.all([editRights.canEdit(MEMBER, vaultTreasury), editRights.canEdit(OTHER, vaultTreasury)]);
    expect(reads).toHaveLength(1);
  });

  it("no multisig on chain: nobody may edit", async () => {
    const { editRights } = rights({ readMembers: async () => null });
    expect(await editRights.canEdit(MEMBER, vaultTreasury)).toBe(false);
  });
});
