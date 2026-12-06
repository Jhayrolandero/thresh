import { formatPct } from "@/features/rules/domain/format";
import type { ShareLimit } from "@/features/rules/domain/share-limit";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { formatSol } from "./draft-size";
import type { ProposalStatus } from "./vote-draft";
import type { VoteAction, VoteRights } from "./vote-rights";

/**
 * Vote flow polish (2026-12-06): one card for every state of a vote Thresh suggests or drafts, in the words members
 * use. Squads' own status names (Active, Approved, Executed ...) stay in data attributes and Details, never on the card.
 */
export type CardState = "suggested" | "open" | "ready" | "stale" | "done" | "rejected" | "cancelled" | "unknown";
export type Tone = "muted" | "orange" | "green" | "red" | "stale";

/** The status pill: the word and its colour. */
export const STATE_PILL: Record<CardState, { word: string; tone: Tone }> = {
  suggested: { word: "Suggested", tone: "muted" },
  open: { word: "Voting open", tone: "orange" },
  ready: { word: "Ready to run", tone: "green" },
  stale: { word: "Out of date", tone: "stale" },
  done: { word: "Done", tone: "green" },
  rejected: { word: "Rejected", tone: "red" },
  cancelled: { word: "Cancelled", tone: "muted" },
  unknown: { word: "Unknown", tone: "muted" },
};

/**
 * Where the card is. "stale" is an approved swap whose execute failed its simulation (found when someone tries to
 * run it, as before): Squads still calls it Approved. Draft and Active are both open; Approved and Executing are ready.
 */
export function cardStateOf(status: ProposalStatus | null, stale: boolean): CardState {
  switch (status) {
    case "Draft":
    case "Active":
      return "open";
    case "Approved":
    case "Executing":
      return stale ? "stale" : "ready";
    case "Executed":
      return "done";
    case "Rejected":
      return "rejected";
    case "Cancelled":
      return "cancelled";
    default:
      return "unknown";
  }
}

/** "THRESH SUGGESTS", "PROPOSAL #5 · REAL MONEY" (live mainnet), "PROPOSAL #5 · DONE". */
export function kickerOf(input: { state: CardState; network: SolanaNetwork; transactionIndex: number | null }): string {
  if (input.state === "suggested") return "THRESH SUGGESTS";
  const head = `PROPOSAL #${input.transactionIndex ?? "?"}`;
  switch (input.state) {
    case "done":
    case "rejected":
    case "cancelled":
      return `${head} · ${STATE_PILL[input.state].word.toUpperCase()}`;
    default:
      return `${head} · ${input.network === "mainnet" ? "REAL MONEY" : input.network.toUpperCase()}`;
  }
}

/** The title: the swap in words, from the draft's own amounts ("0.0147 SOL", "0.88 USDC"). */
export const swapTitle = (swap: { sell: string; receive: string }) => `Sell ${swap.sell} for about ${swap.receive}`;

export const BUTTON_LABEL = { approve: "Approve", reject: "Reject", execute: "Run the swap", cancel: "Cancel this proposal", fresh: "Make a fresh one", create: "Create proposal" } as const;
export type CardButtonId = keyof typeof BUTTON_LABEL;
export type CardButton = { id: CardButtonId; label: string; primary: boolean };

const button = (id: CardButtonId, primary: boolean, label: string = BUTTON_LABEL[id]): CardButton => ({ id, label, primary });

/**
 * The buttons this viewer can use right now, in order (secondary first, primary last): nothing disabled, nothing
 * with a reason. Logged out or not a member: none. A vote the viewer already cast hides Approve and Reject.
 * On an approved proposal, cancel is by permission: any member who may cancel sees a secondary "Cancel this proposal"
 * next to "Run the swap" (primary, only for members who may execute), so a stale proposal can be cancelled by members who
 * never pressed Run (Squads needs a threshold of cancels). Once a run failed its simulation the card is out of date and
 * Cancel is the primary. "Make a fresh one" is for members, on a cancelled or rejected one that is its rule's latest. Pure.
 */
