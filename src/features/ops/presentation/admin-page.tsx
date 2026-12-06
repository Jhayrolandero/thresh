import { Suspense } from "react";
import { connection } from "next/server";

import { parseAdminQuery } from "../domain/admin-query";
import { requireAdmin } from "../application/server-admin";
import { AiModelsSection } from "./ai-models-section";
import { ActivitySection } from "./activity-section";
import { AlertsSection } from "./alerts-section";
import { DraftsSection } from "./drafts-section";
import { HeliusSection } from "./helius-section";
import { KeySection } from "./key-section";
import { SectionSkeleton } from "./parts";
import { ProposersSection } from "./proposers-section";
import { SetupSection } from "./setup-section";
import { TelegramSection } from "./telegram-section";
import { UsersSection } from "./users-section";
import { WatchSection } from "./watch-section";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function PageHeader() {
  return (
    <div className="flex flex-col gap-1.5 border-b border-border px-7 pt-7 pb-5">
      <div className="flex items-center gap-2.5">
        <span className="font-mono text-[11px] tracking-[0.08em] text-accent-text uppercase">Operator</span>
        <span className="t-dither inline-block h-2 w-12" aria-hidden />
      </div>
      <h1 className="text-[26px] leading-[1.15] font-semibold tracking-[-0.02em]">Admin</h1>
      <p className="text-[13.5px] text-muted-foreground">
        Everyone using Thresh, and how the app is running. Only wallets in <span className="font-mono text-[12.5px] text-foreground tabular-nums">ADMIN_WALLETS</span> see this page.
      </p>
    </div>
  );
}

/**
 * The gate comes first: requireAdmin() ends a non-admin in a 404 before any section below is even
 * created, so no section's query runs for them. Each section then loads on its own.
 */
async function AdminContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  await requireAdmin();
  const query = parseAdminQuery(await searchParams);
  return (
    <>
      <PageHeader />
      <div className="flex flex-col gap-9 px-7 pt-7 pb-10">
        <div id="users" className="scroll-mt-6">
          <Suspense fallback={<SectionSkeleton title="Users" />}>
            <UsersSection query={query} />
          </Suspense>
        </div>
        <div id="activity" className="scroll-mt-6">
          <Suspense fallback={<SectionSkeleton title="Recent activity" />}>
            <ActivitySection query={query} />
          </Suspense>
        </div>
        <div id="watch" className="scroll-mt-6">
          <Suspense fallback={<SectionSkeleton title="Watch loop" />}>
            <WatchSection />
          </Suspense>
        </div>
        <div id="alerts" className="scroll-mt-6">
          <Suspense fallback={<SectionSkeleton title="Alerts to Telegram" />}>
            <AlertsSection />
          </Suspense>
        </div>
        <div id="telegram" className="scroll-mt-6">
          <Suspense fallback={<SectionSkeleton title="Telegram" />}>
            <TelegramSection />
          </Suspense>
        </div>
        <div id="drafts" className="scroll-mt-6">
          <Suspense fallback={<SectionSkeleton title="Vote drafts" />}>
            <DraftsSection />
          </Suspense>
        </div>
        <div id="ai-models" className="scroll-mt-6">
          <Suspense fallback={<SectionSkeleton title="AI models" />}>
            <AiModelsSection />
          </Suspense>
        </div>
        <div id="proposers" className="scroll-mt-6">
          <Suspense fallback={<SectionSkeleton title="Proposer wallets" />}>
            <ProposersSection />
          </Suspense>
        </div>
        <div id="coingecko-key" className="scroll-mt-6">
          <Suspense fallback={<SectionSkeleton title="CoinGecko key" />}>
            <KeySection />
          </Suspense>
        </div>
        <div id="helius" className="scroll-mt-6">
          <Suspense fallback={<SectionSkeleton title="Helius" />}>
            <HeliusSection />
          </Suspense>
        </div>
        <div id="setup" className="scroll-mt-6">
          <SetupSection />
        </div>
      </div>
    </>
  );
}

export function AdminPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={null}>
      <AdminContent searchParams={searchParams} />
    </Suspense>
  );
}
