"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ExternalLinkIcon } from "lucide-react";

import { ConnectWalletButton } from "@/features/auth/presentation/connect-wallet-button";
import { sessionVersion, useSessionVersion } from "@/features/auth/presentation/session-signal";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import type { CreatedProposal, PreparedCreateView } from "../application/create-proposal";
import { cardButtons, kickerOf, olderReadingNotice, swapTitle, whyLine } from "../domain/vote-card";
import { explorerAddressUrl, squadsProposalUrl } from "../domain/vote-draft";
import { quoteTime } from "../domain/swap-plan";
import { CREATE_LOGGED_OUT_LINE, SUGGESTION_CLOSED_LINE, type VoteSuggestion } from "../domain/vote-suggestion";
import { CardFrame, Details, amberNotice, detailLink, toneNotice } from "./card-frame";
import { prepareCreateAction, submitCreateAction, suggestionStateAction, type CreatePanelState } from "./create-actions";
import { CreateReview } from "./create-review";
import { SignVoteError, prepareWallets, signVoteTransaction } from "./sign-vote";
import type { CardRule } from "./vote-panel";
import { BUTTON, PRIMARY } from "./vote-styles";

type Step = { kind: "idle" } | { kind: "review"; prepared: PreparedCreateView } | { kind: "signing"; prepared: PreparedCreateView } | { kind: "done"; created: CreatedProposal };

/**
 * The card of a vote Thresh suggests (Level 1; vote flow design): "Thresh suggests", the swap in words, why, and Create
 * proposal for a member with Propose permission (nobody else sees a button). Create proposal opens a modal: the server
 * builds the proposal from a fresh Jupiter quote (no key) and shows what it costs, then the member's wallet signs it in the
 * browser and the server sends it only if it is that same transaction at the multisig's next index. If someone created
 * another proposal first, it says so and builds it again. Nothing is on chain until then.
 * `rule` (the Rules tab) gives the reading now, for the why line and the older-reading notice.
 * `openCreate`: the member just asked for this suggestion ("Make a fresh one", "Draft a vote"), so the Create proposal
 * modal opens once the card has read its state, when this wallet may create it. Closing it leaves the suggestion as it is.
 */
