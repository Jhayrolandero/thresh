import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import type { SquadRole } from "@/features/treasury/domain/squad-role";

import { AGENT_NAME } from "./onboarding";

/** One Squad the logged-in wallet is a member of, as its card shows it. */
export type ChatSquad = {
  multisig: string;
  /** Vault 0: what is watched, and where the money sits. */
  vault: string;
  network: SolanaNetwork;
  threshold: number;
  /** Members who can vote: the "of N". */
  voters: number;
  role: SquadRole;
  /** The watched treasury's name, when it is already watched. */
  label: string | null;
  watched: boolean;
  /** The vault's value and coin count from CoinGecko (mainnet); devnet has no CoinGecko data. */
  holdings: { status: "ok"; valueUsd: number; coinCount: number } | { status: "devnet" } | { status: "failed" };
};

/**
 * Which card: a Squad address can exist on both networks, so a card is its network and multisig
 * together. "Check this Squad" sends this pair, never the address alone.
 */
export type SquadPick = { network: SolanaNetwork; multisig: string };

export function squadKey(squad: SquadPick): string {
  return `${squad.network}:${squad.multisig}`;
}

/** The card a key names, or the first card when none does (nothing picked yet). */
export function pickedSquad<T extends SquadPick>(squads: readonly T[], key: string | null): T | null {
  return squads.find((s) => squadKey(s) === key) ?? squads[0] ?? null;
}

/** What find_my_squads found: nobody logged in, or the Squads (complete false: some reads failed, so some may be missing). */
export type SquadsOutcome = { status: "login_required" } | { status: "found"; wallet: string; complete: boolean; squads: ChatSquad[] };

export const SQUADS_LOGIN_LINE = `Connect a wallet first, then ${AGENT_NAME} can find the Squads it's a member of.`;
/** The canvas's line above the cards (Main-squads). */
export const SQUADS_FOUND_LINE = "Your wallet is a member of these Squads. Which one should I watch?";
export const SQUADS_PARTIAL_NOTE = "Some lookups failed, so this list may be incomplete.";
export const SQUADS_NONE_LINE = "I found no Squads that list your wallet among their first 10 members, on mainnet or devnet.";
/** Nothing found, but not every read worked: never "no Squads" on a partial read (brief). */
export const SQUADS_UNKNOWN_LINE = "I couldn't read every Squad on chain, so I can't tell yet which ones your wallet is in. Try again in a moment.";

/** The answer under a find_my_squads turn: decided by the result, never by the model. */
export function squadsReply(outcome: SquadsOutcome): string {
  if (outcome.status === "login_required") return SQUADS_LOGIN_LINE;
  if (outcome.squads.length === 0) return outcome.complete ? SQUADS_NONE_LINE : SQUADS_UNKNOWN_LINE;
  return outcome.complete ? SQUADS_FOUND_LINE : `${SQUADS_FOUND_LINE} ${SQUADS_PARTIAL_NOTE}`;
}

/**
 * A message that asks for the user's own Squads: only used when the model is offline, so the
 * checks can still answer it. The model decides otherwise.
 */
export function asksForOwnSquads(text: string): boolean {
  return /\b(my|our)\s+(squads?|multisigs?|multi-sigs?|treasur(y|ies))\b/i.test(text);
}
