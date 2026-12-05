"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { EyeIcon, RotateCcwIcon } from "lucide-react";

import { startWatchingAction } from "@/features/rules/presentation/actions";
import { RulePicker, type WatchRequest } from "@/features/rules/presentation/rule-picker";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import { ProposalCard } from "@/features/vote-drafts/presentation/proposal-card";
import { cn } from "@/lib/utils";
import { ConnectWalletButton } from "@/features/auth/presentation/connect-wallet-button";
import { EditLockedNote } from "@/features/auth/presentation/edit-locked-note";
import { RULES_LOCKED_LINE } from "@/features/auth/domain/edit-rights";

import type { SquadPick } from "../domain/member-squads";
import { AGENT_NAME, coinGeckoUses, usedCoinGecko, watchTarget, watchedAs } from "../domain/onboarding";
import { CHAT_ERROR_LINE, OFFLINE_LINE, UNDECIDED_LINE } from "../domain/onboarding-copy";
import { answerOf, type ChatTurnState } from "./chat-turn";
import { AgentAvatar } from "./agent-avatar";
import { MemberSquadCards } from "./member-squad-cards";
import { OnboardStepsCard } from "./onboard-steps-card";
import { useElapsed } from "./use-thresh-chat";

const ENTER = "animate-in fade-in slide-in-from-bottom-1.5 duration-500 ease-out motion-reduce:animate-none";
const BTN =
  "inline-flex h-[38px] items-center justify-center gap-2 whitespace-nowrap border px-4 text-sm font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&_svg]:size-4 [&_svg]:shrink-0";
const BTN_PRIMARY = cn(BTN, "border-primary bg-primary font-semibold text-primary-foreground hover:border-[#ff7347] hover:bg-[#ff7347]");
const BTN_DEFAULT = cn(BTN, "border-border bg-card text-foreground hover:border-line-2 hover:bg-[#1c1c1c]");
const BTN_GHOST = cn(BTN, "border-transparent bg-transparent px-3.5 text-muted-foreground hover:bg-raise hover:text-foreground");

/**
 * One exchange (AgentKitChat's bubbles, HFOnboard's step card): the user's
 * message, then Thresh's rows as tools run, its answer as it is written and,
 * when the turn found something to watch, the button to its treasury page.
 */
