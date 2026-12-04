"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { BTN_DEFAULT } from "@/features/rules/presentation/buttons";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { unlinkTelegramAction } from "./actions";
import { cn } from "@/lib/utils";

import { EditLockedNote } from "@/features/auth/presentation/edit-locked-note";

import { BannerCard } from "./banner-card";
import { TelegramIcon } from "./telegram-icon";

/** The banner once a group is linked: its name and an Unlink button. */
export function LinkedBanner({
  address,
  network,
  chatTitle,
  botUsername,
  canEdit,
  loggedIn,
  checkFailed = false,
}: {
  address: string;
  network: SolanaNetwork;
  chatTitle: string;
  botUsername: string;
  /** Unlink is a change: a member of the treasury's Squad only. */
  canEdit: boolean;
  loggedIn: boolean;
  checkFailed?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function unlink() {
    setError(null);
    startTransition(async () => {
      const result = await unlinkTelegramAction({ address, network });
      if (!result.ok) return setError(result.error);
      router.refresh();
    });
  }

  return (
    <BannerCard state="linked" variant="linked">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-3.5">
          <span className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.08em] text-accent-text uppercase">
            <TelegramIcon size={13} color="currentColor" />
            Telegram
          </span>
          <h2 className="text-[22px] font-semibold tracking-[-0.015em]" data-testid="linked-title">
            Linked to {chatTitle}
          </h2>
          <p className="max-w-[560px] text-[14.5px] text-muted-foreground">
            Members can mention @{botUsername} in the group to ask about this treasury. Payment, price and rule alerts will post there too. It still can&apos;t move money.
          </p>
        </div>
        {canEdit ? (
          <div className="flex flex-col items-end gap-2">
            {error && <span className="text-[13px] text-down">{error}</span>}
            <button type="button" data-testid="unlink-telegram" className={cn(BTN_DEFAULT, "h-9 px-4")} onClick={unlink} disabled={pending}>
              {pending ? "Unlinking…" : "Unlink"}
            </button>
          </div>
        ) : (
          <EditLockedNote loggedIn={loggedIn} checkFailed={checkFailed} />
        )}
      </div>
    </BannerCard>
  );
}
