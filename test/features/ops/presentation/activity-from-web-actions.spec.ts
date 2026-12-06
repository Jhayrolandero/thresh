import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkEditRights: vi.fn(),
  readServerSession: vi.fn(),
  ensureServerOwner: vi.fn(),
  recordWatcher: vi.fn(),
  resolveWatchOwner: vi.fn(),
  recordAfterResponse: vi.fn(),
  startWatching: vi.fn(),
  addRule: vi.fn(),
  setRuleEnabled: vi.fn(),
  deleteRule: vi.fn(),
  renameServerTreasury: vi.fn(),
  draftVoteForRule: vi.fn(),
  issueServerLinkCode: vi.fn(),
  unlinkServerTreasury: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/features/auth/application/server-auth", () => ({
  checkEditRights: mocks.checkEditRights,
  readServerSession: mocks.readServerSession,
  ensureServerOwner: mocks.ensureServerOwner,
  resolveWatchOwner: mocks.resolveWatchOwner,
}));
vi.mock("@/features/ops/application/server-activity", () => ({ recordAfterResponse: mocks.recordAfterResponse }));
vi.mock("@/features/rules/application/manage-rules", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/rules/application/manage-rules")>()),
  startWatching: mocks.startWatching,
  addRule: mocks.addRule,
  setRuleEnabled: mocks.setRuleEnabled,
  deleteRule: mocks.deleteRule,
}));
vi.mock("@/features/rules/application/server-rules", () => ({ compileRuleFor: vi.fn(), recordWatcher: mocks.recordWatcher, ruleRepositories: () => ({}), ruleGuardDeps: () => ({}) }));
vi.mock("@/features/treasury/application/server-treasuries", () => ({ renameServerTreasury: mocks.renameServerTreasury }));
vi.mock("@/features/vote-drafts/application/server-vote-drafts", () => ({ draftVoteForRule: mocks.draftVoteForRule }));
vi.mock("@/features/telegram/application/server-telegram", () => ({ issueServerLinkCode: mocks.issueServerLinkCode, unlinkServerTreasury: mocks.unlinkServerTreasury }));

import { createActivityRecorder, createAfterResponseRecorder } from "@/features/ops/application/record-activity";
import { addRuleAction, deleteRuleAction, setRuleEnabledAction, startWatchingAction } from "@/features/rules/presentation/actions";
import { issueLinkCodeAction, unlinkTelegramAction } from "@/features/telegram/presentation/actions";
import { renameTreasuryAction } from "@/features/treasury/presentation/rename-action";
import { draftVoteAction } from "@/features/vote-drafts/presentation/actions";

const WALLET = "H4kPmaya111111111111111111111111111111v9Xe";
const VAULT = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const RULE_ID = "11111111-1111-4111-8111-111111111111";
const target = { address: VAULT, network: "devnet" } as const;
/** The treasury an event names: only its address and network matter, whatever else the action's input carried. */
const onTreasury = expect.objectContaining(target);
const RULE = { id: RULE_ID, text: "Keep at least 30% in stablecoins", enabled: true };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.checkEditRights.mockResolvedValue({ ok: true, wallet: WALLET });
  mocks.readServerSession.mockResolvedValue({ wallet: WALLET, walletName: null, expiresAt: Date.now() + 60_000 });
  mocks.resolveWatchOwner.mockResolvedValue({ kind: "squads_vault", multisigAddress: null });
  mocks.recordAfterResponse.mockReturnValue(undefined);
  mocks.ensureServerOwner.mockResolvedValue({ kind: "wallet", id: WALLET });
  mocks.recordWatcher.mockResolvedValue(undefined);
  mocks.startWatching.mockResolvedValue({ treasury: { id: "treasury-1" }, added: [{ text: "Keep 20% in stables" }, { text: "Max 40% in one coin" }] });
  mocks.addRule.mockResolvedValue(RULE);
  mocks.setRuleEnabled.mockResolvedValue(RULE);
  mocks.deleteRule.mockResolvedValue(undefined);
  mocks.renameServerTreasury.mockResolvedValue("Pyth ops");
  mocks.draftVoteForRule.mockResolvedValue({ status: "suggested", suggestion: {} });
  mocks.issueServerLinkCode.mockResolvedValue({ code: "ABCD-0123", deepLink: "x", command: "y", expiresInMs: 600000 });
  mocks.unlinkServerTreasury.mockResolvedValue(true);
});

