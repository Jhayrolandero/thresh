import { Suspense } from "react";

import { readMemberNetworks } from "@/features/auth/application/server-member";

import { TreasuryTabs } from "./treasury-tabs";

async function ResolvedTabs({ address }: { address: string }) {
  return <TreasuryTabs address={address} members={await readMemberNetworks(address)} />;
}

/** The treasury's tabs. Until membership is read only Dashboard shows, so the members-only tabs never flash for a visitor who can't see them. */
export function MemberTabs({ address }: { address: string }) {
  return (
    <Suspense fallback={<TreasuryTabs address={address} members={{}} />}>
      <ResolvedTabs address={address} />
    </Suspense>
  );
}
