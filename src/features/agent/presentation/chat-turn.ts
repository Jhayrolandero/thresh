import type { OnboardRules } from "@/features/rules/application/onboarding-rules";

import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { OnboardOutcome, OnboardStep } from "../domain/onboarding";
import type { SquadsOutcome } from "../domain/member-squads";
import type { ChatAccess, ChatVoteCard, OnboardUIMessage } from "./onboard-message";

export type TurnPhase = "running" | "done" | "error";

/** One exchange: what the user wrote and what Thresh did and said about it. */
export type ChatTurnState = {
  id: string;
  /** The user's message, as written. */
  text: string;
  /** The network of the Squad card this message came from; a retry sends it again. */
  network?: SolanaNetwork;
  steps: OnboardStep[];
  /** The answer as streamed so far (the last text part). */
  streamed: string;
  outcome: OnboardOutcome | null;
  /** Rule cards for the treasury found, when there is one. */
  rules: OnboardRules | null;
  /** Squads votes drafted (or found open) in this turn, shown as proposal cards. */
  votes?: ChatVoteCard[];
  /** find_my_squads: the wallet's Squads as cards, or "connect a wallet first". */
  squads?: SquadsOutcome;
  /** Whether this visitor may watch what the turn found; no part means no. */
  access?: ChatAccess;
  phase: TurnPhase;
  startedAt: number;
  finishedAt: number | null;
};

/**
 * The answer text to show. Once the outcome is in it is the final word (it can
 * differ from what streamed, e.g. when the checks added evidence the model did
 * not use); until then, what has streamed.
 */
export function answerOf(turn: Pick<ChatTurnState, "streamed" | "outcome">): string {
  const { outcome } = turn;
  return outcome?.result?.summary ?? outcome?.undecidedLine ?? outcome?.reply ?? turn.streamed;
}

/**
 * The conversation to send: every earlier message as plain text (a turn's
 * answer is what the user read), then the new one. Tool rows and outcomes stay
 * on the page; the server rebuilds what it needs from tools it runs itself.
 */
export function toRequestMessages(earlier: readonly ChatTurnState[], text: string): OnboardUIMessage[] {
  const messages: OnboardUIMessage[] = earlier.flatMap((turn): OnboardUIMessage[] => {
    const user: OnboardUIMessage = { id: `${turn.id}-user`, role: "user", parts: [{ type: "text", text: turn.text }] };
    const answer = turn.phase === "done" ? answerOf(turn) : "";
    return answer ? [user, { id: `${turn.id}-thresh`, role: "assistant", parts: [{ type: "text", text: answer }] }] : [user];
  });
  return [...messages, { id: "user-latest", role: "user", parts: [{ type: "text", text }] }];
}
