"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ExternalLinkIcon } from "lucide-react";

import { ConnectWalletButton } from "@/features/auth/presentation/connect-wallet-button";
import { OpenInWallet } from "@/features/auth/presentation/open-in-wallet";
import { sessionVersion, useSessionVersion } from "@/features/auth/presentation/session-signal";
import type { ShareLimit } from "@/features/rules/domain/share-limit";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import type { PreparedVote, SubmittedVote } from "../application/vote-on-draft";
import { STALE_ROUTE_LINE } from "../domain/review-plan";
import { cardButtons, cardStateOf, kickerOf, olderReadingNotice, readingFromMemo, refundsLine, swapTitle, TURN_ON_REFUNDS, votesSummary, whyLine as whyOf, type CardButtonId } from "../domain/vote-card";
import { isOpen, isSuggestion, votePagePath, withCreateOpen } from "../domain/vote-draft";
import { LOGGED_OUT_LINE, cancelProgressLine, type VoteAction } from "../domain/vote-rights";
import { draftVoteAction } from "./actions";
import { CardFrame, Details, Seats, amberNotice, detailLink, toneNotice } from "./card-frame";
import { syncPanel } from "./panel-sync";
import { SignVoteError, prepareWallets, signVoteTransaction } from "./sign-vote";
import { prepareVoteAction, submitVoteAction, voteStateAction, type VotePanelState } from "./vote-actions";
import { Review } from "./vote-review";
import { BUTTON, PRIMARY, SECONDARY } from "./vote-styles";

const DONE: Record<VoteAction, string> = { approve: "Approved", reject: "Rejected", execute: "Done", cancel: "Your cancel vote" };
/** Once a cancel reaches the threshold: "Make a fresh one" on the card makes the replacement. */
const CANCELLED_LINE = "Cancelled. Make a fresh one to get a new price.";

type Step = { kind: "idle" } | { kind: "review"; prepared: PreparedVote } | { kind: "signing"; prepared: PreparedVote } | { kind: "done"; action: VoteAction; sent: SubmittedVote };

/** What the Rules tab knows of the rule behind the vote: its words, its reading now, and its limit when it is a share rule. */
export type CardRule = { text: string; now: string | null; share: ShareLimit | null };
/** A simulation that failed, kept after its modal closes so Details can still show it. */
type Failure = { error: string; logs: string[] };

/**
 * The vote card for a drafted vote (vote flow design): the kicker and status, the swap in words, why, the notice,
 * the votes and the buttons the logged-in wallet can use now, and Details. The vote is read on chain (who approved, of
 * how many); each action is built and simulated on the server with no key, shown in a modal, then signed by the
 * logged-in wallet in the browser and sent by the server only if it is that same vote. Logged out it asks for a member wallet.
 * `walletBrowse` (the vote page): on a phone with no wallet, offer to reopen the vote in Phantom's or Solflare's browser.
 * `rule` (the Rules tab) gives the reading now: with it the card says why live and warns when the swap was sized for an older
 * reading; without it (the vote page) it says what the rule read when the vote was made. `madeAtMs` and `minimumReceive` come
 * from the draft when the page has it.
 */