export function cardButtons(input: {
  state: CardState;
  /** The vote is a swap (its memo names one): "Run the swap"; any other vote says "Run it". */
  isSwap: boolean;
  /** null for a suggestion (nothing on chain to vote on). */
  rights: VoteRights | null;
  /** The viewer may create the suggested proposal. */
  mayCreate: boolean;
  voted: "approved" | "rejected" | null;
  member: boolean;
  /** The rule's latest proposal ended without running and nothing newer was made. */
  redraft: boolean;
}): CardButton[] {
  const { state, rights } = input;
  const can = (action: VoteAction) => rights?.[action].allowed === true;
  switch (state) {
    case "suggested":
      return input.mayCreate ? [button("create", true)] : [];
    case "open":
      if (input.voted) return [];
      return [...(can("reject") ? [button("reject", false)] : []), ...(can("approve") ? [button("approve", true)] : [])];
    case "ready":
      return [...(can("cancel") ? [button("cancel", false)] : []), ...(can("execute") ? [button("execute", true, input.isSwap ? BUTTON_LABEL.execute : "Run it")] : [])];
    case "stale":
      return can("cancel") ? [button("cancel", true)] : [];
    case "rejected":
    case "cancelled":
      return input.member && input.redraft ? [button("fresh", true)] : [];
    default:
      return [];
  }
}

export type VotesSummary = { seats: ("green" | "red" | "empty")[]; line: string; note: string | null };

/** Never more bars than this: a Squad with a large threshold still fits one row. The counts in the text are never capped. */
const MAX_SEATS = 12;

/**
 * Squads v4 rejection cutoff: a proposal is rejected once its rejections reach voters - threshold + 1, because the
 * threshold can no longer be met. Wording only: the on-chain status stays the source of truth for the card's state.
 */
export const rejectionsToReject = (voters: number, threshold: number): number => voters - threshold + 1;

/**
 * The footer's votes. Bars: one per member who can vote, green for each approval, then red for each rejection, then
 * grey for those who haven't voted (cancelled votes are not drawn). Text while open: "2 approved · 1 rejected · needs 2
 * to pass" (the rejected part only when there is one); ready and done: "2 approved" (plus the rejected part); rejected:
 * "1 rejected". The viewer's own line stays on an open vote. Suggested, cancelled and unknown show none. Pure.
 */
export function votesSummary(input: {
  state: CardState;
  approved: number;
  rejected: number;
  threshold: number | null;
  /** Members with Vote permission; null when the member list wasn't read (the bars then follow the threshold). */
  voters: number | null;
  voted: "approved" | "rejected" | null;
}): VotesSummary | null {
  const { state, approved, rejected, threshold, voters, voted } = input;
  if (state === "suggested" || state === "cancelled" || state === "unknown") return null;
  const total = Math.min(Math.max(voters ?? threshold ?? 0, approved + rejected), MAX_SEATS);
  const green = Math.min(approved, total);
  const red = Math.min(rejected, total - green);
  const seats = Array.from({ length: total }, (_, i): "green" | "red" | "empty" => (i < green ? "green" : i < green + red ? "red" : "empty"));
  if (state === "rejected") return { seats, line: `${rejected} rejected`, note: null };
  const rejectedPart = rejected > 0 ? ` · ${rejected} rejected` : "";
  if (state === "open") {
    const note = voted === "approved" ? `You approved · waiting for ${Math.max((threshold ?? approved + 1) - approved, 1)} more` : voted === "rejected" ? "You rejected" : null;
    return { seats, line: `${approved} approved${rejectedPart} · needs ${threshold ?? "?"} to pass`, note };
  }
  return { seats, line: `${approved} approved${rejectedPart}`, note: null };
}

/** The reading of a share rule as the rules write it: "SOL 77.9%". Anything else (a dollar level, "1 in 24h") is not one. */
export type Reading = { asset: string; pct: number };

export function parseReading(text: string | null | undefined): Reading | null {
  const match = text ? /^([A-Za-z0-9_-]+) (\d+(?:\.\d+)?)%$/.exec(text.trim()) : null;
  return match ? { asset: match[1], pct: Number(match[2]) } : null;
}

/**
 * The rule's words and the reading that broke it, as Thresh writes them into every vote's memo
 * ("Thresh draft: <rule> broke: <reading>. Sells ..."): the card's only record of the reading for a vote that has
 * no stored suggestion. null for a memo that isn't Thresh's. The reading is text; parseReading says whether it counts.
 */
export function readingFromMemo(memo: string | null): { ruleText: string; now: string } | null {
  const match = memo ? /^Thresh draft: (.+?) broke: (.+?)(?=\. |$)/.exec(memo) : null;
  return match ? { ruleText: match[1], now: match[2] } : null;
}

/** The reading may move this much (percentage points) before the card says the swap is sized for an older reading. */
export const OLDER_READING_POINTS = 3;

/** "10:46" from unix milliseconds, in UTC. */
const utcTime = (ms: number) => new Date(ms).toISOString().slice(11, 16);

