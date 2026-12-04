import { describe, expect, it } from "vitest";

import {
  SQUADS_FOUND_LINE,
  SQUADS_LOGIN_LINE,
  SQUADS_NONE_LINE,
  SQUADS_PARTIAL_NOTE,
  SQUADS_UNKNOWN_LINE,
  asksForOwnSquads,
  squadsReply,
  type ChatSquad,
} from "@/features/agent/domain/member-squads";
import { squadRole } from "@/features/treasury/domain/squad-role";

const squad: ChatSquad = {
  multisig: "DYypFPdvyQgYDhwxcm9ZSYjdWrBZi73CS3fWWfzxmeL8",
  vault: "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2",
  network: "mainnet",
  threshold: 2,
  voters: 3,
  role: "votes",
  label: null,
  watched: false,
  holdings: { status: "devnet" },
};

describe("squadsReply", () => {
  it("asks to connect when nobody is logged in", () => {
    expect(squadsReply({ status: "login_required" })).toBe(SQUADS_LOGIN_LINE);
  });

  it("never says 'no Squads' on a partial read", () => {
    expect(squadsReply({ status: "found", wallet: "w", complete: true, squads: [] })).toBe(SQUADS_NONE_LINE);
    expect(squadsReply({ status: "found", wallet: "w", complete: false, squads: [] })).toBe(SQUADS_UNKNOWN_LINE);
    expect(squadsReply({ status: "found", wallet: "w", complete: true, squads: [squad] })).toBe(SQUADS_FOUND_LINE);
    expect(squadsReply({ status: "found", wallet: "w", complete: false, squads: [squad] })).toBe(`${SQUADS_FOUND_LINE} ${SQUADS_PARTIAL_NOTE}`);
  });
});

describe("asksForOwnSquads (offline fallback only)", () => {
  it("spots a request for the user's own Squads", () => {
    for (const text of ["find my squads", "show our multisigs", "which treasuries are my treasuries?"]) expect(asksForOwnSquads(text)).toBe(true);
    for (const text of ["what is a Squads multisig?", "find squads", "asdsada"]) expect(asksForOwnSquads(text)).toBe(false);
  });
});

describe("squadRole", () => {
  it("reads the member's permission bits", () => {
    expect(squadRole(7)).toBe("votes");
    expect(squadRole(2)).toBe("votes");
    expect(squadRole(1)).toBe("proposes only");
    expect(squadRole(4)).toBe("executes only");
    expect(squadRole(0)).toBe("no permissions");
  });
});
