import { loadWatchLoop, type WatchLoopData } from "../application/admin-data";
import type { LeaseState } from "../domain/lease";
import { WatchLoopHeader, WatchRowActions } from "./admin-controls";
import { Chip, EmptyRow, Num, SectionShell, TableCard, Td, Th, Unreadable, type ChipTone } from "./parts";

const TITLE = "Watch loop";
const DESCRIPTION = "Thresh checks each treasury on a timer.";

const LEASE_TONE: Record<LeaseState, ChipTone> = { free: "plain", held: "warm", stuck: "solid" };

export async function WatchSection() {
  let data: WatchLoopData;
  try {
    data = await loadWatchLoop();
  } catch {
    return <Unreadable title={TITLE} description={DESCRIPTION} />;
  }
  return (
    <SectionShell title={TITLE} description={DESCRIPTION} action={<WatchLoopHeader pace={data.pace} />}>
      <TableCard caption="Watch loop per treasury" minWidth={640}>
        <thead>
          <tr>
            <Th>Treasury</Th>
            <Th>Network</Th>
            <Th>Last check</Th>
            <Th>Last error</Th>
            <Th>Lease</Th>
            <Th />
          </tr>
        </thead>
        <tbody data-watch-rows="">
          {data.rows.length === 0 && <EmptyRow columns={6}>No treasury is watched yet.</EmptyRow>}
          {data.rows.map((row) => (
            <tr key={row.treasuryId} className="hover:bg-raise" data-watch-row={row.address}>
              <Td>{row.name}</Td>
              <Td>
                <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">{row.network}</span>
              </Td>
              <Td>
                <Num>{row.lastCheck}</Num>
              </Td>
              <Td>{row.lastError ? <span className="font-mono text-xs text-accent-text tabular-nums">{row.lastError}</span> : <Num muted>—</Num>}</Td>
              <Td>
                <Chip tone={LEASE_TONE[row.lease]}>{row.lease}</Chip>
              </Td>
              <Td>
                <WatchRowActions row={row} />
              </Td>
            </tr>
          ))}
        </tbody>
      </TableCard>
    </SectionShell>
  );
}
