import { loadDrafts, type DraftsData } from "../application/admin-data";
import { countText } from "../domain/format";
import { Chip, EmptyRow, Num, SectionShell, StatTile, TableCard, Td, Th, TileGrid, Unreadable, type ChipTone } from "./parts";

const TITLE = "Vote drafts";
const DESCRIPTION = "Drafted votes from broken rules.";

const STATUS_TONE: Record<string, ChipTone> = { pending: "warm", submitted: "plain", failed: "solid" };

export async function DraftsSection() {
  let data: DraftsData;
  try {
    data = await loadDrafts();
  } catch {
    return <Unreadable title={TITLE} description={DESCRIPTION} />;
  }
  return (
    <SectionShell title={TITLE} description={DESCRIPTION}>
      <TileGrid>
        <StatTile label="Pending" value={countText(data.counts.pending)} />
        <StatTile label="Submitted" value={countText(data.counts.submitted)} />
        <StatTile label="Failed" value={countText(data.counts.failed)} accent={data.counts.failed > 0} />
      </TileGrid>
      <TableCard caption="Recent vote drafts" minWidth={640}>
        <thead>
          <tr>
            <Th>Treasury</Th>
            <Th>Network</Th>
            <Th>Rule</Th>
            <Th>Age</Th>
            <Th>Status</Th>
          </tr>
        </thead>
        <tbody>
          {data.rows.length === 0 && <EmptyRow columns={5}>No vote has been drafted yet.</EmptyRow>}
          {data.rows.map((row, index) => (
            <tr key={`${row.treasury}-${index}`} className="hover:bg-raise">
              <Td>{row.treasury}</Td>
              <Td>
                <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">{row.network}</span>
              </Td>
              <Td>{row.rule}</Td>
              <Td>
                <Num>{row.age}</Num>
              </Td>
              <Td>
                <Chip tone={STATUS_TONE[row.status] ?? "plain"}>{row.status}</Chip>
              </Td>
            </tr>
          ))}
        </tbody>
      </TableCard>
    </SectionShell>
  );
}
