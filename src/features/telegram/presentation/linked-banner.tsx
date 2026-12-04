"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { BTN_DEFAULT } from "@/features/rules/presentation/buttons";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { unlinkTelegramAction } from "./actions";
import { BannerCard } from "./banner-card";

/** The banner once a group is linked: its name and an Unlink button. */
export function LinkedBanner({
  address,
  network,
  chatTitle,
  botUsername,
}: {
  address: string;
  network: SolanaNetwork;
  chatTitle: string;
  botUsername: string;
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
    <BannerCard state="linked">
      <div className="flex flex-col gap-1.5">
        <span className="font-mono text-xs tracking-wide text-primary uppercase">Telegram</span>
        <h2 className="text-[22px] font-bold tracking-tight" data-testid="linked-title">
          Linked to {chatTitle}
        </h2>
        <p className="max-w-[560px] leading-normal text-muted-foreground">
          Members can mention @{botUsername} in the group to ask about this treasury. Payment, price and rule alerts will post there too. It still can&apos;t move money.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" data-testid="unlink-telegram" className={BTN_DEFAULT} onClick={unlink} disabled={pending}>
          {pending ? "Unlinking…" : "Unlink"}
        </button>
        {error && <span className="text-[13px] text-destructive">{error}</span>}
      </div>
    </BannerCard>
  );
}