/**
 * The amber notice on an open vote or a suggestion whose rule has moved on: "Made at 10:46 UTC, when SOL was 77.9%.
 * It is 84.6% now, so this swap may be too small (or too large) to fix the rule." Only when both readings are
 * percentages of the same asset and differ by more than 3 points; null otherwise (nothing stored, nothing to say).
 */
export function olderReadingNotice(input: { then: string | null; now: string | null; madeAtMs: number | null }): string | null {
  const then = parseReading(input.then);
  const now = parseReading(input.now);
  if (!then || !now || input.madeAtMs === null || then.asset.toLowerCase() !== now.asset.toLowerCase()) return null;
  if (Math.abs(now.pct - then.pct) <= OLDER_READING_POINTS) return null;
  return `Made at ${utcTime(input.madeAtMs)} UTC, when ${then.asset} was ${formatPct(then.pct)}. It is ${formatPct(now.pct)} now, so this swap may be too small (or too large) to fix the rule.`;
}

const trimEnd = (text: string) => text.replace(/[.\s]+$/, "");

/**
 * The one line saying why. A share rule read live (the Rules tab): "Brings SOL back to 65% of the treasury. It is
 * 84.6% now." Any other rule read live: "<rule text>. It reads <now> now." Without a live reading (the vote page):
 * "<rule text>. It read <then> when this was made." null when nothing is known of the rule. Pure.
 */
export function whyLine(input: { ruleText: string | null; share: ShareLimit | null; now: string | null; then: string | null }): string | null {
  const { ruleText, share, now, then } = input;
  if (!ruleText) return null;
  const reading = parseReading(now);
  if (now && share && reading) return `Brings ${reading.asset} back to ${formatPct(share.limitPct)} of the treasury. It is ${formatPct(reading.pct)} now.`;
  if (now) return `${trimEnd(ruleText)}. It reads ${now} now.`;
  return then ? `${trimEnd(ruleText)}. It read ${then} when this was made.` : `${trimEnd(ruleText)}.`;
}

/** Whether the squad refunds the rent of closed proposals (its rentCollector, as Squads calls it); unknown when the squad wasn't read. */
export type DepositRefunds = "on" | "off" | "unknown";
export const refundsOf = (rentCollector: string | null | undefined): DepositRefunds => (rentCollector === undefined ? "unknown" : rentCollector === null ? "off" : "on");

export const REFUNDS_OFF_LINE = "Deposit refunds are off for this squad";
export const TURN_ON_REFUNDS = "Turn on in Squads ↗";

/**
 * The refunds line on a finished card (done, cancelled, rejected) when the squad has refunds off. When they are on, nothing:
 * "Send deposit to vault" is a later task and no dead button is drawn. Pure.
 */
export function refundsLine(state: CardState, refunds: DepositRefunds): string | null {
  return (state === "done" || state === "cancelled" || state === "rejected") && refunds === "off" ? REFUNDS_OFF_LINE : null;
}

/** One row of a modal: a label, its value, and a colour when it is a check result. */
export type ModalRow = { label: string; value: string; tone?: "green" | "red" };

/** The title of the modal that reviews an action before the wallet signs it (the action, in the card's words). */
export const REVIEW_TITLE: Record<VoteAction, string> = { approve: "Approve", reject: "Reject", execute: "Run the swap", cancel: "Cancel this proposal" };

/** "what it does / simulated now / fee payer" for approve, reject, run and cancel. */
export function reviewRows(input: { summary: string; simulationOk: boolean; unitsConsumed: number | null; feePayer: string }): ModalRow[] {
  const units = input.simulationOk && input.unitsConsumed !== null ? ` · ${input.unitsConsumed.toLocaleString("en-US")} compute units` : "";
  return [
    { label: "What it does", value: input.summary },
    { label: "Simulated now", value: input.simulationOk ? `works${units}` : "failed", tone: input.simulationOk ? "green" : "red" },
    { label: "Fee payer", value: input.feePayer },
  ];
}

/** The four rows of Create proposal: the swap, the price check, where the money moves from, what the member pays now (SOL only). */
export function createRows(input: { swap: string; simulationOk: boolean; threshold: number | null; costLamports: number | null }): ModalRow[] {
  const after = input.threshold === null ? "the vault, after the members approve" : `the vault, after ${input.threshold} approval${input.threshold === 1 ? "" : "s"}`;
  return [
    { label: "The swap", value: input.swap },
    { label: "Price checked", value: input.simulationOk ? "just now · would work" : "just now · would fail", tone: input.simulationOk ? "green" : "red" },
    { label: "Money moves from", value: after },
    { label: "You pay now", value: input.costLamports === null ? "not measured" : `about ${formatSol(input.costLamports)}` },
  ];
}