export function ThreshTurn({
  turn,
  latest,
  onRetry,
  onCheckAnother,
  onCheckSquad,
}: {
  turn: ChatTurnState;
  /** Only the newest turn offers a retry and moves focus to its Watch button. */
  latest: boolean;
  onRetry: () => void;
  onCheckAnother: () => void;
  /** "Check this Squad": sends the Squad's address as if typed, on the card's network. */
  onCheckSquad: (squad: SquadPick) => void;
}) {
  const elapsed = useElapsed(turn.startedAt, turn.finishedAt);
  const running = turn.phase === "running";
  const outcome = turn.outcome;
  const result = outcome?.result ?? null;
  const target = watchTarget(result);
  const text = turn.phase === "error" ? (turn.steps.length > 0 ? UNDECIDED_LINE : CHAT_ERROR_LINE) : answerOf(turn);
  const undecided = turn.phase === "done" && outcome !== null && result === null && (outcome.undecidedLine !== undefined || outcome.agent === "offline");
  const canRetry = latest && (turn.phase === "error" || undecided);
  const showsCoinGecko = usedCoinGecko(turn.steps);
  const creditNote = coinGeckoUses(turn.steps);
  const rules = turn.rules;
  // Anyone may watch (user, 2026-12-05). The suggested rules are a change: only a member of the Squad (or the wallet itself) gets the rule picker.
  const access = turn.access;
  const canAddRules = access?.canAddRules ?? false;
  const picking = !running && canAddRules && target !== null && result !== null && rules?.status === "ok";
  const rulesLocked = !running && !canAddRules && target !== null && result !== null && rules?.status === "ok";
  const watch: WatchRequest | null = target && result ? watchRequest(target, result, access?.multisigAddress) : null;
  const squads = turn.squads;
  const squadsTurn = squads !== undefined || turn.steps.some((s) => s.tool === "find_my_squads");
  const checkAnother = latest && (
    <button type="button" className={BTN_GHOST} onClick={onCheckAnother}>
      Check another address
    </button>
  );

  return (
    <>
      <p className="max-w-[85%] self-end border border-border bg-raise px-3.5 py-2.5 text-[14.5px] leading-normal whitespace-pre-wrap [overflow-wrap:anywhere]">
        {turn.text.trim()}
      </p>
      <div className="flex items-start gap-3">
        <span className="grid size-7 shrink-0 place-items-center" aria-hidden="true">
          <AgentAvatar size={24} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {turn.steps.length > 0 && (
            <OnboardStepsCard
              title={
                squadsTurn
                  ? running
                    ? `${AGENT_NAME} is finding your Squads`
                    : `${AGENT_NAME} found your Squads`
                  : running
                    ? `${AGENT_NAME} is checking this address`
                    : `${AGENT_NAME} checked this address`
              }
              steps={turn.steps}
              elapsedMs={elapsed}
              working={running}
            />
          )}
          {running && turn.steps.length === 0 && !turn.streamed && <Thinking />}
          {turn.phase === "done" && outcome?.agent === "offline" && result && (
            <p className={cn("text-[13.5px] text-muted-foreground", ENTER)}>{OFFLINE_LINE}</p>
          )}
          {text && (
            <p data-answer="" aria-live="polite" className="text-[15.5px] leading-[1.6] whitespace-pre-wrap [overflow-wrap:anywhere]">
              {text}
            </p>
          )}
          {!running && squads?.status === "login_required" && (
            <div className={cn("flex flex-wrap gap-2", ENTER)}>
              <ConnectWalletButton onLoggedIn={latest ? onRetry : undefined} className="h-[38px] px-4 text-sm" />
            </div>
          )}
          {!running && squads?.status === "found" && squads.squads.length > 0 && (
            <MemberSquadCards squads={squads.squads} onCheck={onCheckSquad} onPasteInstead={onCheckAnother} />
          )}
          {turn.votes?.map((vote) => (
            <ProposalCard
              key={vote.draft.signature}
              draft={vote.draft}
              note={vote.status === "already_open" ? "A vote for this rule is already open." : undefined}
              className={ENTER}
            />
          ))}
          {picking && watch && (
            <RulePicker
              rules={rules}
              watch={watch}
              actions={
                <>
                  <WatchButton watch={watch} focusOnMount={latest} secondary />
                  {checkAnother}
                </>
              }
            />
          )}
          {!picking && !running && (watch || canRetry) && (
            <div className={cn("flex flex-wrap gap-2", ENTER)}>
              {watch && (
                <>
                  <WatchButton watch={watch} focusOnMount={latest} />
                  {checkAnother}
                </>
              )}
              {canRetry && <RetryButton onClick={onRetry} />}
              {rulesLocked && <EditLockedNote loggedIn={access?.loggedIn ?? false} reason={RULES_LOCKED_LINE} className="basis-full" onLoggedIn={latest ? onRetry : undefined} />}
            </div>
          )}
          {!running && target && rules?.status === "unavailable" && (
            <p className={cn("text-[13px] text-muted-foreground", ENTER)}>No rule ideas this time: {rules.reason}</p>
          )}
          {showsCoinGecko && !running && !picking && !(squads?.status === "found" && squads.squads.length > 0) && <p className={cn("text-xs text-dim", ENTER)}>{COINGECKO_ATTRIBUTION} · {creditNote}</p>}
        </div>
      </div>
    </>
  );
}

/**
 * What Watch sends: the target, and the Squad it links to when the server checked one (otherwise
 * how the result was found). The server checks the link again before saving.
 */
function watchRequest(target: { address: string; network: WatchRequest["network"] }, result: NonNullable<ChatTurnState["outcome"]>["result"] & object, multisigAddress: string | null | undefined): WatchRequest {
  if (multisigAddress) return { ...target, kind: "squads_vault", multisigAddress };
  return { ...target, ...watchedAs(result) };
}

/** Before the first row or word arrives: the reply is on its way. */
function Thinking() {
  return (
    <p className="flex items-center gap-2.5 py-1 text-[13.5px] text-dim">
      <span role="img" aria-label="running" className="t-spin block size-[18px] shrink-0 rounded-full border-2 border-primary border-r-transparent" />
      Thinking
    </p>
  );
}

function RetryButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className={BTN_DEFAULT} onClick={onClick}>
      <RotateCcwIcon />
      Try again
    </button>
  );
}

/**
 * Watches the treasury with no rules (saved, so it is in the sidebar), then
 * opens its page. Takes focus when it appears on the newest turn, so Enter
 * watches it right away. Next to the rule cards it is the secondary action.
 * If saving fails, it says so and stays here.
 */
function WatchButton({ watch, focusOnMount, secondary = false }: { watch: WatchRequest; focusOnMount: boolean; secondary?: boolean }): ReactNode {
  const ref = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (focusOnMount) ref.current?.focus();
  }, [focusOnMount]);
  const open = () =>
    startSaving(async () => {
      setError(null);
      const result = await startWatchingAction({ ...watch, rules: [] });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.push(result.data.href);
    });
  return (
    <>
      <button ref={ref} type="button" disabled={saving} onClick={open} className={cn(secondary ? BTN_DEFAULT : BTN_PRIMARY, "disabled:opacity-70")}>
        <EyeIcon strokeWidth={1.75} className={secondary ? undefined : "text-primary-foreground"} />
        Watch this treasury
      </button>
      {error && (
        <p role="alert" className="basis-full text-[13px] text-muted-foreground">
          {error}
        </p>
      )}
    </>
  );
}
