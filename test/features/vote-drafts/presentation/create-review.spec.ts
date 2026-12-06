import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { PreparedCreateView } from "@/features/vote-drafts/application/create-proposal";
import { CreateReview } from "@/features/vote-drafts/presentation/create-review";

const prepared = (simulation: PreparedCreateView["simulation"]): PreparedCreateView => ({
  transaction: "AAAA",
  transactionIndex: 7,
  summary: "Create proposal #7 on Squad DYyp…meL8 (mainnet)",
  does: "Swap inside the vault: sell 0.002294766 SOL for ~0.137372 USDC (at least 0.135999 USDC, Jupiter quote 2026-12-06 11:22 UTC).",
  cost: "Creating this costs about 0.00732528 SOL from your wallet (a deposit Squads holds for the proposal, plus the network fee).",
  feePayer: "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F",
  simulation,
  bytes: 984,
});
const render = (p: PreparedCreateView) => renderToStaticMarkup(createElement(CreateReview, { prepared: p, signing: false, busy: false, onSign: () => {}, onClose: () => {} }));

describe("CreateReview (a member's create, before the wallet signs)", () => {
  it("says what the swap is and what creating it costs the member, from the measurement, then offers to sign", () => {
    const html = render(prepared({ ok: true, error: null, logs: [], unitsConsumed: 57_343 }));
    expect(html).toContain("Review before signing");
    expect(html).toContain("Create proposal #7 on Squad DYyp…meL8 (mainnet)");
    expect(html).toContain("Swap inside the vault: sell 0.002294766 SOL for ~0.137372 USDC");
    expect(html).toContain("Creating this costs about 0.00732528 SOL from your wallet (a deposit Squads holds for the proposal, plus the network fee).");
    expect(html).toContain("57,343 compute units");
    expect(html).toContain("data-create-sign");
  });

  it("a create that would fail gets no sign button", () => {
    const html = render(prepared({ ok: false, error: '{"InstructionError":[1,{"Custom":6005}]}', logs: ["Program log: x"], unitsConsumed: null }));
    expect(html).not.toContain("data-create-sign");
    expect(html).toContain("Technical details");
  });
});
