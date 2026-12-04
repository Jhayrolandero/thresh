"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { EyeIcon, RotateCcwIcon } from "lucide-react";

import { WatchAddressForm } from "@/features/shell/presentation/watch-address-form";
import { LogoMark } from "@/features/shell/presentation/logo-mark";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import { AGENT_NAME, watchHref, watchTarget } from "../domain/onboarding";
import { OFFLINE_LINE, UNDECIDED_LINE } from "../domain/onboarding-copy";
import { OnboardStepsCard } from "./onboard-steps-card";
import { useElapsed, useOnboarding, type OnboardState } from "./use-onboarding";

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
 * Home page onboarding: the first-visit prompt until something is sent, then
 * HFOnboard ("Agent sets itself up"): the user's text, the agent's step rows
 * as they run, the one-line summary and, when there is something to watch,
 * the button to its treasury page.
 */
export function OnboardFlow({ hero }: { hero: ReactNode }) {
  const onboarding = useOnboarding();
  const inputRef = useRef<HTMLInputElement>(null);

  if (onboarding.phase === "idle") {
    return (
      <div className="m-auto flex w-full max-w-[680px] flex-col gap-[22px] pt-10">
        {hero}
        <WatchAddressForm onSubmit={onboarding.start} />
      </div>
    );
  }

  const running = onboarding.phase === "running";
  const tryAnother = () => inputRef.current?.focus();

  return (
    <>
      <OnboardHeader state={onboarding} />
      <div className="flex flex-1 justify-center pt-7">
        <div className="flex w-full max-w-[720px] flex-col gap-[18px]">
          <p className="max-w-[85%] self-end rounded-[12px_12px_4px_12px] border border-input bg-secondary px-3.5 py-2.5 leading-normal whitespace-pre-wrap [overflow-wrap:anywhere]">
            {onboarding.text.trim()}
          </p>
          <div className="flex items-start gap-3">
            <span className="grid size-7 shrink-0 place-items-center rounded-[7px] bg-primary" aria-hidden="true">
              <LogoMark size={15} />
            </span>
            <AgentTurn state={onboarding} onRetry={() => onboarding.start(onboarding.text)} onTryAnother={tryAnother} />
          </div>
        </div>
      </div>
      <div className="-mx-8 mt-6 flex justify-center border-t border-border px-8 pt-[18px] pb-6">
        <div className="w-full max-w-[720px]">
          <WatchAddressForm
            onSubmit={onboarding.start}
            busy={running}
            inputRef={inputRef}
            placeholder="Paste another address or app.squads.so link"
          />
        </div>
      </div>
    </>
  );
}

function OnboardHeader({ state }: { state: OnboardState }) {
  const address = state.outcome?.result?.address;
  return (
    <header className="-mx-8 flex items-center border-b border-border px-8 py-[18px]">
      <div className="flex flex-col gap-1">
        <span className="flex items-center gap-2.5">
          <h1 className="text-xl font-bold">New treasury</h1>
          <span className="inline-flex h-[22px] items-center gap-[5px] rounded-full border border-primary/35 bg-primary/12 px-2 text-xs font-medium whitespace-nowrap text-primary">
            <SparkleIcon />
            Setting up
          </span>
        </span>
        <span className="min-h-[18px] font-mono text-xs text-dim">
          {address ? `${shortenAddress(address)}${state.outcome?.result?.network === "devnet" ? " · devnet" : ""}` : null}
        </span>
      </div>
    </header>
  );
}

function AgentTurn({
  state,
  onRetry,
  onTryAnother,
}: {
  state: OnboardState;
  onRetry: () => void;
  onTryAnother: () => void;
}) {
  const elapsed = useElapsed(state.startedAt, state.finishedAt);
  const running = state.phase === "running";
  const outcome = state.outcome;
  const result = outcome?.result ?? null;
  const target = watchTarget(result);
  const showsCoinGecko = state.steps.some((s) => s.dataSource === "coingecko" && s.status === "done");
  const title = running ? `${AGENT_NAME} is checking this address` : `${AGENT_NAME} checked this address`;

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3.5">
      <OnboardStepsCard title={title} steps={state.steps} elapsedMs={elapsed} working={running} />

      {state.phase === "error" && (
        <Answer
          line={UNDECIDED_LINE}
          actions={
            <>
              <PrimaryAction autoFocus className={BTN_DEFAULT} onClick={onRetry}>
                <RotateCcwIcon />
                Try again
              </PrimaryAction>
              <button type="button" className={BTN_GHOST} onClick={onTryAnother}>
                Try another address
              </button>
            </>
          }
        />
      )}

      {state.phase === "done" && outcome && (
        <>
          {outcome.agent === "offline" && <p className={cn("text-[13.5px] text-muted-foreground", ENTER)}>{OFFLINE_LINE}</p>}
          <Answer
            line={result?.summary ?? outcome.undecidedLine ?? UNDECIDED_LINE}
            actions={
              target ? (
                <>
                  <WatchLink href={watchHref(target)} />
                  <button type="button" className={BTN_GHOST} onClick={onTryAnother}>
                    Check another address
                  </button>
                </>
              ) : result ? (
                <PrimaryAction autoFocus className={BTN_DEFAULT} onClick={onTryAnother}>
                  Try another address
                </PrimaryAction>
              ) : (
                <>
                  <PrimaryAction autoFocus className={BTN_DEFAULT} onClick={onRetry}>
                    <RotateCcwIcon />
                    Try again
                  </PrimaryAction>
                  <button type="button" className={BTN_GHOST} onClick={onTryAnother}>
                    Try another address
                  </button>
                </>
              )
            }
          />
          {showsCoinGecko && (
            <p className={cn("text-xs text-dim", ENTER)}>{COINGECKO_ATTRIBUTION} · wallet balances</p>
          )}
        </>
      )}
    </div>
  );
}

/** HFOnboard's one-line summary paragraph plus its action row. Friendly copy for every outcome, never error red. */
function Answer({ line, actions }: { line: string; actions: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-3.5", ENTER)}>
      <p role="status" className="text-[15.5px] leading-[1.6]">
        In one line: <span className="font-bold">{line}</span>
      </p>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

/** Takes focus when it appears, so Enter acts on the answer right away. */
function WatchLink({ href }: { href: string }) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <Link ref={ref} href={href} className={BTN_PRIMARY}>
      <EyeIcon strokeWidth={1.75} className="text-primary-foreground" />
      Watch this treasury
    </Link>
  );
}

function PrimaryAction({
  autoFocus,
  className,
  onClick,
  children,
}: {
  autoFocus?: boolean;
  className: string;
  onClick: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  return (
    <button ref={ref} type="button" className={className} onClick={onClick}>
      {children}
    </button>
  );
}

/** The sparkle from HFOnboard's "Setting up" badge. */
function SparkleIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="block shrink-0"
    >
      <path d="M12 3l1.9 5.8L20 10l-6.1 1.2L12 17l-1.9-5.8L4 10l6.1-1.2z" />
      <path d="M19 17v4" />
      <path d="M17 19h4" />
    </svg>
  );
}
