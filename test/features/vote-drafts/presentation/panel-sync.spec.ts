import { describe, expect, it } from "vitest";

import { syncPanel } from "@/features/vote-drafts/presentation/panel-sync";

const as = (wallet: string | null) => ({ vote: { wallet } });

describe("syncPanel", () => {
  it("changes nothing when neither the props nor the session changed", () => {
    const initial = as("A");
    expect(syncPanel({ initial, session: 0 }, { initial, session: 0 }, initial)).toBeNull();
  });

  it("drops what is shown, its prepared transaction and reads again after a header login or logout", () => {
    const initial = as("A");
    expect(syncPanel({ initial, session: 0 }, { initial, session: 1 }, initial)).toEqual({ state: null, refetch: true, resetStep: true });
    // The card has no server props: it reads again too.
    expect(syncPanel({ initial: undefined, session: 3 }, { initial: undefined, session: 4 }, as(null))).toEqual({ state: null, refetch: true, resetStep: true });
  });

  it("takes refreshed server props and keeps the last result when the wallet is the same", () => {
    const next = as("A");
    expect(syncPanel({ initial: as("A"), session: 1 }, { initial: next, session: 1 }, as("A"))).toEqual({ state: next, refetch: false, resetStep: false });
  });

  it("clears the prepared transaction when refreshed props are for another wallet", () => {
    const next = as("B");
    expect(syncPanel({ initial: as("A"), session: 1 }, { initial: next, session: 1 }, as("A"))).toEqual({ state: next, refetch: false, resetStep: true });
    expect(syncPanel({ initial: as(null), session: 1 }, { initial: next, session: 1 }, null)).toEqual({ state: next, refetch: false, resetStep: true });
  });
});
