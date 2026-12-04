"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, CopyIcon } from "lucide-react";

import { BTN_DEFAULT, BTN_PRIMARY } from "@/features/rules/presentation/buttons";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { cn } from "@/lib/utils";

import { EditLockedNote } from "@/features/auth/presentation/edit-locked-note";

import { issueLinkCodeAction } from "./actions";
import { BannerCard } from "./banner-card";
import { TelegramIcon } from "./telegram-icon";

/** While a code is live the page asks the server whether the group has linked yet. */
const POLL_MS = 4000;

type Code = { code: string; deepLink: string; command: string; expiresAt: number };
type Phase = { kind: "loading" } | { kind: "ready"; code: Code } | { kind: "failed"; error: string };

export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * HFAlerts' banner, unlinked: "Add to a Telegram group" opens the bot with a
 * one-time code; "/link <code>" with Copy and a live countdown is the fallback.
 * A fresh code is requested when the banner opens and when the last one ran out.
 */
export function LinkBanner({
  address,
  network,
  canEdit,
  loggedIn,
  checkFailed = false,
}: {
  address: string;
  network: SolanaNetwork;
  canEdit: boolean;
  loggedIn: boolean;
  checkFailed?: boolean;
}) {
  // A /link code is issued to a member only (brief): others see why, and no code is asked for.
  if (!canEdit) {
    return (
      <BannerCard state="locked">
        <BannerIntro />
        <EditLockedNote loggedIn={loggedIn} checkFailed={checkFailed} />
      </BannerCard>
    );
  }
  return <CodeBanner address={address} network={network} />;
}

function BannerIntro() {
  return (
    <>
      <span className="font-mono text-[11px] tracking-[0.08em] text-accent-text uppercase">Telegram</span>
      <h2 className="text-[22px] font-semibold tracking-[-0.015em]">Get alerts in your Telegram group</h2>
      <p className="max-w-[560px] text-[14.5px] text-muted-foreground">
        The agent posts payments out, big price moves and broken rules to your group. Anyone in the group can ask it questions. It still can&apos;t move money.
      </p>
    </>
  );
}

function CodeBanner({ address, network }: { address: string; network: SolanaNetwork }) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Each attempt asks once; a newer attempt (React's dev double-run, or "Get a new code") owns the screen.
  useEffect(() => {
    let current = true;
    void issueLinkCodeAction({ address, network }).then((result) => {
      if (!current) return;
      if (!result.ok) return setPhase({ kind: "failed", error: result.error });
      const { code, deepLink, command, expiresInMs } = result.data;
      const received = Date.now();
      setNow(received);
      setPhase({ kind: "ready", code: { code, deepLink, command, expiresAt: received + expiresInMs } });
    });
    return () => {
      current = false;
    };
  }, [address, network, attempt]);

  function getNewCode() {
    setPhase({ kind: "loading" });
    setAttempt((n) => n + 1);
  }

  const code = phase.kind === "ready" ? phase.code : null;
  const remaining = code ? code.expiresAt - now : 0;
  const expired = code !== null && remaining <= 0;

  useEffect(() => {
    if (!code || expired) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => router.refresh(), POLL_MS);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [code, expired, router]);

  async function copy() {
    if (!code) return;
    await navigator.clipboard.writeText(code.command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <BannerCard state={phase.kind === "ready" ? (expired ? "expired" : "ready") : phase.kind}>
      <BannerIntro />

      <div className="flex flex-wrap items-center gap-3.5">
        {code && !expired ? (
          <a
            href={code.deepLink}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="add-to-telegram"
            className={cn(BTN_PRIMARY, "h-[38px] px-4 font-semibold")}
          >
            <TelegramIcon size={16} color="#0a0a0a" />
            Add to a Telegram group
          </a>
        ) : (
          <button type="button" disabled data-testid="add-to-telegram" className={cn(BTN_PRIMARY, "h-[38px] px-4 font-semibold")}>
            <TelegramIcon size={16} color="#0a0a0a" />
            Add to a Telegram group
          </button>
        )}
        <span className="max-w-[300px] text-[12.5px] text-dim">Opens Telegram and lets you pick a group. You need to be an admin of that group.</span>
      </div>

      <div className="h-px bg-border" />
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <span className="font-mono text-[11px] tracking-[0.08em] text-foreground uppercase">Bot already in the group? Send this there</span>
          {code && (
            <span data-testid="link-countdown" className="text-xs text-dim">
              {expired ? "Expired" : `one use · expires in ${formatCountdown(remaining)}`}
            </span>
          )}
        </div>
        <div className="flex max-w-[520px] items-center gap-2.5 border border-border p-2 pl-3.5">
          {phase.kind === "failed" ? (
            <span className="flex-1 text-[13px] text-down" data-testid="link-error">
              {phase.error}
            </span>
          ) : (
            <span
              data-testid="link-code"
              className={cn("flex-1 font-mono text-[15px] whitespace-nowrap text-accent-text", (!code || expired) && "opacity-50", expired && "line-through")}
            >
              {code ? code.command : "/link ····-····"}
            </span>
          )}
          {expired || phase.kind === "failed" ? (
            <button type="button" className={cn(BTN_DEFAULT, "h-8 px-3 text-[13px]")} onClick={getNewCode}>
              Get a new code
            </button>
          ) : (
            <button type="button" className={cn(BTN_DEFAULT, "h-8 px-3 text-[13px]")} onClick={copy} disabled={!code}>
              {copied ? <CheckIcon className="!size-[13px]" /> : <CopyIcon className="!size-[13px]" />}
              {copied ? "Copied" : "Copy"}
            </button>
          )}
        </div>
      </div>
    </BannerCard>
  );
}
