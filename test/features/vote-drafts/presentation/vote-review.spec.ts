import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { PreparedVote } from "@/features/vote-drafts/application/vote-on-draft";
import { STALE_ROUTE_LINE, WOULD_FAIL_LINE } from "@/features/vote-drafts/domain/review-plan";
import { Review } from "@/features/vote-drafts/presentation/vote-review";

const RAW_ERROR = '{"InstructionError":[1,{"Custom":3005}]}';
const FEE_PAYER = "EyCaVTrqM7H93RazvTFj8CKyWMQcar2MpM4DNNkzsS1q";

const prepared = (action: PreparedVote["action"], simulation: PreparedVote["simulation"]): PreparedVote => ({
  action,
  transaction: "AAAA",
  summary: `${action} proposal #3 of Squad 3dnr…LTzc on mainnet`,
  feePayer: FEE_PAYER,
  simulation,
});
const failed = { ok: false as const, error: RAW_ERROR, logs: ["Program log: AnchorError ... bin_array AccountNotEnoughKeys"], unitsConsumed: null };
const passed = { ok: true as const, error: null, logs: [], unitsConsumed: 31_204 };

/** React escapes the apostrophe in markup. */
const esc = (text: string) => text.replaceAll("'", "&#x27;");

const render = (p: PreparedVote, over: { isSwap?: boolean; cancelAllowed?: boolean } = {}) =>
  renderToStaticMarkup(createElement(Review, { prepared: p, isSwap: true, cancelAllowed: true, signing: false, busy: false, onSign: () => {}, onCancelProposal: () => {}, onClose: () => {}, ...over }));

describe("Review (the step before the wallet signs)", () => {
  it("a stale swap route: one plain sentence, no Sign with wallet, Cancel this proposal, raw error only under collapsed Technical details", () => {
    const html = render(prepared("execute", failed));
    expect(html).toContain(esc(STALE_ROUTE_LINE));
    expect(html).not.toContain("data-vote-sign");
    expect(html).not.toContain("Sign with wallet");
    expect(html).toContain("Cancel this proposal");
    expect(html).toContain(">Close<");
    const [outside, details] = html.split("<details");
    expect(outside).not.toContain(RAW_ERROR.slice(0, 20));
    expect(details).toContain("Technical details");
    expect(details).toContain("3005");
    expect(details).toContain("AccountNotEnoughKeys");
    expect(html).not.toMatch(/<details[^>]* open/);
  });

  it("any other failure leads with the plain would-fail line (no stale-route text)", () => {
    const html = render(prepared("execute", failed), { isSwap: false });
    expect(html).toContain(esc(WOULD_FAIL_LINE));
    expect(html).not.toContain("out of date");
    expect(render(prepared("approve", failed))).toContain(esc(WOULD_FAIL_LINE));
  });

  it("Cancel this proposal only when this member may cancel; otherwise just Close", () => {
    const html = render(prepared("execute", failed), { cancelAllowed: false });
    expect(html).not.toContain("Cancel this proposal");
    expect(html).toContain(">Close<");
    expect(html).not.toContain("data-vote-sign");
    // The cancel's own failed simulation doesn't offer to cancel again.
    expect(render(prepared("cancel", failed))).not.toContain("data-vote-cancel-proposal");
  });

  it("a simulation that passes: a modal titled with the action, its three rows, Back and Sign with wallet, and no details or lead sentence", () => {
    const html = render(prepared("execute", passed));
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Run the swap"');
    for (const label of ["What it does", "Simulated now", "Fee payer"]) expect(html).toContain(label);
    expect(html).toContain("data-vote-sign");
    expect(html).toContain("Sign with wallet");
    expect(html).toContain(">Back<");
    expect(html).not.toContain("<details");
    expect(html).not.toContain("data-vote-lead");
    expect(html).toContain("31,204 compute units");
  });
});
