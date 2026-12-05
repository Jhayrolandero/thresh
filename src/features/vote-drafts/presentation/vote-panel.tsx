"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ExternalLinkIcon } from "lucide-react";

import { ConnectWalletButton } from "@/features/auth/presentation/connect-wallet-button";
import { OpenInWallet } from "@/features/auth/presentation/open-in-wallet";
import { sessionVersion, useSessionVersion } from "@/features/auth/presentation/session-signal";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import type { PreparedVote, SubmittedVote } from "../application/vote-on-draft";
import { isOpen, votePagePath } from "../domain/vote-draft";
import { LOGGED_OUT_LINE, VOTE_ACTIONS, type VoteAction } from "../domain/vote-rights";
import { syncPanel } from "./panel-sync";
import { SignVoteError, prepareWallets, signVoteTransaction } from "./sign-vote";
import { prepareVoteAction, submitVoteAction, voteStateAction, type VotePanelState } from "./vote-actions";

const CAP = "font-mono text-[11px] tracking-[0.08em] uppercase text-dim";
const BUTTON = "inline-flex h-[30px] cursor-pointer items-center gap-1.5 border px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY = "border-primary bg-primary text-primary-foreground hover:bg-primary/90";
const SECONDARY = "border-border bg-card hover:border-line-2 hover:bg-raise";
const LABEL: Record<VoteAction, string> = { approve: "Approve", reject: "Reject", execute: "Execute" };
const DONE: Record<VoteAction, string> = { approve: "Approved", reject: "Rejected", execute: "Executed" };

type Step = { kind: "idle" } | { kind: "review"; prepared: PreparedVote } | { kind: "signing"; prepared: PreparedVote } | { kind: "done"; action: VoteAction; sent: SubmittedVote };

/**
 * Approve, Reject and Execute for the logged-in wallet, on the vote page and
 * under every proposal card. The vote is read on chain (who approved, of how
 * many); each action is built and simulated on the server with no key, shown,
 * then signed by the logged-in wallet in the browser and sent by the server
 * only if it is that same vote. Logged out it asks for a member wallet.
 * `walletBrowse` (the vote page): on a phone with no wallet, offer to reopen
 * the vote in Phantom's or Solflare's browser.
 */
