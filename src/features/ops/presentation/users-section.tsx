import Link from "next/link";

import { loadUsers, type UsersData } from "../application/admin-data";
import { adminHref, type AdminQuery } from "../domain/admin-query";
import { countText } from "../domain/format";
import { ROW_BUTTON, SectionShell, StatTile, TileGrid, Unreadable } from "./parts";
import { UsersSearch } from "./users-search";
import { UsersTable } from "./users-table";

const TITLE = "Users";
const DESCRIPTION = "Every wallet that has signed in. Click a row for its last actions.";

export async function UsersSection({ query }: { query: AdminQuery }) {
  let data: UsersData;
  try {
    data = await loadUsers(query.user, query.usersPage);
  } catch {
    return <Unreadable title={TITLE} description={DESCRIPTION} />;
  }
  const from = (query.usersPage - 1) * data.pageSize + 1;
  const to = from + data.users.length - 1;
  const hasMore = to < data.matching;
  return (
    <SectionShell title={TITLE} description={DESCRIPTION}>
      <TileGrid>
        <StatTile label="Users total" value={countText(data.tiles.total)} />
        <StatTile label="Active last 24h" value={countText(data.tiles.active24h)} />
        <StatTile label="New this week" value={countText(data.tiles.newThisWeek)} />
        <StatTile label="Treasuries watched" value={countText(data.tiles.treasuriesWatched)} />
      </TileGrid>
      <UsersSearch query={query} />
      <UsersTable users={data.users} searching={query.user !== ""} />
      {(query.usersPage > 1 || hasMore || query.user) && (
        <nav aria-label="Users pages" className="flex items-center justify-end gap-3">
          <span className="font-mono text-xs text-dim" data-users-range="">
            {data.users.length === 0 ? `0 of ${countText(data.matching)}` : `${from}–${to} of ${countText(data.matching)}${query.user ? " matching" : ""}`}
          </span>
          {query.usersPage > 1 && (
            <Link href={adminHref(query, { usersPage: query.usersPage - 1 })} scroll={false} className={ROW_BUTTON}>
              Newer
            </Link>
          )}
          {hasMore && (
            <Link href={adminHref(query, { usersPage: query.usersPage + 1 })} scroll={false} className={ROW_BUTTON}>
              Older
            </Link>
          )}
        </nav>
      )}
    </SectionShell>
  );
}
