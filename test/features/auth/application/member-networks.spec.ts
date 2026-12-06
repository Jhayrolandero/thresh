import { describe, expect, it, vi } from "vitest";

import { memberNetworks } from "@/features/auth/application/member-networks";
import type { EditableTreasury } from "@/features/auth/domain/edit-rights";

const ADDRESS = "VaultAddr1111111111111111111111111111111111";
const row = (network: "mainnet" | "devnet"): EditableTreasury => ({ address: ADDRESS, network, kind: "squads_vault", multisigAddress: "Multisig" });

describe("memberNetworks", () => {
  it("is empty for a logged-out visitor and runs no check", async () => {
    const canEdit = vi.fn(async () => true);
    expect(await memberNetworks(null, ADDRESS, [row("mainnet")], canEdit)).toEqual({});
    expect(canEdit).not.toHaveBeenCalled();
  });

  it("answers per network with the edit-rights check", async () => {
    const canEdit = vi.fn(async (_wallet: string, t: EditableTreasury) => t.network === "mainnet");
    expect(await memberNetworks("wallet", ADDRESS, [row("mainnet"), row("devnet")], canEdit)).toEqual({ mainnet: true, devnet: false });
  });

  it("reads a network with no stored row as a plain wallet at that address", async () => {
    const canEdit = vi.fn(async () => false);
    await memberNetworks("wallet", ADDRESS, [row("mainnet")], canEdit);
    expect(canEdit).toHaveBeenCalledWith("wallet", { address: ADDRESS, network: "devnet", kind: "wallet", multisigAddress: null });
  });
});
