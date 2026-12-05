import type { Classification, UndecidedReason } from "./classify-onboarding";
import type { OnboardKind } from "./onboarding";
import { AGENT_NAME } from "./onboarding";

/** Shown when the model is down or slow: the checks ran on their own. */
export const OFFLINE_LINE = `${AGENT_NAME} is offline, here is what the checks found.`;

/** Shown when a check failed and the kind could not be decided. */
export const UNDECIDED_LINE = `${AGENT_NAME} couldn't finish the checks on this address. Try again in a moment.`;

/** Mainnet answered "no account" but devnet could not be asked: not proof that nothing is there. */
export const UNDECIDED_DEVNET_LINE = `Nothing is on mainnet at this address, and ${AGENT_NAME} couldn't reach devnet to check there. Try again in a moment.`;

export const UNDECIDED_LINES: Record<UndecidedReason, string> = {
  devnet_unreachable: UNDECIDED_DEVNET_LINE,
  unreachable: UNDECIDED_LINE,
};

/** An address with no account on mainnet or devnet (user decision, 2026-12-04). */
export const EMPTY_ACCOUNT_LINE = "This address has no SOL and no history yet, so there's nothing to watch. If you just created it, send it some SOL first.";

/** The pasted address is Thresh's own proposer key (user decision, 2026-12-04). */
export const THRESH_WALLET_LINE = "That's Thresh's own wallet (it pays fees for drafting votes), not a treasury.";

/**
 * One line per kind, built from the checks alone: used when the model is
 * offline or answered with no text. Says only what the kind proves.
 */
export const KIND_LINES: Record<OnboardKind, string> = {
  not_an_address: `${AGENT_NAME} couldn't find a Solana address in that. Paste a wallet or Squads address, or an app.squads.so link.`,
  wallet: `This is a wallet. ${AGENT_NAME} can watch it.`,
  squads_multisig: `This is a Squads multisig. ${AGENT_NAME} will watch its vault, where the money sits.`,
  token_mint: `This is a token mint, not a treasury. Paste the wallet or Squads vault that holds the money.`,
  program: `This is a program, not a treasury. Paste the wallet or Squads vault that holds the money.`,
  other_account: `This account belongs to a program and is not a wallet. Paste the wallet or Squads vault that holds the money.`,
  empty_account: EMPTY_ACCOUNT_LINE,
  thresh_wallet: THRESH_WALLET_LINE,
};

/** Kinds whose answer is this exact sentence: the model's own wording is never used for them. */
export const PINNED_KINDS: ReadonlySet<OnboardKind> = new Set<OnboardKind>(["empty_account", "thresh_wallet"]);

/** Shown in place of a chat answer when the model is down or slow and no address was involved. */
export const CHAT_OFFLINE_LINE = `${AGENT_NAME} is offline right now, try again in a moment.`;

/** A turn failed outright (the stream broke): nothing was checked or answered. */
export const CHAT_ERROR_LINE = `${AGENT_NAME} couldn't answer that. Try again in a moment.`;

/** The model answered with no text at all. */
export const CHAT_EMPTY_LINE = `${AGENT_NAME} had nothing to add. Try rephrasing, or paste an address to check.`;

/**
 * What Thresh says when the user states a rule with an address: the rule shows
 * as a card to tick. The prompt pins this sentence and the eval checks for it:
 * a rule is offered, never claimed as saved.
 */
export const RULE_NOTED_LINE = "Tick the rules you want below; nothing is saved until you start watching.";

export const DEVNET_HOLDINGS_LINE = "devnet: CoinGecko has no devnet wallet data";

export const DEVNET_TRANSFERS_LINE = "devnet: CoinGecko has no devnet transfer data";

export const DEVNET_LIQUIDITY_LINE = "devnet: CoinGecko has no devnet pool data";

/** How a devnet treasury's prices and news are labelled: CoinGecko is asked about the mainnet coin (brief, "Networks"). */
export const DEVNET_MARKET_LABEL = "devnet, valued at mainnet prices";

/**
 * The summary built from the checks alone: used when the model is offline,
 * wrote nothing, or answered before the checks had to add evidence.
 */
export function summarizeResult(classification: Classification): string {
  const line = KIND_LINES[classification.kind];
  const exists = classification.kind !== "not_an_address" && !PINNED_KINDS.has(classification.kind);
  return exists && classification.network === "devnet" ? `${line} It lives on devnet.` : line;
}
