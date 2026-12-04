import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { parseNetwork } from "@/features/treasury/domain/network";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { countRules } from "../application/treasury-rules";
import { getServerTreasuryRules } from "../application/server-rules";
import { getDraftAvailability, getOpenDrafts } from "@/features/vote-drafts/application/server-vote-drafts";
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
  const [drafting, lastTickAt] = await Promise.all([draftingFor(rules), getLastCheckedAt({ address, network })]);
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
    />
  );
}

/** Squads votes: available on a Squads (devnet or mainnet) where Thresh can propose and nothing more; the open ones show under their rule. */
async function draftingFor(rules: NonNullable<Awaited<ReturnType<typeof getServerTreasuryRules>>>): Promise<DraftingView> {
  const availability = await getDraftAvailability(rules.treasury);
  if (!availability.available) return availability;
  const broken = rules.rows.filter((r) => r.result?.status === "broken").map((r) => r.id);
  return { available: true, drafts: await getOpenDrafts(rules.treasury, broken, availability.threshold) };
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
    <div className="flex flex-col gap-6 py-6" aria-busy="true">
      <div className="h-9 w-40 rounded bg-secondary" />
      <div className="h-64 rounded-[10px] border border-input" />
    </div>
  );
}
