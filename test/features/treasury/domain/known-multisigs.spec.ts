import { describe, expect, it } from "vitest";

import { deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import { JITO_VAULT, PUBLIC_TREASURIES, PYTH_OPS_VAULT, knownMultisigOf } from "@/features/treasury/domain/public-treasuries";

describe("known public treasuries' multisigs", () => {
  it("each vault is vault 0 of the multisig listed for it", () => {
    for (const t of PUBLIC_TREASURIES) expect(deriveSquadsVault(t.multisig)).toBe(t.address);
  });

  it("looks the multisig up by vault", () => {
    expect(knownMultisigOf(PYTH_OPS_VAULT)).toBe("F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW");
    expect(knownMultisigOf(JITO_VAULT)).toBe("AzYzZ7zjV6xGz1hnREFUA98f6LoTYzpDtYq8m8iGdP65");
    expect(knownMultisigOf("EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F")).toBeNull();
  });
});
