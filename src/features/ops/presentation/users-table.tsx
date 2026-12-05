"use client";

import { Fragment, useState } from "react";
import { ChevronDownIcon, ChevronRightIcon, SearchIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import type { UserView } from "../application/admin-views";
import { EmptyRow, MONO_LABEL, Num, TableCard, Td, Th } from "./parts";

/** The searchable Users table: a row opens to that wallet's last actions (already loaded with the page, never fetched by the browser). */
export function UsersTable({ users }: { users: UserView[] }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const needle = query.trim().toLowerCase();
  const shown = needle ? users.filter((u) => u.wallet.toLowerCase().includes(needle)) : users;

  return (
    <div className="flex flex-col gap-3" data-admin-users="">
      <label className="flex h-9 w-full max-w-80 items-center gap-2.5 border border-border bg-card px-2.5 text-dim">
        <SearchIcon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
        <span className="sr-only">Search a wallet</span>
        <input
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search a wallet"
          className="h-[34px] min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none"
        />
      </label>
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
          {shown.length === 0 && <EmptyRow columns={7}>{users.length === 0 ? "No one has logged in yet." : "No wallet matches that search."}</EmptyRow>}
          {shown.map((user) => {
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
