import { describe, expect, it, vi } from "vitest";

import { LABEL_RULE_TEXT, LabelInputError, backfillKnownLabels, knownLabelUpdates, renameTreasury, renameWatchedAt } from "@/features/treasury/application/rename-treasury";
import { JITO_VAULT, PYTH_OPS_VAULT } from "@/features/treasury/domain/public-treasuries";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

const OTHER = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const row = (address: string, label: string | null, network: "mainnet" | "devnet" = "mainnet"): WatchedTreasury => ({
  id: `${network}:${address}:${label}`,
  address,
  network,
  kind: "wallet",
  multisigAddress: null,
  label,
  createdAt: new Date(0),
});

describe("renameTreasury", () => {
  it("saves the trimmed name", async () => {
    const setLabel = vi.fn(async (address: string, network: "mainnet" | "devnet", label: string) => row(address, label, network));
    const saved = await renameTreasury({ treasuries: { setLabel } }, { address: OTHER, network: "devnet" }, "  Ops Squad ");
    expect(setLabel).toHaveBeenCalledWith(OTHER, "devnet", "Ops Squad");
    expect(saved.label).toBe("Ops Squad");
  });

  it("refuses a name outside 1 to 60 characters without touching the database", async () => {
    const setLabel = vi.fn();
    for (const bad of ["", "   ", "x".repeat(61), 7]) {
      await expect(renameTreasury({ treasuries: { setLabel } }, { address: OTHER, network: "mainnet" }, bad)).rejects.toThrow(LABEL_RULE_TEXT);
    }
    expect(setLabel).not.toHaveBeenCalled();
  });

  it("says so when the treasury is not watched", async () => {
    const setLabel = vi.fn(async () => null);
    await expect(renameTreasury({ treasuries: { setLabel } }, { address: OTHER, network: "mainnet" }, "Ops")).rejects.toBeInstanceOf(LabelInputError);
  });
});

describe("renameWatchedAt (the chat)", () => {
  it("renames every network the address is watched on", async () => {
    const watched = [row(OTHER, "a", "mainnet"), row(OTHER, "b", "devnet")];
    const setLabel = vi.fn(async () => null);
    const out = await renameWatchedAt({ treasuries: { listWatchedAt: async () => watched, setLabel } }, OTHER, "Ops Squad");
    expect(out).toEqual({ status: "renamed", label: "Ops Squad", networks: ["mainnet", "devnet"] });
    expect(setLabel).toHaveBeenCalledTimes(2);
  });

  it("renames nothing, and creates nothing, for an address that is not watched", async () => {
    const setLabel = vi.fn();
    const out = await renameWatchedAt({ treasuries: { listWatchedAt: async () => [], setLabel } }, OTHER, "Ops");
    expect(out).toEqual({ status: "not_watched" });
    expect(setLabel).not.toHaveBeenCalled();
  });

  it("refuses a bad name before reading", async () => {
    const listWatchedAt = vi.fn();
    await expect(renameWatchedAt({ treasuries: { listWatchedAt, setLabel: vi.fn() } }, OTHER, "x".repeat(61))).rejects.toThrow(LABEL_RULE_TEXT);
    expect(listWatchedAt).not.toHaveBeenCalled();
  });
});

describe("backfill of known names", () => {
  const rows = [
    row(PYTH_OPS_VAULT, "Treasury GAdn…bJA2"),
    row(JITO_VAULT, null),
    row(PYTH_OPS_VAULT, "Treasury GAdn…bJA2", "devnet"),
    row(PYTH_OPS_VAULT, "Our ops wallet", "devnet"),
    row(OTHER, "Treasury 3dnr…LTzc"),
  ];

  it("picks rows that are still generic and match a known treasury, never a renamed or unknown one", () => {
    expect(knownLabelUpdates(rows).map((u) => [u.row.id, u.label])).toEqual([
      [`mainnet:${PYTH_OPS_VAULT}:Treasury GAdn…bJA2`, "Pyth operations"],
      [`mainnet:${JITO_VAULT}:null`, "Jito Foundation"],
      [`devnet:${PYTH_OPS_VAULT}:Treasury GAdn…bJA2`, "Pyth operations"],
    ]);
  });

  it("is idempotent: the second run writes nothing", async () => {
    const setLabel = vi.fn(async () => null);
    const first = await backfillKnownLabels({ treasuries: { setLabel } }, rows);
    expect(setLabel).toHaveBeenCalledTimes(3);
    expect(first.map((r) => r.label)).toEqual(["Pyth operations", "Jito Foundation", "Pyth operations", "Our ops wallet", "Treasury 3dnr…LTzc"]);
    setLabel.mockClear();
    await backfillKnownLabels({ treasuries: { setLabel } }, first);
    expect(setLabel).not.toHaveBeenCalled();
  });
});
