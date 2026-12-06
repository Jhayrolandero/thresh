import type { ReactNode } from "react";

import { parseNetwork } from "@/features/treasury/domain/network";

import { VIEW_REFUSED_LINE } from "../domain/edit-rights";
import { readServerSession } from "../application/server-auth";
import { isMember } from "../application/server-member";
import { EditLockedNote } from "./edit-locked-note";

/**
 * Shows its children (the Rules or Alerts page) to a member of the treasury's Squad only; anyone else
 * gets one line and, logged out, Connect wallet. The children are not rendered, so nothing they read is fetched.
 */
export async function MemberOnly({
  params,
  searchParams,
  children,
}: {
  params: Promise<{ address: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  children: ReactNode;
}) {
  const { address } = await params;
  const network = parseNetwork((await searchParams).network);
  if (await isMember(address, network)) return children;
  const loggedIn = (await readServerSession()) !== null;
  return (
    <div className="flex flex-1 items-center justify-center py-24" data-member-only="">
      <EditLockedNote loggedIn={loggedIn} reason={VIEW_REFUSED_LINE} className="max-w-md justify-center" />
    </div>
  );
}
