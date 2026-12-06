import { cn } from "@/lib/utils";

import { loadProposers, type ProposerView } from "../application/admin-data";
import { Chip, MONO_LABEL, SectionShell, Unreadable } from "./parts";

const TITLE = "Proposer wallets";
const DESCRIPTION = "Thresh's own wallets. It creates no proposals with them: a member creates each one and pays its rent.";

function ProposerCard({ proposer }: { proposer: ProposerView }) {
  const name = proposer.network === "mainnet" ? "Mainnet" : "Devnet";
  const chip = proposer.address === null ? <Chip tone="warm">not set</Chip>  : proposer.balanceUnreadable ? <Chip tone="warm">unreadable</Chip> : <Chip>ok</Chip>;
  return (
    <div className={cn("flex min-w-0 flex-col gap-2.5 border bg-card px-[18px] py-4 hover:border-line-2", "border-border")} data-proposer={proposer.network}>
      <div className="flex items-center gap-2">
        <span className={MONO_LABEL}>{name}</span>
        <div className="flex-1" />
        {chip}
      </div>
      {proposer.address === null ? (
        <span className="text-[13.5px] text-muted-foreground">No Thresh key is set for {name.toLowerCase()}.</span>
      ) : (
        <>
          <span className="font-mono text-[13px] text-muted-foreground tabular-nums">{proposer.address}</span>
          {proposer.sol === null ? (
            <span className="text-[13.5px] text-accent-text">Couldn&apos;t read the balance.</span>
          ) : (
            <span className={"text-[26px] font-semibold tracking-[-0.03em] tabular-nums text-foreground"}>
              {proposer.sol} <span className="font-mono text-[13px] font-normal text-dim">SOL</span>
            </span>
          )}
        </>
      )}
    </div>
  );
}

export async function ProposersSection() {
  let proposers: ProposerView[];
  try {
    proposers = await loadProposers();
  } catch {
    return <Unreadable title={TITLE} description={DESCRIPTION} />;
  }
  return (
    <SectionShell title={TITLE} description={DESCRIPTION}>
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(320px, 100%), 1fr))" }}>
        {proposers.map((p) => (
          <ProposerCard key={p.network} proposer={p} />
        ))}
      </div>
    </SectionShell>
  );
}
