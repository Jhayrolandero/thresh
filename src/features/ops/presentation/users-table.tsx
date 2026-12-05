"use client";

import { Fragment, useState } from "react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import type { UserView } from "../application/admin-views";
import { EmptyRow, MONO_LABEL, Num, TableCard, Td, Th } from "./parts";

/** One page of the Users table: a row opens to that wallet's last actions (already loaded with the page, never fetched by the browser). */
export function UsersTable({ users, searching }: { users: UserView[]; searching: boolean }) {
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div data-admin-users="">
      <TableCard caption="Users by wallet" minWidth={900}>
        <thead>
          <tr>
            <Th>Wallet</Th>
            <Th>First seen</Th>
            <Th>Last seen</Th>
            <Th>Logins</Th>
            <Th>Treasuries edited</Th>
            <Th>Rules added</Th>
            <Th>Telegram groups</Th>
          </tr>
        </thead>
        <tbody>
          {users.length === 0 && <EmptyRow columns={7}>{searching ? "No wallet matches that search." : "No one has logged in yet."}</EmptyRow>}
          {users.map((user) => {
            const expanded = open === user.wallet;
            const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
            return (
              <Fragment key={user.wallet}>
                <tr className="hover:bg-raise" data-user-row={user.wallet}>
                  <Td>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={`Show last actions for ${user.short}`}
                      onClick={() => setOpen(expanded ? null : user.wallet)}
                      className="inline-flex h-7 cursor-pointer items-center gap-2 border border-transparent px-1 font-mono text-[12.5px] text-foreground hover:bg-raise"
                    >
                      <Chevron className="size-[13px] shrink-0" strokeWidth={1.75} aria-hidden />
                      {user.short}
                    </button>
                  </Td>
                  <Td>
                    <Num muted className="text-xs">
                      {user.firstSeen}
                    </Num>
                  </Td>
                  <Td>
                    <Num>{user.lastSeen}</Num>
                  </Td>
                  <Td>
                    <Num>{user.logins}</Num>
                  </Td>
                  <Td>{user.edited}</Td>
                  <Td>
                    <Num>{user.rulesAdded}</Num>
                  </Td>
                  <Td>
                    <Num>{user.telegramGroups}</Num>
                  </Td>
                </tr>
                {expanded && (
                  <tr data-user-actions={user.wallet}>
                    <td colSpan={7} className="border-b border-border bg-background py-3.5 pr-3.5 pb-4 pl-[38px]">
                      <div className="flex flex-col gap-2">
                        <span className={MONO_LABEL}>Last {user.lastActions.length === 1 ? "action" : "5 actions"} · {user.short}</span>
                        {user.lastActions.length === 0 && <span className="text-[13.5px] text-muted-foreground">Nothing recorded yet.</span>}
                        {user.lastActions.map((action) => (
                          <div key={action.id} className="flex flex-wrap items-baseline gap-3.5 text-[13.5px]">
                            <span className="w-[88px] shrink-0 font-mono text-xs text-dim tabular-nums">{action.ago}</span>
                            <span className="min-w-[200px] flex-1">{action.line}</span>
                            <span className={cn("text-[12.5px] text-muted-foreground")}>{action.treasury}</span>
                          </div>
                        ))}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </TableCard>
    </div>
  );
}
