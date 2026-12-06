import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CardFrame, Details, Seats, amberNotice, toneNotice } from "@/features/vote-drafts/presentation/card-frame";
import { Modal, nextFocusIndex } from "@/features/vote-drafts/presentation/card-modal";
import type { CardState } from "@/features/vote-drafts/domain/vote-card";

const card = (props: Partial<Parameters<typeof CardFrame>[0]> & { state: CardState }) =>
  renderToStaticMarkup(
    createElement(CardFrame, { kicker: "PROPOSAL #5 · REAL MONEY", title: "Sell 0.0147 SOL for about 0.88 USDC", why: "Brings SOL back to 65% of the treasury. It is 84.6% now.", notice: null, details: createElement(Details, null, "x"), ...props }),
  );

describe("CardFrame (one card for every state)", () => {
  it("kicker and status pill on top, the swap as the title, one why line, then the footer and a closed Details", () => {
    const html = card({ state: "open", left: createElement(Seats, { seats: ["green", "empty"] }), right: createElement("button", null, "Approve") });
    expect(html).toContain("PROPOSAL #5 · REAL MONEY");
    expect(html).toContain("Voting open");
    expect(html).toContain("Sell 0.0147 SOL for about 0.88 USDC");
    expect(html).toContain("Brings SOL back to 65% of the treasury. It is 84.6% now.");
    expect(html).toContain("▸ Details (price time, links)");
    expect(html).not.toContain("Hide details");
  });

  it("no step line, no hint paragraph, no inner grey panel", () => {
    const html = card({ state: "ready" });
    expect(html).not.toMatch(/Step \d|step /i);
    expect(html).not.toContain("bg-raise");
    expect(html.match(/<span/g)?.length).toBeLessThan(10);
  });

  it("the pill is the state's word in its colour: red for Rejected, green for Done, grey for Suggested", () => {
    expect(card({ state: "rejected" })).toContain('style="border-color:#e5484d;color:#e5484d"');
    expect(card({ state: "done" })).toContain("Done");
    expect(card({ state: "done" })).toContain("#2fd27a");
    expect(card({ state: "suggested", kicker: "THRESH SUGGESTS" })).toContain("Suggested");
    expect(card({ state: "stale" })).toContain("Out of date");
  });

  it("a notice box only when there is one: amber for an older reading, red-orange for out of date", () => {
    expect(card({ state: "open" })).not.toContain("data-card-notice");
    const amber = card({ state: "open", notice: amberNotice("Made at 10:46 UTC, when SOL was 77.9%.") });
    expect(amber).toContain("data-card-notice");
    expect(amber).toContain("#e0b341");
    expect(card({ state: "stale", notice: toneNotice("The price moved, so this swap can't run any more. Nothing was traded.", "stale") })).toContain("#ff5a26");
  });

  it("the data hooks stay on the card", () => {
    const html = card({ state: "open", "data-vote-panel": "", "data-vote-status": "Active", titleHook: { "data-vote-effect": "" } });
    expect(html).toContain("data-vote-panel");
    expect(html).toContain('data-vote-status="Active"');
    expect(html).toContain("data-vote-effect");
    expect(html).toContain("data-proposal-state");
  });
});

describe("Modal", () => {
  it("is a dialog over the page with a title and a close button, drawn in place (no portal)", () => {
    const html = renderToStaticMarkup(createElement(Modal, { title: "Create proposal", busy: false, onClose: () => {} }, createElement("p", null, "inside")));
    expect(html).toContain("fixed inset-0");
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain(">Create proposal<");
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain("inside");
  });

  it("while a wallet is signing the close button is disabled", () => {
    expect(renderToStaticMarkup(createElement(Modal, { title: "t", busy: true, onClose: () => {} }, null))).toMatch(/<button[^>]*aria-label="Close"[^>]*disabled/);
  });
});

describe("nextFocusIndex (the focus trap)", () => {
  it("Tab wraps from the last control to the first, Shift+Tab from the first to the last", () => {
    expect(nextFocusIndex(3, 2, false)).toBe(0);
    expect(nextFocusIndex(3, 0, true)).toBe(2);
    expect(nextFocusIndex(3, 0, false)).toBe(1);
    expect(nextFocusIndex(3, 2, true)).toBe(1);
  });
  it("focus outside the modal comes back in; nothing to focus is -1", () => {
    expect(nextFocusIndex(3, -1, false)).toBe(0);
    expect(nextFocusIndex(3, -1, true)).toBe(2);
    expect(nextFocusIndex(0, -1, false)).toBe(-1);
  });
});