export function VotePanel({
  draftId,
  initial,
  rule,
  madeAtMs = null,
  minimumReceive,
  walletBrowse = false,
  className,
}: {
  draftId: string;
  initial?: VotePanelState;
  rule?: CardRule;
  madeAtMs?: number | null;
  minimumReceive?: string;
  walletBrowse?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<VotePanelState | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  // An approved swap whose execute failed its simulation: found when someone tries to run it ("Out of date").
  const [stale, setStale] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pending, start] = useTransition();
  // Bumped to read the vote through the server action; 0 while the server's own props are current.
  const [want, setWant] = useState(initial ? 0 : 1);

  // Header login/logout and router.refresh() leave client state alone: follow them here (React's
  // "adjust state when a prop changes" pattern), and drop a transaction prepared for another wallet.
  const session = useSessionVersion();
  const [seen, setSeen] = useState({ initial, session });
  if (seen.initial !== initial || seen.session !== session) {
    const sync = syncPanel(seen, { initial, session }, state);
    setSeen({ initial, session });
    if (sync) {
      setState(sync.state);
      setWant((w) => (sync.refetch ? w + 1 : 0));
      if (sync.resetStep) {
        setStep({ kind: "idle" });
        setError(null);
      }
    }
  }

  const reload = useCallback(async (): Promise<VotePanelState | null> => {
    const at = sessionVersion();
    const result = await voteStateAction({ draftId });
    if (sessionVersion() !== at) return null; // logged in or out meanwhile: the panel reads again by itself
    if (result.ok) setState(result.data);
    else setError(result.error);
    return result.ok ? result.data : null;
  }, [draftId]);

  // The card has no state from the server: it is read on chain once mounted, and again after a login or logout.
  useEffect(() => {
    if (want === 0) return;
    let live = true;
    voteStateAction({ draftId }).then((result) => {
      if (!live) return;
      if (result.ok) setState(result.data);
      else setError(result.error);
    });
    return () => {
      live = false;
    };
  }, [draftId, want]);

  // The phone wallet registers with the app, not by itself: have it ready before anyone signs.
  useEffect(() => {
    void prepareWallets();
  }, []);

  const prepare = (action: VoteAction) =>
    start(async () => {
      setError(null);
      const at = sessionVersion();
      const result = await prepareVoteAction({ draftId, action });
      if (sessionVersion() !== at) return; // logged in or out meanwhile: it was built for the other wallet
      if (!result.ok) return setError(result.error);
      const { simulation } = result.data;
      if (!simulation.ok) setFailure({ error: simulation.error ?? "It would fail on chain.", logs: simulation.logs });
      // Running a swap that fails its simulation is how an out-of-date route shows (as before); one that passes clears it.
      if (action === "execute" && state?.vote.swap) setStale(!simulation.ok);
      setStep({ kind: "review", prepared: result.data });
    });

  // The same server action as "Draft a vote" on the Rules tab and the chat's tool: it checks the logged-in wallet is a member
  // of the Squad (refusing with the usual reason), re-checks that the rule is broken, and suggests a fresh Jupiter route.
  // Nothing goes on chain: the member lands on the suggestion with the Create proposal modal open, and creates it with their own wallet.
  const redraft = () =>
    start(async () => {
      if (!state?.vote.ruleId) return;
      const { vault, network, ruleId } = state.vote;
      setError(null);
      const at = sessionVersion();
      const result = await draftVoteAction({ address: vault, network, ruleId });
      if (sessionVersion() !== at) return;
      if (!result.ok) return setError(result.error);
      const outcome = result.data;
      if (outcome.status === "refused") return setError(outcome.reason);
      // The suggestion has its own page (this panel is for the cancelled proposal): open it with the Create proposal modal.
      // A proposal a member already created for the rule that is still open is shown instead, as it is.
      if (isSuggestion(outcome)) router.push(withCreateOpen(outcome.suggestion.path));
      else if (outcome.draft.draftId) router.push(votePagePath(vault, network, outcome.draft.draftId));
      else router.refresh();
    });

  const sign = (prepared: PreparedVote) =>
    start(async () => {
      if (!state?.vote.wallet) return;
      const at = sessionVersion();
      setError(null);
      setStep({ kind: "signing", prepared });
      let signed: string;
      try {
        signed = await signVoteTransaction(state.vote.wallet, state.walletName, prepared.transaction, state.vote.network);
      } catch (caught) {
        if (sessionVersion() !== at) return;
        setStep({ kind: "review", prepared });
        return setError(caught instanceof SignVoteError ? caught.message : "The wallet didn't sign. Try again.");
      }
      if (sessionVersion() !== at) return; // the server would refuse it for the new session anyway
      const result = await submitVoteAction({ draftId, action: prepared.action, transaction: signed });
      if (sessionVersion() !== at) return;
      if (!result.ok) {
        setStep({ kind: "idle" });
        if (result.logs) setFailure({ error: result.technical ?? result.error, logs: [...result.logs] });
        return setError(result.error);
      }
      setStep({ kind: "done", action: prepared.action, sent: result.data });
      setStale(false);
      const fresh = await reload();
      // The page's own data catches up while the vote is open. A closed one (executed, rejected) drops off the Rules
      // tab on refresh, which would take this panel and its transaction link with it: that waits for the next visit.
      if (fresh?.vote.proposal && isOpen(fresh.vote.proposal.status)) router.refresh();
    });

  if (!state) {
    return (
      <div data-vote-panel="" className={cn("border border-border bg-card p-5 text-[13px] text-muted-foreground", className)}>
        {error ?? "Reading the vote on chain…"}
      </div>
    );
  }
  const { vote } = state;
  const status = vote.proposal?.status ?? null;
  const cardState = cardStateOf(status, stale);
  const busy = pending || step.kind === "signing";
  const reviewing = step.kind === "review" || step.kind === "signing";

  const voted = vote.wallet && vote.proposal ? (vote.proposal.approvedBy.includes(vote.wallet) ? "approved" : vote.proposal.rejectedBy.includes(vote.wallet) ? "rejected" : null) : null;
  const buttons = cardButtons({ state: cardState, isSwap: vote.swap !== null, rights: vote.rights, mayCreate: false, voted, member: vote.member, redraft: vote.redraft });
  const summary = votesSummary({ state: cardState, approved: vote.proposal?.approvedBy.length ?? 0, rejected: vote.proposal?.rejectedBy.length ?? 0, threshold: vote.threshold, voters: vote.voters, voted });
  const cancelProgress = cancelProgressLine(vote.proposal, vote.threshold);
  const refunds = refundsLine(cardState, vote.depositRefunds);

  const memo = readingFromMemo(vote.memo);
  const ruleText = rule?.text ?? memo?.ruleText ?? null;
  const then = memo?.now ?? null;
  const why = whyOf({ ruleText, share: rule?.share ?? null, now: rule?.now ?? null, then });
  const notice =
    cardState === "stale"
      ? toneNotice(STALE_ROUTE_LINE, "stale")
      : cardState === "open"
        ? ((text) => (text ? amberNotice(text) : null))(olderReadingNotice({ then, now: rule?.now ?? null, madeAtMs }))
        : null;

  const act = (id: CardButtonId) => (id === "fresh" ? redraft() : prepare(id as VoteAction));

  return (
    <CardFrame
      data-vote-panel=""
      data-vote-status={status ?? "Unknown"}
      data-card-state={cardState}
      aria-busy={busy || undefined}
      className={className}
      state={cardState}
      kicker={kickerOf({ state: cardState, network: vote.network, transactionIndex: vote.transactionIndex })}
      title={vote.swap ? swapTitle(vote.swap) : vote.effect}
      titleHook={{ "data-vote-effect": "" }}
      why={why}
      notice={notice}
      left={
        <>
          {vote.wallet === null && (
            <div className="flex flex-wrap items-center gap-3" data-vote-logged-out="">
              <p className="text-[14px] text-muted-foreground">{LOGGED_OUT_LINE}.</p>
              <ConnectWalletButton />
            </div>
          )}
          {summary && (
            <>
              <Seats seats={summary.seats} />
              <span data-vote-approvals="" className="text-[14px]">
                {summary.line}
              </span>
              {summary.note && <span className="text-[14px] text-muted-foreground">{summary.note}</span>}
            </>
          )}
          {cancelProgress && (
            <span data-vote-cancels="" className="text-[14px] text-muted-foreground">
              {cancelProgress}
            </span>
          )}
          {refunds && (
            <span data-refunds-off="" className="text-[14px] text-muted-foreground">
              {refunds}
            </span>
          )}
        </>
      }
      right={
        <>
          {refunds && vote.squadsUrl && (
            <a href={vote.squadsUrl} target="_blank" rel="noreferrer" data-refunds-link="" className={cn(BUTTON, SECONDARY)}>
              {TURN_ON_REFUNDS}
            </a>
          )}
          {buttons.map((b) => (
            <button
              key={b.id}
              type="button"
              {...(b.id === "fresh" ? { "data-vote-redraft-button": "" } : { "data-vote-action": b.id })}
              disabled={busy || reviewing}
              onClick={() => act(b.id)}
              className={cn(BUTTON, b.primary ? PRIMARY : SECONDARY)}
            >
              {b.label}
            </button>
          ))}
        </>
      }
      details={
        <Details>
          {vote.swap && (
            <span data-quote-time="">
              Price from Jupiter at {vote.swap.quotedAt}
              {minimumReceive ? ` · at least ${minimumReceive} or it doesn't run` : ""}
            </span>
          )}
          <span>
            Squads proposal #{vote.transactionIndex} · {vote.network} · squad {shortenAddress(vote.multisig)} · {status ?? "status unknown"}
          </span>
          <span className="flex flex-wrap gap-4">
            <a href={vote.explorerUrl} target="_blank" rel="noreferrer" data-explorer-link="" className={detailLink}>
              Solana Explorer ↗
            </a>
            {vote.squadsUrl && (
              <a href={vote.squadsUrl} target="_blank" rel="noreferrer" data-squads-link="" className={detailLink}>
                Squads app ↗
              </a>
            )}
          </span>
          {failure && (
            <span data-vote-failure="" className="[overflow-wrap:anywhere]">
              Last check failed: {failure.error}
              {failure.logs.length > 0 && <pre className="mt-1 max-h-40 overflow-auto bg-background p-2 text-[11px] leading-normal whitespace-pre-wrap">{failure.logs.join("\n")}</pre>}
            </span>
          )}
        </Details>
      }
      below={
        <>
          {walletBrowse && (
            <OpenInWallet
              path={votePagePath(vote.vault, vote.network, vote.draftId)}
              lead="No wallet in this browser. Open this vote in your wallet's browser to log in and sign:"
              orLead="Or open this vote in your wallet's browser to log in and sign:"
            />
          )}
          {reviewing && (
            <Review
              prepared={step.prepared}
              isSwap={vote.swap !== null}
              cancelAllowed={vote.rights.cancel.allowed}
              signing={step.kind === "signing"}
              busy={busy}
              onSign={() => sign(step.prepared)}
              onCancelProposal={() => prepare("cancel")}
              onClose={() => setStep({ kind: "idle" })}
            />
          )}
          {step.kind === "done" && (
            <p data-vote-done="" className="inline-flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
              {step.action === "cancel" && vote.proposal?.status === "Cancelled" ? CANCELLED_LINE : `${DONE[step.action]}: confirmed on ${vote.network}.`}
              <a href={step.sent.explorerUrl} target="_blank" rel="noreferrer" data-vote-tx="" className="inline-flex items-center gap-1 text-accent-text underline underline-offset-4">
                {shortenAddress(step.sent.signature, 6)}
                <ExternalLinkIcon className="size-3.5" />
              </a>
            </p>
          )}
          {error && (
            <p role="alert" data-vote-error="" className="text-[13px] font-medium text-accent-text">
              {error}
            </p>
          )}
        </>
      }
    />
  );
}