describe("web actions note what they did, with the session wallet", () => {
  it("Start watching: one batch with the watch event and one rule_add per rule that was saved", async () => {
    const result = await startWatchingAction({ ...target, kind: "squads_vault", multisigAddress: null, rules: [] });
    expect(result.ok).toBe(true);
    expect(mocks.recordAfterResponse).toHaveBeenCalledTimes(1); // one write for the watch and its rules
    expect(mocks.recordAfterResponse.mock.calls[0][0]).toMatchObject([
      { action: "watch", wallet: WALLET, treasury: onTreasury },
      { action: "rule_add", wallet: WALLET, treasury: onTreasury, detail: "Keep 20% in stables" },
      { action: "rule_add", wallet: WALLET, treasury: onTreasury, detail: "Max 40% in one coin" },
    ]);
  });

  it("Start watching records the visitor as a watcher of the shared treasury row (a guest when nobody is logged in)", async () => {
    await startWatchingAction({ ...target, kind: "squads_vault", multisigAddress: null, rules: [] });
    expect(mocks.recordWatcher).toHaveBeenCalledWith("treasury-1", { kind: "wallet", id: WALLET });
    mocks.ensureServerOwner.mockResolvedValue({ kind: "guest", id: "AAAAAAAAAAAAAAAAAAAAAA" });
    await startWatchingAction({ ...target, kind: "squads_vault", multisigAddress: null, rules: [] });
    expect(mocks.recordWatcher).toHaveBeenLastCalledWith("treasury-1", { kind: "guest", id: "AAAAAAAAAAAAAAAAAAAAAA" });
  });

  it("Start watching with no way to make a guest (no SESSION_SECRET) still watches, with no watcher row", async () => {
    mocks.ensureServerOwner.mockResolvedValue(null);
    expect((await startWatchingAction({ ...target, kind: "squads_vault", multisigAddress: null, rules: [] })).ok).toBe(true);
    expect(mocks.recordWatcher).not.toHaveBeenCalled();
  });

  it("Start watching that cannot record the watcher says it could not save (trying again is safe)", async () => {
    mocks.recordWatcher.mockRejectedValue(new Error("db down"));
    expect(await startWatchingAction({ ...target, kind: "squads_vault", multisigAddress: null, rules: [] })).toMatchObject({ ok: false });
  });

  it("Start watching logged out (watching is open to anyone) names nobody and records nothing", async () => {
    mocks.readServerSession.mockResolvedValue(null);
    expect((await startWatchingAction({ ...target, kind: "squads_vault", multisigAddress: null, rules: [] })).ok).toBe(true);
    expect(mocks.recordAfterResponse).not.toHaveBeenCalled();
  });

  it("Add a rule, Pause, Resume, Delete", async () => {
    await addRuleAction({ ...target, text: RULE.text, check: {} });
    await setRuleEnabledAction({ ...target, id: RULE_ID, enabled: false });
    await setRuleEnabledAction({ ...target, id: RULE_ID, enabled: true });
    await deleteRuleAction({ ...target, id: RULE_ID });
    expect(mocks.recordAfterResponse.mock.calls.map(([e]) => [e.action, e.wallet, e.detail ?? null])).toEqual([
      ["rule_add", WALLET, RULE.text],
      ["rule_pause", WALLET, RULE.text],
      ["rule_resume", WALLET, RULE.text],
      ["rule_delete", WALLET, null],
    ]);
    expect(mocks.recordAfterResponse.mock.calls.every(([e]) => e.treasury === undefined ? false : e.treasury.address === VAULT)).toBe(true);
  });

  it("Rename notes the new name", async () => {
    await renameTreasuryAction({ ...target, label: "Pyth ops" });
    expect(mocks.recordAfterResponse).toHaveBeenCalledWith({ action: "rename", wallet: WALLET, treasury: onTreasury, detail: "Pyth ops" });
  });

  it("Draft a vote notes nothing: a suggestion, an open vote or a refusal puts nothing on chain", async () => {
    mocks.draftVoteForRule.mockResolvedValueOnce({ status: "suggested", suggestion: {} });
    await draftVoteAction({ ...target, ruleId: RULE_ID });
    mocks.draftVoteForRule.mockResolvedValueOnce({ status: "already_open", draft: {} });
    await draftVoteAction({ ...target, ruleId: RULE_ID });
    mocks.draftVoteForRule.mockResolvedValueOnce({ status: "refused", reason: "not broken" });
    await draftVoteAction({ ...target, ruleId: RULE_ID });
    expect(mocks.recordAfterResponse).not.toHaveBeenCalled();
  });

  it("Unlink notes the session wallet, and only when a group was really unlinked", async () => {
    await unlinkTelegramAction(target);
    expect(mocks.recordAfterResponse).toHaveBeenCalledWith({ action: "telegram_unlink", wallet: WALLET, treasury: onTreasury });
    mocks.recordAfterResponse.mockClear();
    mocks.unlinkServerTreasury.mockResolvedValueOnce(false);
    await unlinkTelegramAction(target);
    expect(mocks.recordAfterResponse).not.toHaveBeenCalled();
  });

  it("the link code is issued for the session wallet, so the bot can name it when the group links", async () => {
    await issueLinkCodeAction(target);
    expect(mocks.issueServerLinkCode).toHaveBeenCalledWith(target, WALLET);
  });
});

