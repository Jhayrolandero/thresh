"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ExternalLinkIcon } from "lucide-react";

import { ConnectWalletButton } from "@/features/auth/presentation/connect-wallet-button";
import { sessionVersion, useSessionVersion } from "@/features/auth/presentation/session-signal";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import type { CreatedProposal, PreparedCreateView } from "../application/create-proposal";
import { CREATE_LOGGED_OUT_LINE } from "../domain/vote-suggestion";
import { prepareCreateAction, submitCreateAction, suggestionStateAction, type CreatePanelState } from "./create-actions";
import { SignVoteError, prepareWallets, signVoteTransaction } from "./sign-vote";
import { CreateReview } from "./create-review";
import { BUTTON, PRIMARY } from "./vote-styles";

type Step = { kind: "idle" } | { kind: "review"; prepared: PreparedCreateView } | { kind: "signing"; prepared: PreparedCreateView } | { kind: "done"; created: CreatedProposal };

/**
 * "Create this proposal" under Thresh's suggestion (Level 1), for the logged-in wallet: a member with Propose
 * permission sees the button; anyone else sees why not, in words. Tapping it builds the proposal on the server from a
 * fresh Jupiter quote (no key), shows it for review with what it costs, then the member's wallet signs it in the
 * browser and the server sends it only if it is that same transaction at the multisig's next index. If someone created
 * another proposal first, it says so and builds it again.
 */
export function CreatePanel({ suggestionId, initial, className }: { suggestionId: string; initial?: CreatePanelState; className?: string }) {
  const router = useRouter();
  const session = useSessionVersion();
  const [state, setState] = useState<CreatePanelState | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [pending, start] = useTransition();

  // Read on mount (the card has no server state), and again after a login or logout.
  useEffect(() => {
    let live = true;
    suggestionStateAction({ suggestionId }).then((result) => {
      if (!live) return;
      if (result.ok) setState(result.data);
      else setError(result.error);
      setStep({ kind: "idle" });
    });
    return () => {
      live = false;
    };
  }, [suggestionId, session]);

  useEffect(() => {
    void prepareWallets();
  }, []);

  const prepare = (lead: string | null = null) =>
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
    });

  const sign = (prepared: PreparedCreateView) =>
    start(async () => {
      if (!state?.view.wallet) return;
      const at = sessionVersion();
      setError(null);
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
        // A stale index or an expired review: build it again at once (never a transaction for a stale index).
        if (result.rebuild) return prepare(result.error);
        return setError(result.error);
      }
      setStep({ kind: "done", created: result.data });
      router.refresh();
    });

  if (!state) {
    return <div data-create-panel="" className={cn("border border-border bg-raise px-3.5 py-3 text-[13px] text-muted-foreground", className)}>{error ?? "Reading the Squad on chain…"}</div>;
  }
  const { view } = state;
  const busy = pending || step.kind === "signing";
  const reviewing = step.kind === "review" || step.kind === "signing";

  return (
    <div data-create-panel="" className={cn("flex flex-col gap-3 border border-border bg-raise px-3.5 py-3", className)} aria-busy={busy || undefined}>
      {view.wallet === null ? (
        <div className="flex flex-wrap items-center gap-3" data-create-logged-out="">
          <p className="text-[13px] text-muted-foreground">{CREATE_LOGGED_OUT_LINE}.</p>
          <ConnectWalletButton />
        </div>
      ) : view.create.allowed ? (
        step.kind !== "done" && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[12.5px] text-dim">Creating as {shortenAddress(view.wallet)}</span>
            <button type="button" data-create-proposal="" disabled={busy || reviewing} onClick={() => prepare()} className={cn(BUTTON, PRIMARY)}>
              Create this proposal
            </button>
          </div>
        )
      ) : (
        <p data-create-reason="" className="text-[13px] text-muted-foreground">
          {view.create.reason}
        </p>
      )}

      {reviewing && (
        <CreateReview prepared={step.prepared} signing={step.kind === "signing"} busy={busy} onSign={() => sign(step.prepared)} onClose={() => setStep({ kind: "idle" })} />
      )}

      {step.kind === "done" && (
        <p data-create-done="" className="inline-flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
          Proposal created on {view.suggestion.network}: members vote on it now.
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
    </div>
  );
}
