import { countText } from "../domain/format";
import { loadUsers, type UsersData } from "../application/admin-data";
import { SectionShell, StatTile, TileGrid, Unreadable } from "./parts";
import { UsersTable } from "./users-table";

const TITLE = "Users";
const DESCRIPTION = "Every wallet that has signed in. Click a row for its last actions.";

export async function UsersSection() {
  let data: UsersData;
  try {
    data = await loadUsers();
  } catch {
    return <Unreadable title={TITLE} description={DESCRIPTION} />;
  }
  return (
    <SectionShell title={TITLE} description={DESCRIPTION}>
      <TileGrid>
        <StatTile label="Users total" value={countText(data.tiles.total)} />
        <StatTile label="Active last 24h" value={countText(data.tiles.active24h)} />
        <StatTile label="New this week" value={countText(data.tiles.newThisWeek)} />
        <StatTile label="Treasuries watched" value={countText(data.tiles.treasuriesWatched)} />
      </TileGrid>
      <UsersTable users={data.users} />
      {data.tiles.total > data.shown && <p className="text-xs text-dim">Showing the {data.shown} most recently seen of {countText(data.tiles.total)}.</p>}
    </SectionShell>
  );
}