describe("a change that is refused or failed is not noted", () => {
  it("a non-member's attempt and a failed save record nothing", async () => {
    mocks.checkEditRights.mockResolvedValue({ ok: false, error: "Log in with a member wallet to change this treasury." });
    await addRuleAction({ ...target, text: RULE.text, check: {} });
    await renameTreasuryAction({ ...target, label: "x" });
    await draftVoteAction({ ...target, ruleId: RULE_ID });
    await unlinkTelegramAction(target);
    mocks.checkEditRights.mockResolvedValue({ ok: true, wallet: WALLET });
    mocks.addRule.mockRejectedValue(new Error("db down"));
    mocks.renameServerTreasury.mockRejectedValue(new Error("db down"));
    await addRuleAction({ ...target, text: RULE.text, check: {} });
    await renameTreasuryAction({ ...target, label: "x" });
    expect(mocks.recordAfterResponse).not.toHaveBeenCalled();
  });
});

describe("the activity log never fails or delays the action", () => {
  /** The real scheduling (after the response) over a given store, with after() collecting the queued writes. */
  function useStore(write: () => Promise<void>) {
    const insert = vi.fn(write);
    const log = vi.fn();
    const queued: (() => Promise<void>)[] = [];
    const record = createActivityRecorder({ store: { insert }, now: Date.now, log, timeoutMs: 20 });
    mocks.recordAfterResponse.mockImplementation(createAfterResponseRecorder({ record, after: (work) => void queued.push(work) }));
    return { log, queued, insert };
  }

  it("with a store that throws, the actions still succeed and nothing leaks into the log", async () => {
    const { log, queued } = useStore(() => Promise.reject(new Error("postgres://user:hunter2@host")));
    expect(await addRuleAction({ ...target, text: RULE.text, check: {} })).toEqual({ ok: true, data: null });
    expect(await renameTreasuryAction({ ...target, label: "Pyth ops" })).toEqual({ ok: true, label: "Pyth ops" });
    expect(await draftVoteAction({ ...target, ruleId: RULE_ID })).toMatchObject({ ok: true });
    expect(await unlinkTelegramAction(target)).toEqual({ ok: true, data: null });
    await Promise.all(queued.map((work) => work()));
    // A draft is only a suggestion (nothing on chain), so it notes nothing: three actions are logged, not four.
    expect(log).toHaveBeenCalledTimes(3);
    expect(log.mock.calls.join(" ")).not.toContain("hunter2");
  });

  it("with a database that hangs, the result comes back at once: the write waits for after() and is cut off at its deadline", async () => {
    const { log, queued, insert } = useStore(() => new Promise<void>(() => undefined));
    const started = Date.now();
    const results = [
      await startWatchingAction({ ...target, kind: "squads_vault", multisigAddress: null, rules: [] }),
      await addRuleAction({ ...target, text: RULE.text, check: {} }),
      await renameTreasuryAction({ ...target, label: "Pyth ops" }),
    ];
    expect(results.every((r) => r.ok)).toBe(true);
    expect(Date.now() - started).toBeLessThan(500);
    expect(queued).toHaveLength(3); // scheduled, not yet run
    expect(insert).not.toHaveBeenCalled(); // the database was not touched before the response
    expect(log).not.toHaveBeenCalled();
    await Promise.all(queued.map((work) => work())); // what after() does once the response is sent
    expect(insert).toHaveBeenCalledTimes(3);
    expect(log).toHaveBeenCalledTimes(3); // each gave up at its own deadline
  });
});
