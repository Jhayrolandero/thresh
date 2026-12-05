"use client";

import { ConnectWalletButton } from "@/features/auth/presentation/connect-wallet-button";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { isRetryableOutcome } from "../domain/onboarding";
import { CHAT_ERROR_LINE, OFFLINE_LINE, UNDECIDED_LINE } from "../domain/onboarding-copy";
import type { SquadPick } from "../domain/member-squads";
import { INTERRUPTED_LINE } from "../domain/side-chat";
import { answerOf, type ChatTurnState } from "./chat-turn";
import { MemberSquadCards } from "./member-squad-cards";
import { ActionRow, AgentRow, AnswerText, RunErrorCard, SourceChips, UserBubble, WorkCard } from "./side-chat-parts";
import { CompiledRuleCard } from "./side-chat-rule-card";
import { SideChatVote } from "./side-chat-vote";
import { useElapsed } from "./use-thresh-chat";

/**
 * One exchange in the side chat (HFSideChat boards): the user's bubble, then Thresh's row: the "Worked it out" card
 * (live while it runs), the answer, what it found (Squads, votes, a compiled rule), source chips and the copy and
 * regenerate row. A failed, interrupted or undecided turn ends in the error card with Retry (the newest turn only).
 */
export function SideChatTurn({
  turn,
  latest,
  treasury,
  onRetry,
  onRegenerate,
  onCheckSquad,
  onPasteInstead,
}: {
  turn: ChatTurnState;
  latest: boolean;
  treasury: { address: string; network: SolanaNetwork };
  onRetry: () => void;
  /** Regenerate under a finished answer: asks the same question again in place of it. */
  onRegenerate: () => void;
  /** "Check this Squad": sends the Squad's address as if typed, on the card's network. */
  onCheckSquad: (squad: SquadPick) => void;
  onPasteInstead: () => void;
}) {
  const elapsed = useElapsed(turn.startedAt, turn.finishedAt);
  const running = turn.phase === "running";
  const outcome = turn.outcome;
  const failed = turn.phase === "error";
  const undecided = turn.phase === "done" && isRetryableOutcome(outcome);
  const answer = failed ? "" : answerOf(turn);
  const retry = latest ? onRetry : null;
  const regenerate = latest ? onRegenerate : null;
  const failure = turn.interrupted ? INTERRUPTED_LINE : turn.steps.length > 0 ? UNDECIDED_LINE : CHAT_ERROR_LINE;
  const answered = !running && !failed && !undecided && answer !== "";

  return (
    <>
      <UserBubble text={turn.text.trim()} />
      <AgentRow>
        {turn.steps.length > 0 && <WorkCard steps={turn.steps} running={running} ms={elapsed} />}
        {running && turn.steps.length === 0 && !turn.streamed && (
          <p className="flex items-center gap-2.5 py-0.5 text-[13.5px] text-dim">
            <span role="img" aria-label="running" className="t-spin block size-[18px] shrink-0 rounded-full border-2 border-primary border-r-transparent" />
            Thinking
          </p>
        )}
        {running && turn.streamed && <AnswerText text={turn.streamed} />}
        {answered && <AnswerText text={answer} />}
        {answered && outcome?.agent === "offline" && outcome.result && <span className="text-[13px] text-muted-foreground">{OFFLINE_LINE}</span>}
        {!running && turn.squads?.status === "login_required" && (
          <div>
            <ConnectWalletButton className="h-[38px] px-4 text-sm" />
          </div>
        )}
        {!running && turn.squads?.status === "found" && turn.squads.squads.length > 0 && (
          <div className="min-w-0">
            <MemberSquadCards squads={turn.squads.squads} onCheck={onCheckSquad} onPasteInstead={onPasteInstead} />
          </div>
        )}
        {!running && turn.votes?.map((vote) => <SideChatVote key={vote.draft.signature ?? vote.draft.proposalPda} draft={vote.draft} note={vote.status === "already_open" ? "A vote for this rule is already open." : undefined} />)}
        {!running && turn.compiled?.map((rule, index) => <CompiledRuleCard key={`${rule.text}-${index}`} rule={rule} treasury={treasury} />)}
        {!running && failed && <RunErrorCard message={failure} onRetry={retry} />}
        {!running && undecided && <RunErrorCard message={answer} onRetry={retry} />}
        {!running && <SourceChips steps={turn.steps} />}
        {answered && <ActionRow answer={answer} onRegenerate={regenerate} />}
      </AgentRow>
    </>
  );
}
