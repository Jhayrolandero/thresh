import type { UIMessage } from "ai";

import type { OnboardRules } from "@/features/rules/application/onboarding-rules";
import type { VoteDraft } from "@/features/vote-drafts/domain/vote-draft";

import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { SquadsOutcome } from "../domain/member-squads";
import type { OnboardOutcome, OnboardStep } from "../domain/onboarding";

/**
 * What a turn streams: a "step" data part per tool call (same id = update),
 * the answer as text parts (one per model call; the last is the answer), and
 * one "outcome", then, when there is a treasury to watch, its rule cards.
 */
export type OnboardDataParts = {
  step: OnboardStep;
  outcome: OnboardOutcome;
  rules: OnboardRules;
  /** Squads votes drafted (or found open) this turn. */
  votes: ChatVoteCard[];
  /** Treasuries renamed this turn: the page refreshes its sidebar and header. */
  renamed: { label: string; networks: SolanaNetwork[] }[];
  /** find_my_squads: the logged-in wallet's Squads as cards, or "connect a wallet first". */
  squads: SquadsOutcome;
  /** Whether this visitor may watch the treasury the turn found (a member of its Squad, or the wallet itself). */
  access: ChatAccess;
};

/**
 * What this visitor may do with what the turn found. Watching is open to anyone (user, 2026-12-05);
 * adding the suggested rules needs a member wallet. multisigAddress: the Squad the treasury links to
 * (checked on chain), sent back with Watch so it is saved as that Squad's vault.
 */
export type ChatAccess = { canWatch: boolean; canAddRules: boolean; loggedIn: boolean; multisigAddress: string | null };

export type ChatVoteCard = { status: "drafted" | "already_open"; draft: VoteDraft };

export type OnboardUIMessage = UIMessage<never, OnboardDataParts>;

export const ONBOARD_API_PATH = "/api/onboard";
