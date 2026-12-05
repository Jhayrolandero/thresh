import { loadTelegram, type TelegramData } from "../application/admin-data";
import { EmptyRow, Num, SectionShell, TableCard, Td, Th, Unreadable } from "./parts";

const TITLE = "Telegram";
const DESCRIPTION = "Linked groups.";

export async function TelegramSection() {
  let data: TelegramData;
  try {
    data = await loadTelegram();
  } catch {
    return <Unreadable title={TITLE} description={DESCRIPTION} />;
  }
  return (
    <SectionShell title={TITLE} description={DESCRIPTION}>
      <TableCard caption="Linked Telegram groups" minWidth={640}>
        <thead>
          <tr>
            <Th>Group</Th>
            <Th>Treasury</Th>
            <Th>Linked since</Th>
          </tr>
        </thead>
        <tbody>
          {data.links.length === 0 && <EmptyRow columns={3}>No group is linked yet.</EmptyRow>}
          {data.links.map((link) => (
            <tr key={`${link.group}-${link.treasury}`} className="hover:bg-raise">
              <Td>{link.group}</Td>
              <Td>{link.treasury}</Td>
              <Td>
                <Num>{link.since}</Num>
              </Td>
            </tr>
          ))}
        </tbody>
      </TableCard>
      <div className="flex flex-wrap items-center gap-4 border border-border bg-card px-4 py-3 text-[13.5px] hover:border-line-2" data-telegram-actions="">
        <span className="text-muted-foreground">Proposed changes waiting on an admin&rsquo;s Save</span>
        <div className="flex-1" />
        <span className="inline-flex items-center gap-2">
          <span className="font-mono text-[13px] tabular-nums">{data.pending}</span>
          <span className="text-muted-foreground">pending</span>
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="font-mono text-[13px] tabular-nums">{data.expired}</span>
          <span className="text-muted-foreground">expired</span>
        </span>
      </div>
    </SectionShell>
  );
}
