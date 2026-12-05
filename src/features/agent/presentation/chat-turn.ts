import type { CompileResult } from "@/features/rules/application/compile-rule";
import type { OnboardRules } from "@/features/rules/application/onboarding-rules";

import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { isRetryableOutcome, type OnboardOutcome, type OnboardStep } from "../domain/onboarding";
import type { SquadsOutcome } from "../domain/member-squads";
import type { Mention, SavedTurn } from "../domain/side-chat";
import type { ChatAccess, ChatVoteCard, OnboardUIMessage } from "./onboard-message";

export type TurnPhase = "running" | "done" | "error";

/** One exchange: what the user wrote and what Thresh did and said about it. */
export type ChatTurnState = {
  id: string;
  /** The user's message, as written. */
  text: string;
  /** The network of the Squad card this message came from; a retry sends it again. */
  network?: SolanaNetwork;
  /** What the message mentions (side chat): sent again with a Retry. Lost on reload (the tokens stay in the text). */
  mentions?: Mention[];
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
  /** The side chat's /rule: the rules the message's words compiled into, to preview and add. */
  compiled?: CompileResult[];
  /** Whether this visitor may watch what the turn found; no part means no. */
  access?: ChatAccess;
  phase: TurnPhase;
  /** A saved question that never got its answer (the page was closed or reloaded mid-turn): shown as an error with Retry. */
  interrupted?: boolean;
  /** The id this turn's question was saved under (side chat, logged in); a regenerate names it. Absent when nothing was saved. */
  questionId?: string;
  /** Logged in, but this turn could not be saved: the panel says so (the answer itself is fine). */
  unsaved?: boolean;
  startedAt: number;
  finishedAt: number | null;
};

/**
 * How a turn ended, for a queued note: it goes out only after a good answer. An offline or undecided outcome is "done" on
 * the page (it shows its answer in an error card) but counts as an error here, as do failed and interrupted turns, so the
 * note stays queued, visible with its x, and Retry stays.
 */
export function queuePhase(turn: Pick<ChatTurnState, "phase" | "outcome"> | undefined): TurnPhase | null {
  if (!turn) return null;
  if (turn.phase === "done" && isRetryableOutcome(turn.outcome)) return "error";
  return turn.phase;
}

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

/**
 * A turn read back from the saved thread. A failed (no outcome) or interrupted one shows as an error with Retry; a done one
 * keeps the time Thresh worked (so "Worked for Xs" reads as it did live).
 */
export function turnFromSaved(saved: SavedTurn): ChatTurnState {
  const worked = saved.durationMs ?? 0;
  return {
    id: saved.id,
    questionId: saved.id,
    text: saved.text,
    steps: saved.steps,
    streamed: saved.answer,
    outcome: saved.outcome,
    rules: null,
    votes: saved.votes.length > 0 ? saved.votes : undefined,
    // A failed turn that kept its outcome is an undecided or offline answer: it reads as it did live (the answer in an error card).
    phase: saved.state === "done" || saved.outcome !== null ? "done" : "error",
    ...(saved.state === "interrupted" ? { interrupted: true } : {}),
    startedAt: saved.askedAt,
    finishedAt: saved.askedAt + worked,
  };
}
