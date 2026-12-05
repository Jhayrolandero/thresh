import { describe, expect, it } from "vitest";

import { alertCountsView, draftView, eventView, failedPostView, userView, watchRowView } from "@/features/ops/application/admin-views";
import { NEW_WINDOW_MS, type TelegramStatus } from "@/features/watch/domain/alert";

const NOW = Date.UTC(2026, 11, 5, 12);
const ago = (minutes: number) => new Date(NOW - minutes * 60_000);
const PYTH = { label: "Pyth ops", address: "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2" };
const JITO = { label: null, address: "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc" };
const MAYA = "H4kPmaya111111111111111111111111111111v9Xe";

describe("admin views", () => {
  it("a feed row: ago, who, the sentence and the treasury", () => {
    expect(eventView({ id: "1", wallet: MAYA, telegramUserId: null, action: "rule_add", detail: "Max 40% in one coin", createdAt: ago(4), treasury: PYTH }, NOW)).toEqual({
      id: "1",
      ago: "4 min ago",
      actor: "H4kP…v9Xe",
      line: "added a rule: Max 40% in one coin",
      treasury: "Pyth ops",
    });
    expect(eventView({ id: "2", wallet: null, telegramUserId: 7, action: "login", detail: null, createdAt: ago(0), treasury: null }, NOW)).toMatchObject({ actor: "Telegram 7", treasury: "—" });
  });

  it("a user row: the edited count with the newest treasury, and 0 when none", () => {
    const base = { wallet: MAYA, firstSeenAt: new Date(Date.UTC(2026, 9, 12)), lastSeenAt: ago(2), loginCount: 41, rulesAdded: 5, telegramGroups: 2, lastActions: [] };
    expect(userView({ ...base, treasuriesEdited: { count: 3, latest: JITO } }, NOW)).toMatchObject({ firstSeen: "12 Oct 2026", lastSeen: "2 min ago", logins: 41, edited: "3 · Treasury 3dnr…LTzc" });
    expect(userView({ ...base, treasuriesEdited: { count: 0, latest: null } }, NOW).edited).toBe("0");
  });

  it("a watch row says Never when the loop has not checked it, and carries the lease state", () => {
    const row = { treasuryId: "t", address: JITO.address, network: "devnet" as const, label: null, lastTickAt: null, lastError: null, leaseUntil: ago(10) };
    expect(watchRowView(row, NOW)).toMatchObject({ name: "Treasury 3dnr…LTzc", lastCheck: "Never", lease: "stuck" });
    expect(watchRowView({ ...row, lastTickAt: ago(3), lastError: "Timed out after 30s", leaseUntil: null }, NOW)).toMatchObject({ lastCheck: "3 min ago", lastError: "Timed out after 30s", lease: "free" });
  });

  it("alert counts add the three failed tries together", () => {
    const counts = new Map<TelegramStatus, number>([["pending", 4], ["failed_1", 1], ["failed_2", 1], ["failed_3", 1], ["posted", 212], ["not_linked", 1]]);
    expect(alertCountsView(counts)).toEqual({ pending: 4, failed: 3, posted: 212, notLinked: 1 });
    expect(alertCountsView(new Map())).toEqual({ pending: 0, failed: 0, posted: 0, notLinked: 0 });
  });

  it("a failed post: kind and title, tries, and a Retry only when it can be retried", () => {
    const row = { id: "a", treasury: PYTH, kind: "payment_out", title: "48,000 USDC", status: "failed_3" as const, createdAt: ago(60), linked: true };
    expect(failedPostView(row, NOW)).toEqual({ id: "a", treasury: "Pyth ops", alert: "Payment out · 48,000 USDC", tries: "3 of 3", age: "1 h ago", canRetry: true, note: null });
    expect(failedPostView({ ...row, createdAt: new Date(NOW - NEW_WINDOW_MS - 1) }, NOW)).toMatchObject({ canRetry: false, note: "Older than a day" });
    expect(failedPostView({ ...row, status: "failed_1" }, NOW)).toMatchObject({ tries: "1 of 3", canRetry: false, note: null });
  });

  it("a draft with no rule (it was deleted) shows a dash", () => {
    expect(draftView({ treasury: JITO, network: "mainnet", ruleText: null, createdAt: ago(1440), status: "failed" }, NOW)).toEqual({ treasury: "Treasury 3dnr…LTzc", network: "mainnet", rule: "—", age: "1 d ago", status: "failed" });
  });
});