export function CreatePanel({ suggestion, initial, rule, openCreate = false, className }: { suggestion: VoteSuggestion; initial?: CreatePanelState; rule?: CardRule; openCreate?: boolean; className?: string }) {
  const { suggestionId } = suggestion;
  const router = useRouter();
  const session = useSessionVersion();
  const [state, setState] = useState<CreatePanelState | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  /** A send the wallet's safety check refused: its raw logs, shown under Details. */
  const [failure, setFailure] = useState<{ error: string; logs: string[] } | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [pending, start] = useTransition();
  // The card has read its state at least once (that read resets the step, so the modal opens only after it).
  const [read, setRead] = useState(false);
  const opened = useRef(false);

  const prepare = useCallback(
    (lead: string | null = null) =>
      start(async () => {
        setError(lead);
        const at = sessionVersion();
        const result = await prepareCreateAction({ suggestionId });
        if (sessionVersion() !== at) return;
        if (!result.ok) {
          setStep({ kind: "idle" });
          return setError(lead ? `${lead} ${result.error}` : result.error);
        }
        setStep({ kind: "review", prepared: result.data });
      }),
    [suggestionId],
  );

  // Read on mount (the card has no server state), and again after a login or logout.
  useEffect(() => {
    let live = true;
    suggestionStateAction({ suggestionId }).then((result) => {
      if (!live) return;
      if (result.ok) setState(result.data);
      else setError(result.error);
      setStep({ kind: "idle" });
      setRead(true);
    });
    return () => {
      live = false;
    };
  }, [suggestionId, session]);

  useEffect(() => {
    void prepareWallets();
  }, []);

  // Once, for a member who just asked for this suggestion: open the Create proposal modal if this wallet may create it.
  useEffect(() => {
    if (!openCreate || !read || opened.current || !state) return;
    opened.current = true;
    if (state.view.open && state.view.wallet !== null && state.view.create.allowed) prepare();
  }, [openCreate, read, state, prepare]);

  const sign = (prepared: PreparedCreateView) =>
    start(async () => {
      if (!state?.view.wallet) return;
      const at = sessionVersion();
      setError(null);
      setFailure(null);
      setStep({ kind: "signing", prepared });
      let signed: string;
      try {
        signed = await signVoteTransaction(state.view.wallet, state.walletName, prepared.transaction, state.view.suggestion.network);
      } catch (caught) {
        if (sessionVersion() !== at) return;
        setStep({ kind: "review", prepared });
        return setError(caught instanceof SignVoteError ? caught.message : "The wallet didn't sign. Try again.");
      }
      if (sessionVersion() !== at) return;
      const result = await submitCreateAction({ suggestionId, transaction: signed });
      if (sessionVersion() !== at) return;
      if (!result.ok) {
        setStep({ kind: "idle" });
        if (result.logs) setFailure({ error: result.technical ?? result.error, logs: [...result.logs] });
        // A stale index or an expired review: build it again at once (never a transaction for a stale index).
        if (result.rebuild) return prepare(result.error);
        return setError(result.error);
      }
      setStep({ kind: "done", created: result.data });
      router.refresh();
    });

  const busy = pending || step.kind === "signing";
  const reviewing = step.kind === "review" || step.kind === "signing";
  const view = state?.view ?? null;
  const open = view?.open ?? true;

  const buttons = cardButtons({ state: "suggested", isSwap: true, rights: null, mayCreate: view !== null && view.wallet !== null && view.create.allowed, voted: null, member: false, redraft: false });
  const notice = !open
    ? toneNotice(SUGGESTION_CLOSED_LINE, "muted")
    : ((text) => (text ? amberNotice(text) : null))(olderReadingNotice({ then: suggestion.now, now: rule?.now ?? null, madeAtMs: suggestion.quotedAt }));
  const squads = squadsProposalUrl(suggestion.network, suggestion.vault);

  return (
    <CardFrame
      data-create-panel=""
      data-card-state="suggested"
      aria-busy={busy || undefined}
      className={className}
      state="suggested"
      kicker={kickerOf({ state: "suggested", network: suggestion.network, transactionIndex: null })}
      title={swapTitle(suggestion)}
      why={whyLine({ ruleText: rule?.text ?? suggestion.ruleText, share: rule?.share ?? null, now: rule?.now ?? null, then: suggestion.now })}
      notice={notice}
      left={
        view && view.wallet === null && open ? (
          <div className="flex flex-wrap items-center gap-3" data-create-logged-out="">
            <p className="text-[14px] text-muted-foreground">{CREATE_LOGGED_OUT_LINE}.</p>
            <ConnectWalletButton />
          </div>
        ) : null
      }
      right={
        step.kind !== "done" &&
        buttons.map((b) => (
          <button key={b.id} type="button" data-create-proposal="" disabled={busy || reviewing} onClick={() => prepare()} className={cn(BUTTON, PRIMARY)}>
            {b.label}
          </button>
        ))
      }
      details={
        <Details>
          <span data-quote-time="">Price from Jupiter at {quoteTime(suggestion.quotedAt)} · creating it takes a fresh price</span>
          <span>
            Nothing on chain yet · {suggestion.network} · squad {shortenAddress(suggestion.multisig)}
          </span>
          <span className="flex flex-wrap gap-4">
            <a href={explorerAddressUrl(suggestion.multisig, suggestion.network)} target="_blank" rel="noreferrer" data-explorer-link="" className={detailLink}>
              Solana Explorer ↗
            </a>
            {squads && (
              <a href={squads} target="_blank" rel="noreferrer" data-squads-link="" className={detailLink}>
                Squads app ↗
              </a>
            )}
          </span>
          {failure && (
            <span data-create-failure="" className="[overflow-wrap:anywhere]">
              Last check failed: {failure.error}
              {failure.logs.length > 0 && <pre className="mt-1 max-h-40 overflow-auto bg-background p-2 text-[11px] leading-normal whitespace-pre-wrap">{failure.logs.join("\n")}</pre>}
            </span>
          )}
        </Details>
      }
      below={
        <>
          {reviewing && <CreateReview prepared={step.prepared} signing={step.kind === "signing"} busy={busy} onSign={() => sign(step.prepared)} onClose={() => setStep({ kind: "idle" })} />}
          {step.kind === "done" && (
            <p data-create-done="" className="inline-flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
              Proposal created on {suggestion.network}: members vote on it now.
              <a href={step.created.explorerUrl} target="_blank" rel="noreferrer" data-create-tx="" className="inline-flex items-center gap-1 text-accent-text underline underline-offset-4">
                {shortenAddress(step.created.signature, 6)}
                <ExternalLinkIcon className="size-3.5" />
              </a>
              <a href={step.created.path} className="text-accent-text underline underline-offset-4">
                Open the vote
              </a>
            </p>
          )}
          {error && (
            <p role="alert" data-create-error="" className="text-[13px] font-medium text-accent-text">
              {error}
            </p>
          )}
        </>
      }
    />
  );
}
