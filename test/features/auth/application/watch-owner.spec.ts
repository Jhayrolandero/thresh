import { describe, expect, it } from "vitest";

import { findVaultLink, type VaultLinkDeps } from "@/features/auth/application/vault-link";
import { watchOwner } from "@/features/auth/application/watch-owner";
import { deriveSquadsVault, squadsVaultIndex } from "@/features/treasury/data/solana/squads";

// Real derivations: the Pyth ops multisig and its vault 0 (mainnet).
const PYTH_MULTISIG = "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW";
const PYTH_VAULT = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const JITO_MULTISIG = "AzYzZ7zjV6xGz1hnREFUA98f6LoTYzpDtYq8m8iGdP65";
const WALLET = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";

/** The verifier over a fake chain: these multisigs are real Squads; a trace returns `traced`; reads can fail. */
function link(chain: { squads?: string[]; traced?: string | null; failReads?: boolean; failTrace?: boolean } = {}) {
  const asked: string[] = [];
  const deps: VaultLinkDeps = {
    vaultIndexOf: squadsVaultIndex,
    isSquad: async (_network, multisig) => {
      asked.push(multisig);
      if (chain.failReads) throw new Error("429");
      return (chain.squads ?? [PYTH_MULTISIG]).includes(multisig);
    },
    trace: async () => {
      if (chain.failTrace) throw new Error("429");
      return chain.traced ?? null;
    },
  };
  return { asked, run: (address: string) => (candidates: (string | null)[]) => findVaultLink(deps, { network: "mainnet", address, candidates, trace: true }) };
}

describe("watchOwner (how a watched treasury is saved)", () => {
  it("a plain wallet is saved with no multisig, whatever the page claims", async () => {
    const { run, asked } = link({ squads: [PYTH_MULTISIG, JITO_MULTISIG] });
    // A wallet owner claiming Pyth's Squad: the derivation fails before any chain read.
    expect(await watchOwner(run(WALLET), { address: WALLET, claim: PYTH_MULTISIG, existing: null, vaultIndexOf: squadsVaultIndex })).toEqual({ kind: "wallet", multisigAddress: null });
    expect(asked).toEqual([]);
  });

  it("a Squads vault is linked only after the derivation and the on-chain check", async () => {
    expect(deriveSquadsVault(PYTH_MULTISIG)).toBe(PYTH_VAULT);
    const real = link();
    expect(await watchOwner(real.run(PYTH_VAULT), { address: PYTH_VAULT, claim: PYTH_MULTISIG, existing: null, vaultIndexOf: squadsVaultIndex })).toEqual({ kind: "squads_vault", multisigAddress: PYTH_MULTISIG });
    expect(real.asked).toEqual([PYTH_MULTISIG]);

    // The derivation holds but the account is not a Squads multisig on chain: not linked.
    const fake = link({ squads: [] });
    expect(await watchOwner(fake.run(PYTH_VAULT), { address: PYTH_VAULT, claim: PYTH_MULTISIG, existing: null, vaultIndexOf: squadsVaultIndex })).toEqual({ kind: "wallet", multisigAddress: null });
  });

  it("with no claim, a vault is traced through its transactions and the result checked the same way", async () => {
    const { run } = link({ traced: PYTH_MULTISIG });
    expect(await watchOwner(run(PYTH_VAULT), { address: PYTH_VAULT, claim: null, existing: null, vaultIndexOf: squadsVaultIndex })).toEqual({ kind: "squads_vault", multisigAddress: PYTH_MULTISIG });
    const wrong = link({ traced: JITO_MULTISIG, squads: [JITO_MULTISIG] });
    expect(await watchOwner(wrong.run(PYTH_VAULT), { address: PYTH_VAULT, claim: null, existing: null, vaultIndexOf: squadsVaultIndex })).toEqual({ kind: "wallet", multisigAddress: null });
  });

  it("re-watching clears a stored link that does not derive, and one the chain disproves", async () => {
    const forged = link({ squads: [PYTH_MULTISIG] });
    expect(await watchOwner(forged.run(WALLET), { address: WALLET, claim: null, existing: { multisigAddress: PYTH_MULTISIG }, vaultIndexOf: squadsVaultIndex })).toEqual({ kind: "wallet", multisigAddress: null });
    const gone = link({ squads: [] });
    expect(await watchOwner(gone.run(PYTH_VAULT), { address: PYTH_VAULT, claim: null, existing: { multisigAddress: PYTH_MULTISIG }, vaultIndexOf: squadsVaultIndex })).toEqual({ kind: "wallet", multisigAddress: null });
  });

  it("when the chain can't be read, a stored link that derives is kept and a page's claim is not taken", async () => {
    const down = link({ failReads: true, failTrace: true });
    expect(await watchOwner(down.run(PYTH_VAULT), { address: PYTH_VAULT, claim: null, existing: { multisigAddress: PYTH_MULTISIG }, vaultIndexOf: squadsVaultIndex })).toEqual({ kind: "squads_vault", multisigAddress: PYTH_MULTISIG });
    expect(await watchOwner(down.run(PYTH_VAULT), { address: PYTH_VAULT, claim: PYTH_MULTISIG, existing: null, vaultIndexOf: squadsVaultIndex })).toEqual({ kind: "wallet", multisigAddress: null });
  });
});

describe("findVaultLink", () => {
  it("says 'couldn't read' (throws) instead of 'not linked' when a read failed and nothing was found", async () => {
    const { run } = link({ failReads: true });
    await expect(run(PYTH_VAULT)([PYTH_MULTISIG])).rejects.toThrow();
  });
});
