import { ListChecksIcon } from "lucide-react";

/** Rules come with the rules engine; until then the strip says so. */
export function RulesStrip() {
  return (
    <section
      data-tile="rules"
      data-state="empty"
      className="flex flex-col gap-3 rounded-[10px] border border-border bg-card px-[18px] py-4"
    >
      <div className="flex items-center gap-2.5">
        <ListChecksIcon className="size-4" strokeWidth={1.75} aria-hidden />
        <h2 className="font-bold">Rules</h2>
      </div>
      <p className="text-[13px] text-muted-foreground">No rules yet. Tell Thresh what matters to your group.</p>
    </section>
  );
}
