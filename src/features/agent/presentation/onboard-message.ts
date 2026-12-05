import type { UIMessage } from "ai";

import type { CompileResult } from "@/features/rules/application/compile-rule";
import type { OnboardRules } from "@/features/rules/application/onboarding-rules";

import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { SquadsOutcome } from "../domain/member-squads";
import type { ChatVoteCard } from "../domain/side-chat";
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
  /** The side chat's /rule: the rules compile_rule turned the message's words into, each a preview with an Add rule button (or why it can't be checked). */
  compiled: CompileResult[];
  /** The side chat, logged in: this turn could not be saved (the panel shows SAVE_FAILED_LINE). */
  unsaved: { saved: false };
  /** The side chat, logged in: the id of the question this turn saved (what a regenerate of its answer names). */
  saved: { questionId: string };
};

/**
 * What this visitor may do with what the turn found. Watching is open to anyone (user, 2026-12-05);
 * adding the suggested rules needs a member wallet. multisigAddress: the Squad the treasury links to
 * (checked on chain), sent back with Watch so it is saved as that Squad's vault.
 */
export type ChatAccess = { canWatch: boolean; canAddRules: boolean; loggedIn: boolean; multisigAddress: string | null };

export type { ChatVoteCard };

export type OnboardUIMessage = UIMessage<never, OnboardDataParts>;

export const ONBOARD_API_PATH = "/api/onboard";
