import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ checkEditRights: vi.fn(), recordAfterResponse: vi.fn(), draftVoteForRule: vi.fn() }));

vi.mock("@/features/auth/application/server-auth", () => ({ checkEditRights: mocks.checkEditRights }));
vi.mock("@/features/ops/application/server-activity", () => ({ recordAfterResponse: mocks.recordAfterResponse }));
vi.mock("@/features/vote-drafts/application/server-vote-drafts", () => ({ draftVoteForRule: mocks.draftVoteForRule }));

import { draftVoteAction } from "@/features/vote-drafts/presentation/actions";

const VAULT = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const RULE_ID = "11111111-1111-4111-8111-111111111111";
const WALLET = "H4kPmaya111111111111111111111111111111v9Xe";
const input = { address: VAULT, network: "mainnet", ruleId: RULE_ID } as const;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.checkEditRights.mockResolvedValue({ ok: true, wallet: WALLET });
  mocks.draftVoteForRule.mockResolvedValue({ status: "suggested", suggestion: { suggestionId: "s2", path: "/t/V/votes/s2" } });
});

/**
 * The vote panel's "Make a fresh one" button calls this action: the one the Rules tab uses, whose rights check the chat's
 * draft tool shares. It only ever makes a suggestion (nothing on chain): the panel opens its page with the Create proposal modal.
 */
describe("Make a fresh one (the vote panel's button)", () => {
  it("is the existing draft action, with the vault, network and rule of the cancelled proposal", () => {
    const panel = readFileSync("src/features/vote-drafts/presentation/vote-panel.tsx", "utf8");
    expect(panel).toMatch(/import \{ draftVoteAction \} from "\.\/actions"/);
    expect(panel).toMatch(/draftVoteAction\(\{ address: vault, network, ruleId \}\)/);
    expect(panel).toMatch(/vote\.redraft/);
  });

  it("sends the member to the suggestion with the Create proposal modal open, never straight to a proposal", () => {
    const panel = readFileSync("src/features/vote-drafts/presentation/vote-panel.tsx", "utf8");
    expect(panel).toMatch(/router\.push\(withCreateOpen\(outcome\.suggestion\.path\)\)/);
    const board = readFileSync("src/features/rules/presentation/rules-board.tsx", "utf8");
    expect(board).toMatch(/setLocal\(\{ suggestion: outcome\.suggestion, [^}]*openCreate: true/);
    const route = readFileSync("src/features/vote-drafts/presentation/vote-route.tsx", "utf8");
    expect(route).toMatch(/openCreate=\{openCreate\}/);
  });

  it("a logged-in member wallet gets a suggestion (nothing on chain), through draftVoteForRule", async () => {
    expect(await draftVoteAction(input)).toEqual({ ok: true, data: { status: "suggested", suggestion: { suggestionId: "s2", path: "/t/V/votes/s2" } } });
    expect(mocks.recordAfterResponse).not.toHaveBeenCalled();
    expect(mocks.draftVoteForRule).toHaveBeenCalledWith({ address: VAULT, network: "mainnet", ruleId: RULE_ID }, RULE_ID);
  });

  it("anyone else is refused with the usual reason, and nothing is suggested", async () => {
    mocks.checkEditRights.mockResolvedValue({ ok: false, error: "Log in with a member wallet to change this treasury." });
    expect(await draftVoteAction(input)).toEqual({ ok: false, error: "Log in with a member wallet to change this treasury." });
    expect(mocks.draftVoteForRule).not.toHaveBeenCalled();
  });

  it("a rule that isn't broken any more comes back refused with its reason", async () => {
    mocks.draftVoteForRule.mockResolvedValue({ status: "refused", reason: "Not broken now." });
    expect(await draftVoteAction(input)).toEqual({ ok: true, data: { status: "refused", reason: "Not broken now." } });
  });
});
