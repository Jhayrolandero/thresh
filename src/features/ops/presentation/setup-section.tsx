import { loadSetup } from "../application/admin-data";
import { Chip, SectionShell, TableCard, Td, Th } from "./parts";

/** Every environment variable as set or not set. The values never reach this component (see describeSetup). */
export function SetupSection() {
  const rows = loadSetup();
  return (
    <SectionShell title="Setup" description="Environment variables. Set or not set only, never values.">
      <TableCard caption="Environment variables, set or not set" minWidth={640}>
        <thead>
          <tr>
            <Th>Variable</Th>
            <Th>Status</Th>
          </tr>
        </thead>
        <tbody data-setup-rows="">
          {rows.map((row) => (
            <tr key={row.name} className="hover:bg-raise" data-setup-var={row.name}>
              <Td>
                <span className="font-mono text-[12.5px] tabular-nums">{row.name}</span>
              </Td>
              <Td>
                <span className="inline-flex items-center gap-2">
                  <Chip tone={row.set ? "set" : "warm"}>{row.set ? "set" : "not set"}</Chip>
                  {row.provider && <Chip>{row.provider}</Chip>}
                </span>
              </Td>
            </tr>
          ))}
        </tbody>
      </TableCard>
    </SectionShell>
  );
}
