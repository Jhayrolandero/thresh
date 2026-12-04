import { Suspense } from "react";
import Link from "next/link";
import { PlusIcon } from "lucide-react";
import { connection } from "next/server";

import { watchHref } from "@/features/agent/domain/onboarding";
import { listWatchedTreasuries } from "@/features/rules/application/server-rules";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";

import { LogoMark } from "./logo-mark";
import { TreasurySearch } from "./treasury-search";
import type { SearchableTreasury } from "./treasury-search-match";

/** The search with the watched treasuries it can jump to. Without them (still loading, or no database) it still takes a pasted address. */
async function WatchedSearch() {
  await connection();
  const watched = await listWatchedTreasuries().catch(() => []);
  const treasuries: SearchableTreasury[] = watched.map((t) => ({
    label: t.label ?? "Unnamed treasury",
    address: t.address,
    href: watchHref(t),
  }));
  return <TreasurySearch treasuries={treasuries} />;
}

/** The 48px top bar: logo, search, New treasury. */
export function TopBar() {
  return (
    <header className="flex h-12 shrink-0 items-center gap-6 border-b border-border bg-background px-4">
      <Link href="/" aria-label="Thresh home" className="flex items-center gap-2.5 text-[15px] font-semibold tracking-[-0.01em] text-foreground">
        <LogoMark />
        <span>Thresh</span>
      </Link>
      <div className="flex min-w-0 flex-1 justify-center">
        <Suspense fallback={<TreasurySearch treasuries={[]} />}>
          <WatchedSearch />
        </Suspense>
      </div>
      <Link href="/" className={cn(buttonVariants({ variant: "secondary" }), "h-8 gap-1.5 px-3 text-[13px]")}>
        <PlusIcon className="size-3.5" strokeWidth={1.75} />
        New treasury
      </Link>
    </header>
  );
}
