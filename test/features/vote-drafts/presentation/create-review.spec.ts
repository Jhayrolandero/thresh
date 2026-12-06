import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { PreparedCreateView } from "@/features/vote-drafts/application/create-proposal";
import { CreateReview } from "@/features/vote-drafts/presentation/create-review";

const prepared = (simulation: PreparedCreateView["simulation"], over: Partial<PreparedCreateView> = {}): PreparedCreateView => ({
  transaction: "AAAA",
  transactionIndex: 7,
  summary: "Create proposal #7 on Squad DYyp…meL8 (mainnet)",
  does: "Swap inside the vault: sell 0.002294766 SOL for ~0.137372 USDC (at least 0.135999 USDC, Jupiter quote 2026-12-06 11:22 UTC).",
  swapText: "Sell 0.0147 SOL → about 0.88 USDC",
  costLamports: 7_325_280,
  threshold: 2,
  cost: "Creating this costs about 0.00732528 SOL from your wallet (a deposit Squads holds for the proposal, plus the network fee).",
  feePayer: "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F",
  simulation,
  bytes: 984,
  ...over,
});
const render = (p: PreparedCreateView) => renderToStaticMarkup(createElement(CreateReview, { prepared: p, signing: false, busy: false, onSign: () => {}, onClose: () => {} }));

describe("CreateReview (Create proposal, the modal before the wallet signs)", () => {
  it("is a modal titled Create proposal with the four rows of the design (SOL only, no peso figure), then Back and Sign with wallet", () => {
    const html = render(prepared({ ok: true, error: null, logs: [], unitsConsumed: 57_343 }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-label="Create proposal"');
    for (const label of ["The swap", "Price checked", "Money moves from", "You pay now"]) expect(html).toContain(label);
    expect(html).toContain("Sell 0.0147 SOL → about 0.88 USDC");
    expect(html).toContain("just now · would work");
    expect(html).toContain("the vault, after 2 approvals");
    expect(html).toContain("about 0.00732528 SOL");
    expect(html).not.toContain("₱");
    expect(html).toContain(">Back<");
    expect(html).toContain("data-create-sign");
    expect(html).toContain("Sign with wallet");
  });

  it("has no explanatory paragraph and no 'Review before signing' heading", () => {
    const html = render(prepared({ ok: true, error: null, logs: [], unitsConsumed: 57_343 }));
    expect(html).not.toContain("Review before signing");
    expect(html).not.toContain("<p");
  });

  it("a create that would fail gets no sign button, one plain sentence, and its error under Technical details", () => {
    const html = render(prepared({ ok: false, error: '{"InstructionError":[1,{"Custom":6005}]}', logs: ["Program log: x"], unitsConsumed: null }));
    expect(html).not.toContain("data-create-sign");
    expect(html).toContain("would fail if sent now");
    expect(html).toContain("just now · would fail");
    expect(html).toContain("Technical details");
    expect(html).toContain(">Close<");
  });
});
