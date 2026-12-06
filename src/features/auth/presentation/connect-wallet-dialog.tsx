"use client";

import { useEffect, useRef, useState } from "react";
import type { Wallet } from "@wallet-standard/base";
import { XIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import { OpenInWallet } from "./open-in-wallet";
import { WalletLoginError, logInWithWallet, useSolanaWallets, walletMono } from "./solana-wallets";

const MONO = "font-mono";
const GHOST = "grid size-7 cursor-pointer place-items-center border border-transparent bg-transparent text-muted-foreground hover:bg-raise hover:text-foreground";

type Phase = { step: "choose" } | { step: "sign"; wallet: Wallet; error: string | null };

/**
 * The canvas's "Connect wallet" artboard: step 1 lists the Solana wallets installed in this
 * browser (picking one moves on), step 2 waits for the wallet to sign the sign-in message (a
 * signature, not a transaction). Back returns to the list, Try again asks the wallet again, the
 * cross or Esc closes it.
 */
export function ConnectWalletDialog({ onClose, onLoggedIn }: { onClose: () => void; onLoggedIn: (wallet: string) => void }) {
  const wallets = useSolanaWallets();
  const [phase, setPhase] = useState<Phase>({ step: "choose" });
  const [picked, setPicked] = useState<string | null>(null);
  const attempt = useRef(0);
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [phase.step]);

  const sign = (wallet: Wallet) => {
    const mine = (attempt.current += 1);
    setPicked(wallet.name);
    setPhase({ step: "sign", wallet, error: null });
    logInWithWallet(wallet).then(
      (result) => {
        if (attempt.current === mine) onLoggedIn(result.wallet);
      },
      (error: unknown) => {
        if (attempt.current !== mine) return;
        setPhase({ step: "sign", wallet, error: error instanceof WalletLoginError ? error.message : "Couldn't log you in. Try again in a moment." });
      },
    );
  };
  const back = () => {
    attempt.current += 1;
    setPhase({ step: "choose" });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-background/85 px-6 pt-[140px] pb-12">
      <div className="t-band pointer-events-none absolute inset-0 opacity-[0.07] [mask-image:none]" aria-hidden />
      <div className="absolute inset-0" aria-hidden onClick={onClose} />
      <section
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={phase.step === "choose" ? "Connect a wallet" : "Sign a message"}
        className="relative flex w-[440px] max-w-full flex-col gap-[18px] border border-line-2 bg-card p-6 shadow-[0_30px_80px_rgba(0,0,0,0.7)]"
      >
        <div className="flex items-center">
          <h2 className="text-xl font-semibold tracking-[-0.01em]">{phase.step === "choose" ? "Connect a wallet" : `Sign in with ${phase.wallet.name}`}</h2>
          <div className="flex-1" />
          <button type="button" aria-label="Close" className={GHOST} onClick={onClose}>
            <XIcon className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
        <Steps current={phase.step === "choose" ? 1 : 2} />
        {phase.step === "choose" ? (
          <>
            <p className="text-[13.5px] text-muted-foreground">Thresh reads which Squads your wallet belongs to. It never asks to send anything.</p>
            <div role="radiogroup" aria-label="Installed wallets" className="flex flex-col gap-2">
              {wallets.length === 0 && <p className="border border-border px-3.5 py-4 text-[13.5px] text-muted-foreground">No Solana wallet found in this browser.</p>}
              {wallets.map((wallet, index) => {
                const checked = picked === wallet.name || (picked === null && index === 0);
                return (
                  <button
                    key={wallet.name}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    data-autofocus={checked ? "" : undefined}
                    onClick={() => sign(wallet)}
                    className={cn(
                      "flex h-[52px] cursor-pointer items-center gap-3 border bg-card px-3.5 text-foreground hover:bg-raise",
                      checked ? "border-primary shadow-[inset_0_0_0_1px_var(--primary)]" : "border-border hover:border-line-2",
                    )}
                  >
                    <WalletIcon wallet={wallet} />
                    <span className="flex-1 text-left text-[14.5px] font-medium">{wallet.name}</span>
                    <span className={cn(MONO, "border border-border px-1.5 py-0.5 text-[10.5px] tracking-[0.06em] text-muted-foreground")}>INSTALLED</span>
                  </button>
                );
              })}
            </div>
            <OpenInWallet lead="On a phone, open Thresh in your wallet's browser to log in:" orLead="Or open Thresh in your wallet's browser to log in:" />
            <p className="text-[12.5px] text-dim">
              Don&apos;t see yours? Thresh lists the Solana wallets installed in this browser. You can still paste a treasury address without connecting.
            </p>
          </>
        ) : (
          <>
            <p className="text-[13.5px] text-muted-foreground">Open {phase.wallet.name} and approve the sign-in message.</p>
            <div className="flex flex-col items-center gap-3.5 py-4">
              <div className="t-avatar grid size-16 place-items-center border border-primary/45" aria-hidden>
                <span className={cn(MONO, "bg-primary px-1 py-px text-[13px] text-primary-foreground")}>{walletMono(phase.wallet.name)}</span>
              </div>
              {!phase.error && (
                <div aria-hidden className="flex gap-1.5">
                  <span className="t-dot1 size-1.5 bg-primary" />
                  <span className="t-dot2 size-1.5 bg-primary" />
                  <span className="t-dot3 size-1.5 bg-primary" />
                </div>
              )}
            </div>
            {phase.error ? (
              <p role="alert" className="text-sm font-medium text-accent-text" data-login-error="">
                {phase.error}
              </p>
            ) : (
              <p className="text-sm font-medium" aria-live="polite">
                Waiting for your signature.
              </p>
            )}
            <p className="border border-border bg-background px-3 py-2.5 text-[13px] text-muted-foreground">This is a signature, not a transaction. It can&apos;t move funds.</p>
            <div className="flex gap-2">
              <button type="button" data-autofocus="" onClick={back} className="h-[34px] cursor-pointer border border-border bg-card px-3 text-[13px] text-foreground hover:border-line-2 hover:bg-[#1c1c1c]">
                Back
              </button>
              <div className="flex-1" />
              <button type="button" onClick={() => sign(phase.wallet)} className="h-[34px] cursor-pointer border border-transparent bg-transparent px-3 text-[13px] text-muted-foreground hover:bg-raise hover:text-foreground">
                Try again
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function Steps({ current }: { current: 1 | 2 }) {
  return (
    <div className="flex gap-6 border-b border-border pb-3.5">
      <Step n={1} label="Choose a wallet" active={current === 1} />
      <Step n={2} label="Sign a message" active={current === 2} />
    </div>
  );
}

function Step({ n, label, active }: { n: number; label: string; active: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 text-[13px]", active ? "text-foreground" : "text-dim")} aria-current={active ? "step" : undefined}>
      <span className={cn(MONO, "grid size-5 place-items-center border text-[11px]", active ? "border-primary text-accent-text" : "border-line-2 text-dim")}>{n}</span>
      {label}
    </span>
  );
}

/**
 * The wallet's own icon, which every Wallet Standard wallet ships as an image data URI. Falls back to
 * its two letters when there is no usable icon or it fails to load. An <img> never runs scripts
 * inside an SVG, and only data:image URIs are used, so nothing is fetched from elsewhere.
 */
function WalletIcon({ wallet }: { wallet: Wallet }) {
  const [broken, setBroken] = useState(false);
  const icon = typeof wallet.icon === "string" && wallet.icon.startsWith("data:image/") && !broken ? wallet.icon : null;
  if (icon) {
    // eslint-disable-next-line @next/next/no-img-element -- a data URI from the wallet; next/image adds nothing here
    return <img src={icon} alt="" aria-hidden width={30} height={30} className="size-[30px] shrink-0 object-contain" onError={() => setBroken(true)} />;
  }
  return (
    <span aria-hidden className={cn(MONO, "grid size-[30px] shrink-0 place-items-center border border-line-2 bg-raise text-[11px]")}>
      {walletMono(wallet.name)}
    </span>
  );
}