export function VotePanel({ draftId, initial, walletBrowse = false, className }: { draftId: string; initial?: VotePanelState; walletBrowse?: boolean; className?: string }) {
  const router = useRouter();
  const [state, setState] = useState<VotePanelState | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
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
      setStep({ kind: "review", prepared: result.data });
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
        return setError(result.error);
      }
      setStep({ kind: "done", action: prepared.action, sent: result.data });
      const fresh = await reload();
      // The page's own data catches up while the vote is open. A closed one (executed, rejected) drops off the Rules
      // tab on refresh, which would take this panel and its transaction link with it: that waits for the next visit.
      if (fresh?.vote.proposal && isOpen(fresh.vote.proposal.status)) router.refresh();
    });

  if (!state) {
    return (
      <div data-vote-panel="" className={cn("border border-border bg-raise px-3.5 py-3 text-[13px] text-muted-foreground", className)}>
        {error ?? "Reading the vote on chain…"}
      </div>
    );
  }
  const { vote } = state;
  const reasons = [...new Set(VOTE_ACTIONS.flatMap((a) => (vote.rights[a].allowed ? [] : [vote.rights[a].reason])))];
  const busy = pending || step.kind === "signing";

  return (
    <div data-vote-panel="" data-vote-status={vote.proposal?.status ?? "Unknown"} className={cn("flex flex-col gap-3 border border-border bg-raise px-3.5 py-3", className)} aria-busy={busy || undefined}>
      <div className="flex flex-wrap items-start gap-5">
        <div className="flex flex-col gap-0.5">
          <span className={CAP}>Votes</span>
          <span data-vote-approvals="" className="font-mono text-[13px]">
            {vote.proposal ? vote.proposal.approvedBy.length : "?"} of {vote.threshold ?? "?"}
          </span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={CAP}>Approved by</span>
          <span data-vote-approved-by="" className="font-mono text-[12.5px] text-muted-foreground [overflow-wrap:anywhere]">
            {vote.proposal && vote.proposal.approvedBy.length > 0 ? vote.proposal.approvedBy.map((k) => shortenAddress(k)).join(", ") : "nobody yet"}
            {vote.proposal && vote.proposal.rejectedBy.length > 0 ? ` · rejected by ${vote.proposal.rejectedBy.map((k) => shortenAddress(k)).join(", ")}` : ""}
          </span>
        </div>
      </div>

      {vote.wallet === null ? (
        <div className="flex flex-wrap items-center gap-3" data-vote-logged-out="">
          <p className="text-[13px] text-muted-foreground">{LOGGED_OUT_LINE}.</p>
          <ConnectWalletButton />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[12.5px] text-dim">Voting as {shortenAddress(vote.wallet)}</span>
            {VOTE_ACTIONS.map((action) => (
              <button
                key={action}
                type="button"
                data-vote-action={action}
                disabled={busy || step.kind === "review" ? true : !vote.rights[action].allowed}
                title={vote.rights[action].allowed ? undefined : vote.rights[action].reason}
                onClick={() => prepare(action)}
                className={cn(BUTTON, action === "approve" ? PRIMARY : SECONDARY)}
              >
                {LABEL[action]}
              </button>
            ))}
          </div>
          {reasons.length > 0 && step.kind !== "review" && step.kind !== "signing" && (
            <ul className="flex flex-col gap-0.5 text-[12.5px] text-dim" data-vote-reasons="">
              {reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
        </>
      )}

      {walletBrowse && (
        <OpenInWallet
          path={votePagePath(vote.vault, vote.network, vote.draftId)}
          lead="No wallet in this browser. Open this vote in your wallet's browser to log in and sign:"
          orLead="Or open this vote in your wallet's browser to log in and sign:"
        />
      )}

      {(step.kind === "review" || step.kind === "signing") && <Review prepared={step.prepared} signing={step.kind === "signing"} busy={busy} onSign={() => sign(step.prepared)} onCancel={() => setStep({ kind: "idle" })} />}

      {step.kind === "done" && (
        <p data-vote-done="" className="inline-flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
          {DONE[step.action]}: confirmed on {vote.network}.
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
    </div>
  );
}

/** The transaction before the wallet signs it: what it does, who pays, and its simulation. */
function Review({ prepared, signing, busy, onSign, onCancel }: { prepared: PreparedVote; signing: boolean; busy: boolean; onSign: () => void; onCancel: () => void }) {
  const { simulation } = prepared;
  return (
    <div data-vote-review="" data-simulation={simulation.ok ? "ok" : "failed"} className="flex flex-col gap-2 border border-line-2 bg-card px-3.5 py-3">
      <span className={CAP}>Review before signing</span>
      <p className="text-[13.5px] font-medium">{prepared.summary}</p>
      <p className="font-mono text-[12px] text-muted-foreground">Fee paid by {shortenAddress(prepared.feePayer)} · simulated now: {simulation.ok ? `ok${simulation.unitsConsumed !== null ? ` · ${simulation.unitsConsumed.toLocaleString("en-US")} compute units` : ""}` : `failed (${simulation.error})`}</p>
      {!simulation.ok && simulation.logs.length > 0 && <pre className="max-h-40 overflow-auto bg-background p-2 text-[11px] text-dim">{simulation.logs.join("\n")}</pre>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" data-vote-sign="" disabled={busy || !simulation.ok} onClick={onSign} className={cn(BUTTON, PRIMARY)}>
          {signing ? "Waiting for your wallet…" : "Sign with wallet"}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={cn(BUTTON, SECONDARY)}>
          Cancel
        </button>
        {!simulation.ok && <span className="text-[12.5px] text-dim">It would fail on chain as it stands, so it can&apos;t be signed.</span>}
      </div>
    </div>
  );
}
