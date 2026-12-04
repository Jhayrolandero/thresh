import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { parseNetwork } from "@/features/treasury/domain/network";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { editAccess, readServerSession } from "@/features/auth/application/server-auth";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";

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
  // Linking or unlinking a group is a change: a member of the treasury's Squad only.
  const session = await readServerSession();
  const treasury = await new TreasuryRepository(createServerDb()).get(address, network).catch(() => null);
  const rights = treasury ? await editAccess(session?.wallet ?? null, treasury) : { canEdit: false, checkFailed: false };
  const access = { ...rights, loggedIn: session !== null };
  if (state.status === "linked") {
    return <LinkedBanner address={address} network={network} chatTitle={state.chatTitle} botUsername={readBotUsername()} {...access} />;
  }
  return <LinkBanner address={address} network={network} {...access} />;
}

function Message({ state, children }: { state: string; children: React.ReactNode }) {
  return (
    <section data-testid="telegram-banner" data-state={state} className="border border-border bg-card p-6">
      <p className="text-[14.5px] text-muted-foreground">{children}</p>
    </section>
  );
}

export function TelegramBannerSkeleton() {
  return <div data-testid="telegram-banner" data-state="loading" className="t-shimmer min-h-[220px] border border-border" aria-busy="true" />;
}
