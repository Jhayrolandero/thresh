"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { EyeIcon, RotateCcwIcon } from "lucide-react";

import { LogoMark } from "@/features/shell/presentation/logo-mark";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import { cn } from "@/lib/utils";

import { AGENT_NAME, watchHref, watchTarget } from "../domain/onboarding";
import { CHAT_ERROR_LINE, OFFLINE_LINE, UNDECIDED_LINE } from "../domain/onboarding-copy";
import { answerOf, type ChatTurnState } from "./chat-turn";
import { OnboardStepsCard } from "./onboard-steps-card";
import { useElapsed } from "./use-thresh-chat";

const ENTER = "animate-in fade-in slide-in-from-bottom-1.5 duration-500 ease-out motion-reduce:animate-none";
const BTN =
  "inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-md border px-3.5 text-sm font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0";
const BTN_PRIMARY = cn(
  BTN,
  "border-primary bg-primary text-primary-foreground shadow-[0_8px_24px_-10px_rgba(255,122,26,0.7)] hover:border-[#FF8C3A] hover:bg-[#FF8C3A]",
);
const BTN_DEFAULT = cn(BTN, "border-input bg-secondary text-foreground hover:border-muted-foreground");
const BTN_GHOST = cn(BTN, "border-transparent bg-transparent text-muted-foreground hover:bg-secondary hover:text-foreground");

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
}: {
  turn: ChatTurnState;
  /** Only the newest turn offers a retry and moves focus to its Watch button. */
  latest: boolean;
  onRetry: () => void;
  onCheckAnother: () => void;
}) {
  const elapsed = useElapsed(turn.startedAt, turn.finishedAt);
  const running = turn.phase === "running";
  const outcome = turn.outcome;
  const result = outcome?.result ?? null;
  const target = watchTarget(result);
  const text = turn.phase === "error" ? (turn.steps.length > 0 ? UNDECIDED_LINE : CHAT_ERROR_LINE) : answerOf(turn);
  const undecided = turn.phase === "done" && outcome !== null && result === null && (outcome.undecidedLine !== undefined || outcome.agent === "offline");
  const canRetry = latest && (turn.phase === "error" || undecided);
  const showsCoinGecko = turn.steps.some((s) => s.dataSource === "coingecko" && s.status === "done");

  return (
    <>
      <p className="max-w-[85%] self-end rounded-[12px_12px_4px_12px] border border-input bg-secondary px-3.5 py-2.5 leading-normal whitespace-pre-wrap [overflow-wrap:anywhere]">
        {turn.text.trim()}
      </p>
      <div className="flex items-start gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-[7px] bg-primary" aria-hidden="true">
          <LogoMark size={15} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-3.5">
          {turn.steps.length > 0 && (
            <OnboardStepsCard
              title={running ? `${AGENT_NAME} is checking this address` : `${AGENT_NAME} checked this address`}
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
          {!running && (target || canRetry) && (
            <div className={cn("flex flex-wrap gap-2", ENTER)}>
              {target && (
                <>
                  <WatchLink href={watchHref(target)} focusOnMount={latest} />
                  {latest && (
                    <button type="button" className={BTN_GHOST} onClick={onCheckAnother}>
                      Check another address
                    </button>
                  )}
                </>
              )}
              {canRetry && <RetryButton onClick={onRetry} />}
            </div>
          )}
          {showsCoinGecko && !running && <p className={cn("text-xs text-dim", ENTER)}>{COINGECKO_ATTRIBUTION} · wallet balances</p>}
        </div>
      </div>
    </>
  );
}

/** Before the first row or word arrives: the reply is on its way. */
function Thinking() {
  return (
    <p className="flex items-center gap-2.5 py-1 text-[13.5px] text-dim">
      <span
        role="img"
        aria-label="running"
        className="block size-[18px] shrink-0 animate-spin rounded-full border-2 border-primary border-r-transparent [animation-duration:0.8s] motion-reduce:animate-none"
      />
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

/** Takes focus when it appears on the newest turn, so Enter opens the treasury right away. */
function WatchLink({ href, focusOnMount }: { href: string; focusOnMount: boolean }): ReactNode {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (focusOnMount) ref.current?.focus();
  }, [focusOnMount]);
  return (
    <Link ref={ref} href={href} className={BTN_PRIMARY}>
      <EyeIcon strokeWidth={1.75} className="text-primary-foreground" />
      Watch this treasury
    </Link>
  );
}
