import { loadAlerts, type AlertsData } from "../application/admin-data";
import { countText } from "../domain/format";
import { RetryButton } from "./admin-controls";
import { EmptyRow, Num, SectionShell, StatTile, TableCard, Td, Th, TileGrid, Unreadable } from "./parts";

const TITLE = "Alerts to Telegram";
const DESCRIPTION = "Posts by status.";

export async function AlertsSection() {
  let data: AlertsData;
  try {
    data = await loadAlerts();
  } catch {
    return <Unreadable title={TITLE} description={DESCRIPTION} />;
  }
  const { counts } = data;
  return (
    <SectionShell title={TITLE} description={DESCRIPTION}>
      <TileGrid>
        <StatTile label="Pending" value={countText(counts.pending)} />
        <StatTile label="Failed (1-3 tries)" value={countText(counts.failed)} accent={counts.failed > 0} />
        <StatTile label="Posted" value={countText(counts.posted)} />
        <StatTile label="Not linked" value={countText(counts.notLinked)} />
      </TileGrid>
      <h3 className="mt-2 text-[15px] font-medium">Newest failed posts</h3>
      <TableCard caption="Newest failed Telegram posts" minWidth={640}>
        <thead>
          <tr>
            <Th>Treasury</Th>
            <Th>Alert</Th>
            <Th>Tries</Th>
            <Th>Age</Th>
            <Th />
          </tr>
        </thead>
        <tbody data-failed-posts="">
          {data.failed.length === 0 && <EmptyRow columns={5}>No failed posts.</EmptyRow>}
          {data.failed.map((post) => (
            <tr key={post.id} className="hover:bg-raise">
              <Td>{post.treasury}</Td>
              <Td>{post.alert}</Td>
              <Td>
                <Num>{post.tries}</Num>
              </Td>
              <Td>
                <Num>{post.age}</Num>
              </Td>
              <Td>
                <div className="flex justify-end">
                  {post.canRetry ? <RetryButton alertId={post.id} /> : post.note ? <span className="text-xs text-dim">{post.note}</span> : null}
                </div>
              </Td>
            </tr>
          ))}
        </tbody>
      </TableCard>
    </SectionShell>
  );
}
