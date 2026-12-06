import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { parseNetwork } from "@/features/treasury/domain/network";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { countRules } from "../application/treasury-rules";
import { getServerTreasuryRules } from "../application/server-rules";
import { editAccess, readServerSession } from "@/features/auth/application/server-auth";
import { getDraftAvailability, getOpenDrafts, getOpenSuggestions } from "@/features/vote-drafts/application/server-vote-drafts";
import { getLastCheckedAt } from "@/features/watch/application/server-alerts";
import { watchIntervalMs, watchIntervalPhrase } from "@/features/watch/domain/watch-interval";

import { RulesBoard, type DraftingView } from "./rules-board";

/** The Rules tab for the address and ?network= of the request: every rule, checked now. */
export async function RulesRoute({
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

  let rules: Awaited<ReturnType<typeof getServerTreasuryRules>>;
  try {
    rules = await getServerTreasuryRules({ address, network });
  } catch {
    return <Message>Couldn&apos;t load the rules. Try again in a moment.</Message>;
  }
  if (!rules) {
    return (
      <Message>
        This treasury isn&apos;t watched yet, so it has no rules.{" "}
        <Link href="/" className="text-foreground underline underline-offset-4">
          Paste its address on the home page
        </Link>{" "}
        and pick rules to start watching it.
      </Message>
    );
  }
  const session = await readServerSession();
  const [drafting, lastTickAt, access] = await Promise.all([
    draftingFor(rules),
    getLastCheckedAt({ address, network }),
    editAccess(session?.wallet ?? null, rules.treasury),
  ]);
  return (
    <RulesBoard
      address={address}
      network={network}
      rows={rules.rows}
      counts={countRules(rules.rows)}
      checkedAt={rules.checkedAt}
      drafting={drafting}
      lastTickAt={lastTickAt}
      pace={watchIntervalPhrase(watchIntervalMs(process.env.WATCH_INTERVAL_MS))}
      canEdit={access.canEdit}
      checkFailed={access.checkFailed}
      loggedIn={session !== null}
    />
  );
}

/**
 * Squads votes: available on a Squads (devnet or mainnet) where Thresh can propose and nothing more, or (mainnet) as
 * a suggestion a member creates where Thresh can't create it itself; the open ones show under their broken rule.
 */
async function draftingFor(rules: NonNullable<Awaited<ReturnType<typeof getServerTreasuryRules>>>): Promise<DraftingView> {
  const availability = await getDraftAvailability(rules.treasury);
  if (!availability.available) return availability;
  const broken = rules.rows.filter((r) => r.result?.status === "broken").map((r) => r.id);
  const [drafts, suggestions] = await Promise.all([getOpenDrafts(rules.treasury, broken, availability.threshold, availability.voters), getOpenSuggestions(rules.treasury, broken)]);
  return { available: true, drafts, suggestions };
}

function Message({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center py-24" data-rules-message="">
      <p className="max-w-md text-center text-[15px] text-muted-foreground">{children}</p>
    </div>
  );
}

export function RulesSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true">
      <div className="t-shimmer h-9 w-40" />
      <div className="h-64 border border-border" />
    </div>
  );
}
