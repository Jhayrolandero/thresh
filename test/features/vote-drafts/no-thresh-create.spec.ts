import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Brief, 2026-12-06: no code path creates an on-chain proposal with Thresh's own wallet; every proposal is created by a
 * member through the Create proposal modal. Thresh's secret keys are read in one place (draft-env.ts, only to know which
 * wallets are Thresh's); nothing builds a Keypair from them, signs, or sends with them.
 */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const files = sources("src").map((path) => ({ path, text: readFileSync(path, "utf8") }));
const using = (pattern: RegExp) => files.filter((f) => pattern.test(f.text)).map((f) => f.path);

describe("Thresh creates nothing on chain", () => {
  it("has no sender, and no way to turn a Thresh secret into a signing key", () => {
    expect(using(/createDraftSender|DraftSender|proposerKeypair|Keypair\.fromSecretKey|Keypair\.fromSeed/)).toEqual([]);
  });

  it("reads Thresh's secret keys only in draft-env.ts", () => {
    expect(using(/readProposerSecret\(/).filter((p) => !p.endsWith("draft-env.ts"))).toEqual([]);
  });

  it("has no transaction builder that a Thresh key could sign (only a member's create)", () => {
    expect(using(/buildDraftTransaction|buildBufferedDraft|simulateDraft/)).toEqual([]);
  });

  it("drafting does not take a sender or a balance check", () => {
    const draftVote = files.find((f) => f.path.endsWith("vote-drafts/application/draft-vote.ts"))!.text;
    expect(draftVote).not.toMatch(/deps\.sender|sender\??:|MIN_MAINNET_PROPOSER_LAMPORTS|low_balance|\.reserve\(/);
  });
});
