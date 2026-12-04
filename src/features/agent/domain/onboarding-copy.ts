import type { OnboardKind } from "./onboarding";
import { AGENT_NAME } from "./onboarding";

/** Shown when the model is down or slow: the checks ran on their own. */
export const OFFLINE_LINE = `${AGENT_NAME} is offline, here is what the checks found.`;

/** Shown when a check failed and the kind could not be decided. */
export const UNDECIDED_LINE = `${AGENT_NAME} couldn't finish the checks on this address. Try again in a moment.`;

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
  empty_account: `Nothing lives at this address on mainnet or devnet. Check it for typos.`,
};

export const DEVNET_HOLDINGS_LINE = "devnet: CoinGecko has no devnet wallet data";
