import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { parseNetwork } from "@/features/treasury/domain/network";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { getServerLinkState } from "../application/server-telegram";
import { readBotUsername } from "../data/telegram-env";
import { LinkBanner } from "./link-banner";
import { LinkedBanner } from "./linked-banner";

/** The Telegram banner of the Alerts tab for the address and ?network= of the request. Reads the database per visit. */
export async function TelegramBannerRoute({
  params,
  searchParams,
}: {
  params: Promise<{ address: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { address } = await params;
  if (!isSolanaAddress(address)) notFound();
  const network = parseNetwork((await searchParams).network);
  await connection();

  let state: Awaited<ReturnType<typeof getServerLinkState>>;
  try {
    state = await getServerLinkState({ address, network });
  } catch {
    return <Message state="error">Couldn&apos;t load the Telegram link. Try again in a moment.</Message>;
  }
  if (state.status === "unwatched") {
    return (
      <Message state="unwatched">
        This treasury isn&apos;t watched yet, so there is no group to link.{" "}
        <Link href="/" className="text-foreground underline underline-offset-4">
          Paste its address on the home page
        </Link>{" "}
        to start watching it.
      </Message>
    );
  }
  if (state.status === "linked") {
    return <LinkedBanner address={address} network={network} chatTitle={state.chatTitle} botUsername={readBotUsername()} />;
  }
  return <LinkBanner address={address} network={network} />;
}

function Message({ state, children }: { state: string; children: React.ReactNode }) {
  return (
    <section data-testid="telegram-banner" data-state={state} className="rounded-xl border border-input bg-card px-[26px] py-6">
      <p className="text-[15px] text-muted-foreground">{children}</p>
    </section>
  );
}

export function TelegramBannerSkeleton() {
  return <div data-testid="telegram-banner" data-state="loading" className="min-h-[230px] rounded-xl border border-input bg-card" aria-busy="true" />;
}
