import { describe, expect, it } from "vitest";

import { MEMBERSHIP_TTL_MS, createEditRights } from "@/features/auth/application/edit-rights";
import { editingMultisig, type EditableTreasury } from "@/features/auth/domain/edit-rights";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

const MEMBER = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const OTHER = "7mhcgF1DVsj5iv4CxZDgp51H6MBBwqamsH1KnqXhSRc5";
const MULTISIG = "DYypFPdvyQgYDhwxcm9ZSYjdWrBZi73CS3fWWfzxmeL8";
const VAULT = "vault-of-DYyp";
const deriveVault = (multisig: string) => `vault-of-${multisig.slice(0, 4)}`;

const vaultTreasury: EditableTreasury = { address: VAULT, network: "mainnet", kind: "squads_vault", multisigAddress: MULTISIG };

function rights(read: (network: SolanaNetwork, multisig: string) => Promise<string[] | null>) {
  const clock = { now: 0 };
  const reads: string[] = [];
  const editRights = createEditRights({
    readMembers: (network, multisig) => {
      reads.push(`${network}:${multisig}`);
      return read(network, multisig);
    },
    deriveVault,
    now: () => clock.now,
  });
  return { editRights, clock, reads };
}

describe("editingMultisig", () => {
  it("a vault is edited through its multisig only when it derives from it", () => {
    expect(editingMultisig(vaultTreasury, deriveVault)).toBe(MULTISIG);
    expect(editingMultisig({ ...vaultTreasury, address: "someone-elses-vault" }, deriveVault)).toBeNull();
    expect(editingMultisig({ ...vaultTreasury, multisigAddress: null }, deriveVault)).toBeNull();
    expect(editingMultisig({ address: MULTISIG, network: "devnet", kind: "squads_multisig", multisigAddress: null }, deriveVault)).toBe(MULTISIG);
    expect(editingMultisig({ address: MEMBER, network: "mainnet", kind: "wallet", multisigAddress: null }, deriveVault)).toBeNull();
  });
});

describe("createEditRights", () => {
  it("a member of the Squad may edit its vault; anyone else and nobody may not", async () => {
    const { editRights } = rights(async () => [MEMBER]);
    expect(await editRights.canEdit(MEMBER, vaultTreasury)).toBe(true);
    expect(await editRights.canEdit(OTHER, vaultTreasury)).toBe(false);
    expect(await editRights.canEdit(null, vaultTreasury)).toBe(false);
  });

  it("a plain wallet treasury: only the wallet itself, with no chain read", async () => {
    const { editRights, reads } = rights(async () => [MEMBER]);
    const wallet: EditableTreasury = { address: MEMBER, network: "mainnet", kind: "wallet", multisigAddress: null };
    expect(await editRights.canEdit(MEMBER, wallet)).toBe(true);
    expect(await editRights.canEdit(OTHER, wallet)).toBe(false);
    expect(reads).toEqual([]);
  });

  it("keeps a member list for 5 minutes, then reads the chain again", async () => {
    const { editRights, clock, reads } = rights(async () => [MEMBER]);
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
    const { editRights } = rights(async () => {
      calls += 1;
      if (calls === 1) throw new Error("429");
      return [MEMBER];
    });
    await expect(editRights.canEdit(MEMBER, vaultTreasury)).rejects.toThrow("429");
    expect(await editRights.canEdit(MEMBER, vaultTreasury)).toBe(true);
  });

  it("reads once for changes at the same moment", async () => {
    const { editRights, reads } = rights(async () => [MEMBER]);
    await Promise.all([editRights.canEdit(MEMBER, vaultTreasury), editRights.canEdit(OTHER, vaultTreasury)]);
    expect(reads).toHaveLength(1);
  });

  it("no multisig on chain: nobody may edit", async () => {
    const { editRights } = rights(async () => null);
    expect(await editRights.canEdit(MEMBER, vaultTreasury)).toBe(false);
  });
});
